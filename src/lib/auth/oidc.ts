import crypto from 'node:crypto';
import { eq } from 'drizzle-orm';
import { createRemoteJWKSet, jwtVerify } from 'jose';
import { getDb, type Database } from '@/db';
import { users, type UserRole } from '@/db/schema';
import { validateOutboundHttpsUrl } from '@/lib/security/ssrf';
import { hashPassword } from './password';

export const OIDC_TX_COOKIE_NAME = 'journeytrace_oidc_tx';
export const OIDC_TX_TTL_SECONDS = 300;

export interface OidcConfig {
  enabled: boolean;
  issuerUrl: string;
  clientId: string;
  clientSecret: string;
  scopes: string;
  groupsClaim: string;
  engineerGroups: string[];
  supportGroups: string[];
  defaultRole: UserRole | 'deny';
  providerLabel: string;
}

export interface PublicOidcConfig {
  enabled: boolean;
  providerLabel: string;
}

export interface OidcDiscoveryMetadata {
  issuer: string;
  authorization_endpoint: string;
  token_endpoint: string;
  jwks_uri: string;
  userinfo_endpoint?: string;
}

export interface OidcTransactionPayload {
  state: string;
  nonce: string;
  codeVerifier: string;
  redirectUri: string;
  expiresAtMs: number;
}

const discoveryCache = new Map<string, { meta: OidcDiscoveryMetadata; expiresAtMs: number }>();

function parseGroupList(raw: string | undefined): string[] {
  if (!raw?.trim()) return [];
  return raw
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
}

export function getOidcConfig(): OidcConfig {
  const issuerUrl = process.env.OIDC_ISSUER_URL?.trim().replace(/\/+$/, '') ?? '';
  const clientId = process.env.OIDC_CLIENT_ID?.trim() ?? '';
  const clientSecret = process.env.OIDC_CLIENT_SECRET?.trim() ?? '';
  const scopes = process.env.OIDC_SCOPES?.trim() || 'openid profile email groups';
  const groupsClaim = process.env.OIDC_GROUPS_CLAIM?.trim() || 'groups';
  const engineerGroups = parseGroupList(process.env.OIDC_ENGINEER_GROUPS);
  const supportGroups = parseGroupList(process.env.OIDC_SUPPORT_GROUPS);
  const rawDefaultRole = process.env.OIDC_DEFAULT_ROLE?.trim().toLowerCase();
  const defaultRole: UserRole | 'deny' =
    rawDefaultRole === 'iam_engineer' || rawDefaultRole === 'deny'
      ? rawDefaultRole
      : 'tier2_support';
  const providerLabel = process.env.OIDC_PROVIDER_LABEL?.trim() || 'Single Sign-On (OIDC)';

  const enabled = Boolean(issuerUrl && clientId && clientSecret);

  return {
    enabled,
    issuerUrl,
    clientId,
    clientSecret,
    scopes,
    groupsClaim,
    engineerGroups,
    supportGroups,
    defaultRole,
    providerLabel,
  };
}

export function getPublicOidcConfig(): PublicOidcConfig {
  const cfg = getOidcConfig();
  return {
    enabled: cfg.enabled,
    providerLabel: cfg.providerLabel,
  };
}

export function resolveAppOrigin(request: Request): string {
  const configured = process.env.APP_BASE_URL?.trim().replace(/\/+$/, '');
  if (configured) {
    return configured;
  }
  const forwardedProto = request.headers
    .get('x-forwarded-proto')
    ?.split(',')[0]
    ?.trim()
    .toLowerCase();
  const forwardedHost = request.headers
    .get('x-forwarded-host')
    ?.split(',')[0]
    ?.trim();
  if (forwardedHost) {
    const proto = forwardedProto === 'https' || forwardedProto === 'http' ? forwardedProto : 'https';
    return `${proto}://${forwardedHost}`;
  }
  const host = request.headers.get('host')?.trim();
  if (host) {
    const proto =
      forwardedProto === 'https' || forwardedProto === 'http'
        ? forwardedProto
        : new URL(request.url).protocol.replace(':', '') || 'http';
    return `${proto}://${host}`;
  }
  return new URL(request.url).origin;
}

export function generatePkcePair(): { codeVerifier: string; codeChallenge: string } {
  const codeVerifier = crypto.randomBytes(32).toString('base64url');
  const codeChallenge = crypto
    .createHash('sha256')
    .update(codeVerifier, 'ascii')
    .digest('base64url');
  return { codeVerifier, codeChallenge };
}

function resolveSigningSecret(): string {
  const secret =
    process.env.SESSION_SECRET?.trim() || process.env.TENANT_ENCRYPTION_KEY?.trim() || '';
  if (!secret) {
    throw new Error('SESSION_SECRET or TENANT_ENCRYPTION_KEY is required for OIDC SSO');
  }
  return secret;
}

export function signOidcTransaction(
  payload: OidcTransactionPayload,
  secretOverride?: string,
): string {
  const secret = secretOverride ?? resolveSigningSecret();
  const encoded = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = crypto
    .createHmac('sha256', secret)
    .update(encoded, 'utf8')
    .digest('base64url');
  return `${encoded}.${sig}`;
}

export function verifyOidcTransaction(
  token: string,
  secretOverride?: string,
): OidcTransactionPayload | null {
  if (!token || typeof token !== 'string') return null;
  const dotIdx = token.indexOf('.');
  if (dotIdx <= 0 || dotIdx === token.length - 1) return null;

  const encoded = token.slice(0, dotIdx);
  const sig = token.slice(dotIdx + 1);
  const secret = secretOverride ?? resolveSigningSecret();

  const expectedSig = crypto
    .createHmac('sha256', secret)
    .update(encoded, 'utf8')
    .digest('base64url');
  const sigBuf = Buffer.from(sig, 'utf8');
  const expBuf = Buffer.from(expectedSig, 'utf8');
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    return null;
  }

  try {
    const parsed = JSON.parse(
      Buffer.from(encoded, 'base64url').toString('utf8'),
    ) as OidcTransactionPayload;
    if (
      !parsed ||
      typeof parsed.state !== 'string' ||
      typeof parsed.nonce !== 'string' ||
      typeof parsed.codeVerifier !== 'string' ||
      typeof parsed.redirectUri !== 'string' ||
      typeof parsed.expiresAtMs !== 'number' ||
      parsed.expiresAtMs <= Date.now()
    ) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export function extractGroupsFromClaims(
  claims: Record<string, unknown>,
  groupsClaim: string,
): string[] {
  const raw = claims[groupsClaim];
  if (Array.isArray(raw)) {
    return raw
      .filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
      .map((item) => item.trim());
  }
  if (typeof raw === 'string' && raw.trim().length > 0) {
    return raw
      .split(',')
      .map((item) => item.trim())
      .filter(Boolean);
  }
  return [];
}

export function resolveOidcUserRole(
  groups: string[],
  config: Pick<OidcConfig, 'engineerGroups' | 'supportGroups' | 'defaultRole'>,
): UserRole | null {
  const normalizedUserGroups = new Set(groups.map((g) => g.trim().toLowerCase()).filter(Boolean));
  const matches = (targetGroups: string[]) =>
    targetGroups.some((g) => normalizedUserGroups.has(g.trim().toLowerCase()));

  if (config.engineerGroups.length > 0 && matches(config.engineerGroups)) {
    return 'iam_engineer';
  }
  if (config.supportGroups.length > 0 && matches(config.supportGroups)) {
    return 'tier2_support';
  }
  if (config.defaultRole === 'deny') {
    return null;
  }
  return config.defaultRole;
}

export function buildOidcAuthorizationUrl(params: {
  authorizationEndpoint: string;
  clientId: string;
  redirectUri: string;
  scopes: string;
  state: string;
  nonce: string;
  codeChallenge: string;
}): string {
  const url = new URL(params.authorizationEndpoint);
  url.searchParams.set('response_type', 'code');
  url.searchParams.set('client_id', params.clientId);
  url.searchParams.set('redirect_uri', params.redirectUri);
  url.searchParams.set('scope', params.scopes);
  url.searchParams.set('state', params.state);
  url.searchParams.set('nonce', params.nonce);
  url.searchParams.set('code_challenge', params.codeChallenge);
  url.searchParams.set('code_challenge_method', 'S256');
  return url.toString();
}

export async function discoverOidcMetadata(issuerUrl: string): Promise<OidcDiscoveryMetadata> {
  const normalizedIssuer = issuerUrl.trim().replace(/\/+$/, '');
  const cached = discoveryCache.get(normalizedIssuer);
  if (cached && cached.expiresAtMs > Date.now()) {
    return cached.meta;
  }

  const discoveryUrl = `${normalizedIssuer}/.well-known/openid-configuration`;
  await validateOutboundHttpsUrl(discoveryUrl);

  const res = await fetch(discoveryUrl, {
    method: 'GET',
    headers: { accept: 'application/json' },
    signal: AbortSignal.timeout(10_000),
  });
  if (!res.ok) {
    throw new Error(`OIDC discovery failed with HTTP ${res.status}`);
  }

  const meta = (await res.json()) as Partial<OidcDiscoveryMetadata>;
  if (
    !meta.issuer ||
    !meta.authorization_endpoint ||
    !meta.token_endpoint ||
    !meta.jwks_uri
  ) {
    throw new Error('OIDC discovery response is missing required endpoints');
  }

  await Promise.all([
    validateOutboundHttpsUrl(meta.authorization_endpoint),
    validateOutboundHttpsUrl(meta.token_endpoint),
    validateOutboundHttpsUrl(meta.jwks_uri),
  ]);

  const validated: OidcDiscoveryMetadata = {
    issuer: meta.issuer,
    authorization_endpoint: meta.authorization_endpoint,
    token_endpoint: meta.token_endpoint,
    jwks_uri: meta.jwks_uri,
    ...(meta.userinfo_endpoint ? { userinfo_endpoint: meta.userinfo_endpoint } : {}),
  };
  discoveryCache.set(normalizedIssuer, {
    meta: validated,
    expiresAtMs: Date.now() + 15 * 60_000,
  });
  return validated;
}

export async function exchangeAndVerifyOidcCallback(params: {
  config: OidcConfig;
  metadata: OidcDiscoveryMetadata;
  code: string;
  redirectUri: string;
  codeVerifier: string;
  expectedNonce: string;
}): Promise<{ email: string; name: string; groups: string[] }> {
  const body = new URLSearchParams({
    grant_type: 'authorization_code',
    code: params.code,
    redirect_uri: params.redirectUri,
    client_id: params.config.clientId,
    client_secret: params.config.clientSecret,
    code_verifier: params.codeVerifier,
  });

  const tokenRes = await fetch(params.metadata.token_endpoint, {
    method: 'POST',
    headers: {
      'content-type': 'application/x-www-form-urlencoded',
      accept: 'application/json',
    },
    body: body.toString(),
    signal: AbortSignal.timeout(10_000),
  });

  const tokenJson = (await tokenRes.json().catch(() => ({}))) as {
    id_token?: string;
    access_token?: string;
    error?: string;
    error_description?: string;
  };
  if (!tokenRes.ok || !tokenJson.id_token) {
    throw new Error(
      tokenJson.error_description ??
        tokenJson.error ??
        `OIDC token exchange failed (HTTP ${tokenRes.status})`,
    );
  }

  const jwks = createRemoteJWKSet(new URL(params.metadata.jwks_uri));
  const { payload } = await jwtVerify(tokenJson.id_token, jwks, {
    issuer: params.metadata.issuer,
    audience: params.config.clientId,
  });

  if (payload.nonce !== params.expectedNonce) {
    throw new Error('OIDC ID token nonce mismatch');
  }

  const claims = payload as Record<string, unknown>;
  let email =
    typeof claims.email === 'string' && claims.email.trim()
      ? claims.email.trim().toLowerCase()
      : '';
  let name =
    (typeof claims.name === 'string' && claims.name.trim()) ||
    (typeof claims.preferred_username === 'string' && claims.preferred_username.trim()) ||
    '';
  let groups = extractGroupsFromClaims(claims, params.config.groupsClaim);

  if ((!email || groups.length === 0) && tokenJson.access_token && params.metadata.userinfo_endpoint) {
    try {
      await validateOutboundHttpsUrl(params.metadata.userinfo_endpoint);
      const userInfoRes = await fetch(params.metadata.userinfo_endpoint, {
        method: 'GET',
        headers: {
          authorization: `Bearer ${tokenJson.access_token}`,
          accept: 'application/json',
        },
        signal: AbortSignal.timeout(8_000),
      });
      if (userInfoRes.ok) {
        const ui = (await userInfoRes.json()) as Record<string, unknown>;
        if (!email && typeof ui.email === 'string' && ui.email.trim()) {
          email = ui.email.trim().toLowerCase();
        }
        if (!name && typeof ui.name === 'string' && ui.name.trim()) {
          name = ui.name.trim();
        }
        if (groups.length === 0) {
          groups = extractGroupsFromClaims(ui, params.config.groupsClaim);
        }
      }
    } catch {
      // Best-effort userinfo enrichment only
    }
  }

  if (!email) {
    throw new Error('OIDC ID token did not include an email claim');
  }

  return {
    email,
    name: name || email.split('@')[0] || 'SSO User',
    groups,
  };
}

export async function upsertOidcUser(
  input: { email: string; name: string; role: UserRole },
  db?: Database,
): Promise<{ id: string; email: string; name: string; role: UserRole }> {
  const database = db ?? getDb();
  const normalizedEmail = input.email.trim().toLowerCase();
  const cleanName = input.name.trim() || normalizedEmail;

  const existing = await database
    .select({
      id: users.id,
      email: users.email,
      name: users.name,
      role: users.role,
    })
    .from(users)
    .where(eq(users.email, normalizedEmail))
    .limit(1);

  if (existing[0]) {
    const [updated] = await database
      .update(users)
      .set({
        name: cleanName,
        role: input.role,
      })
      .where(eq(users.id, existing[0].id))
      .returning({
        id: users.id,
        email: users.email,
        name: users.name,
        role: users.role,
      });
    return updated!;
  }

  const randomSecret = crypto.randomBytes(32).toString('base64url');
  const passwordHash = await hashPassword(randomSecret);
  const [created] = await database
    .insert(users)
    .values({
      email: normalizedEmail,
      name: cleanName,
      passwordHash,
      role: input.role,
    })
    .returning({
      id: users.id,
      email: users.email,
      name: users.name,
      role: users.role,
    });
  return created!;
}
