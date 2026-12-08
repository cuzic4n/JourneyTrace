import crypto from 'node:crypto';
import { SignJWT, importJWK, type JWK } from 'jose';
import { HttpRequestError } from '@/lib/auth/rbac';
import { validateTenantFqdn } from '@/lib/security/ssrf';
import type { TenantWithSecrets } from '@/lib/tenants/repository';
import { AicApiError } from './errors';
import { aicFetch } from './http';

const ASSERTION_TTL_SECONDS = 180;
const TOKEN_EXPIRY_SKEW_MS = 60_000;
const DEFAULT_TOKEN_EXPIRES_IN_SECONDS = 899;

interface CachedTokenEntry {
  token: string;
  expiresAtMs: number;
}

interface TokenCacheStore {
  tokens: Map<string, CachedTokenEntry>;
  inFlight: Map<string, Promise<string>>;
}

const globalForTokenCache = globalThis as typeof globalThis & {
  __journeyTraceAicTokenCache?: TokenCacheStore;
};

function getTokenStore(): TokenCacheStore {
  if (!globalForTokenCache.__journeyTraceAicTokenCache) {
    globalForTokenCache.__journeyTraceAicTokenCache = {
      tokens: new Map(),
      inFlight: new Map(),
    };
  }
  return globalForTokenCache.__journeyTraceAicTokenCache;
}

/** Clears the in-memory Service Account access token cache (useful in tests). */
export function clearAccessTokenCache(): void {
  const store = getTokenStore();
  store.tokens.clear();
  store.inFlight.clear();
}

function inferSigningAlgorithm(jwk: Record<string, unknown>): string {
  if (typeof jwk.alg === 'string' && jwk.alg.trim().length > 0) {
    return jwk.alg.trim();
  }
  if (jwk.kty === 'RSA') {
    return 'RS256';
  }
  if (jwk.kty === 'EC') {
    if (jwk.crv === 'P-384') return 'ES384';
    if (jwk.crv === 'P-521') return 'ES512';
    return 'ES256';
  }
  if (jwk.kty === 'OKP') {
    return 'EdDSA';
  }
  throw new AicApiError(400, 'Unsupported Service Account JWK key type', 'INVALID_SERVICE_ACCOUNT_JWK');
}

function buildCacheKey(tenant: TenantWithSecrets, origin: string): string {
  const jwkDigest = crypto
    .createHash('sha256')
    .update(tenant.serviceAccountJwk)
    .digest('hex')
    .slice(0, 16);
  return `${tenant.id}:${origin}:${tenant.serviceAccountId}:${jwkDigest}`;
}

async function exchangeServiceAccountToken(
  tenant: TenantWithSecrets,
  origin: string,
): Promise<{ token: string; expiresAtMs: number }> {
  let parsedJwk: Record<string, unknown>;
  try {
    parsedJwk = JSON.parse(tenant.serviceAccountJwk) as Record<string, unknown>;
  } catch {
    throw new AicApiError(
      400,
      'Service Account JWK is not valid JSON',
      'INVALID_SERVICE_ACCOUNT_JWK',
    );
  }

  if (!parsedJwk || typeof parsedJwk !== 'object' || Array.isArray(parsedJwk)) {
    throw new AicApiError(400, 'Service Account JWK must be a JSON object', 'INVALID_SERVICE_ACCOUNT_JWK');
  }

  const alg = inferSigningAlgorithm(parsedJwk);

  let signingKey: CryptoKey | Uint8Array;
  try {
    signingKey = (await importJWK(parsedJwk as JWK, alg)) as CryptoKey | Uint8Array;
  } catch {
    throw new AicApiError(
      400,
      'Unable to import Service Account JWK private key',
      'INVALID_SERVICE_ACCOUNT_JWK',
    );
  }

  const nowSec = Math.floor(Date.now() / 1000);
  const audience = `${origin}/am/oauth2/access_token`;
  const protectedHeader: { alg: string; typ: string; kid?: string } = {
    alg,
    typ: 'JWT',
  };
  if (typeof parsedJwk.kid === 'string' && parsedJwk.kid.trim().length > 0) {
    protectedHeader.kid = parsedJwk.kid.trim();
  }

  let assertion: string;
  try {
    assertion = await new SignJWT({})
      .setProtectedHeader(protectedHeader)
      .setIssuer(tenant.serviceAccountId)
      .setSubject(tenant.serviceAccountId)
      .setAudience(audience)
      .setJti(crypto.randomUUID())
      .setIssuedAt(nowSec)
      .setExpirationTime(nowSec + ASSERTION_TTL_SECONDS)
      .sign(signingKey);
  } catch {
    throw new AicApiError(
      400,
      'Service Account JWK must contain a valid private signing key',
      'INVALID_SERVICE_ACCOUNT_JWK',
    );
  }

  const formBody = new URLSearchParams({
    client_id: 'service-account',
    grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
    assertion,
    scope: 'fr:am:* fr:idm:*',
  });

  const response = await aicFetch(tenant, '/am/oauth2/access_token', {
    method: 'POST',
    headers: {
      'content-type': 'application/x-www-form-urlencoded',
      accept: 'application/json',
    },
    body: formBody.toString(),
  });

  const data = (await response.json()) as Record<string, unknown>;
  const accessToken = typeof data.access_token === 'string' ? data.access_token : '';
  if (!accessToken) {
    throw new AicApiError(502, 'AIC token response missing access_token', 'AIC_TOKEN_ERROR');
  }

  const expiresInSec =
    typeof data.expires_in === 'number' && Number.isFinite(data.expires_in) && data.expires_in > 0
      ? data.expires_in
      : DEFAULT_TOKEN_EXPIRES_IN_SECONDS;

  return {
    token: accessToken,
    expiresAtMs: Date.now() + expiresInSec * 1000,
  };
}

/**
 * Obtains a read-scoped (`fr:am:* fr:idm:*`) PingOne AIC Service Account access token
 * using RFC 7523 JWT bearer assertion exchange, caching valid tokens in memory with a
 * 60-second expiry skew.
 */
export async function getServiceAccountAccessToken(tenant: TenantWithSecrets): Promise<string> {
  let origin: string;
  try {
    const validated = await validateTenantFqdn(tenant.fqdn);
    origin = validated.origin;
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Invalid tenant FQDN';
    throw new HttpRequestError(400, message, 'INVALID_TENANT_FQDN');
  }

  const store = getTokenStore();
  const cacheKey = buildCacheKey(tenant, origin);
  const now = Date.now();

  const cached = store.tokens.get(cacheKey);
  if (cached && cached.expiresAtMs - TOKEN_EXPIRY_SKEW_MS > now) {
    return cached.token;
  }

  const existingInFlight = store.inFlight.get(cacheKey);
  if (existingInFlight) {
    return existingInFlight;
  }

  const promise = (async () => {
    try {
      const exchanged = await exchangeServiceAccountToken(tenant, origin);
      if (exchanged.expiresAtMs - TOKEN_EXPIRY_SKEW_MS > Date.now()) {
        store.tokens.set(cacheKey, exchanged);
      } else {
        store.tokens.delete(cacheKey);
      }
      return exchanged.token;
    } finally {
      store.inFlight.delete(cacheKey);
    }
  })();

  store.inFlight.set(cacheKey, promise);
  return promise;
}
