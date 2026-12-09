import { exportJWK, generateKeyPair, SignJWT } from 'jose';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mockDnsLookup = vi.fn<
  (hostname: string, options?: unknown) => Promise<Array<{ address: string; family: number }>>
>();

vi.mock('node:dns/promises', () => ({
  default: {
    lookup: (...args: [string, unknown?]) => mockDnsLookup(...args),
  },
  lookup: (...args: [string, unknown?]) => mockDnsLookup(...args),
}));

import {
  discoverOidcMetadata,
  exchangeAndInspectOidcCallback,
  resolveAppOrigin,
} from '@/lib/auth/oidc';
import { checkApiCsrfOrigin } from '@/lib/security/csrf';
import {
  checkRateLimit,
  extractClientIp,
  resetRateLimitStore,
} from '@/lib/security/rate-limit';

describe('Security hardenings (CSRF, origin parsing, rate limiting, OIDC redirect/SSRF)', () => {
  const originalTrustProxy = process.env.TRUST_PROXY_HEADERS;
  const originalAppBaseUrl = process.env.APP_BASE_URL;
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    delete process.env.TRUST_PROXY_HEADERS;
    delete process.env.APP_BASE_URL;
    resetRateLimitStore();
    mockDnsLookup.mockReset();
    mockDnsLookup.mockResolvedValue([{ address: '34.120.10.5', family: 4 }]);
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    if (originalTrustProxy === undefined) delete process.env.TRUST_PROXY_HEADERS;
    else process.env.TRUST_PROXY_HEADERS = originalTrustProxy;
    if (originalAppBaseUrl === undefined) delete process.env.APP_BASE_URL;
    else process.env.APP_BASE_URL = originalAppBaseUrl;
    vi.restoreAllMocks();
  });

  it('resolveAppOrigin ignores untrusted X-Forwarded-Host and rejects malformed hosts', () => {
    const spoofedFwd = new Request('http://localhost:3000/api/auth/oidc/login', {
      headers: {
        host: 'localhost:3000',
        'x-forwarded-host': 'evil.example.com',
        'x-forwarded-proto': 'https',
      },
    });
    expect(resolveAppOrigin(spoofedFwd)).toBe('http://localhost:3000');

    const malformedHost = new Request('http://localhost:3000/login', {
      headers: {
        host: 'good.com@evil.com/path',
      },
    });
    expect(resolveAppOrigin(malformedHost)).toBe('http://localhost:3000');

    process.env.TRUST_PROXY_HEADERS = 'true';
    expect(resolveAppOrigin(spoofedFwd)).toBe('https://evil.example.com');

    process.env.APP_BASE_URL = 'https://journeytrace.corp.example.com/ignored-path';
    expect(resolveAppOrigin(spoofedFwd)).toBe('https://journeytrace.corp.example.com');
  });

  it('checkApiCsrfOrigin enforces same-origin on mutating API calls while allowing GET and same-origin POST', () => {
    expect(
      checkApiCsrfOrigin(
        new Request('http://localhost:3000/api/auth/users', {
          method: 'GET',
          headers: { origin: 'https://attacker.example.com', 'sec-fetch-site': 'cross-site' },
        }),
      ).ok,
    ).toBe(true);

    const crossSite = checkApiCsrfOrigin(
      new Request('http://localhost:3000/api/auth/login', {
        method: 'POST',
        headers: {
          host: 'localhost:3000',
          origin: 'http://localhost:3000',
          'sec-fetch-site': 'cross-site',
        },
      }),
    );
    expect(crossSite.ok).toBe(false);

    const mismatchedOrigin = checkApiCsrfOrigin(
      new Request('http://localhost:3000/api/tenants', {
        method: 'POST',
        headers: {
          host: 'localhost:3000',
          origin: 'https://evil.example.com',
          'sec-fetch-site': 'same-site',
        },
      }),
    );
    expect(mismatchedOrigin.ok).toBe(false);

    const nullOrigin = checkApiCsrfOrigin(
      new Request('http://localhost:3000/api/settings/theme', {
        method: 'PUT',
        headers: {
          host: 'localhost:3000',
          origin: 'null',
        },
      }),
    );
    expect(nullOrigin.ok).toBe(false);

    const sameOrigin = checkApiCsrfOrigin(
      new Request('http://localhost:3000/api/settings/theme', {
        method: 'PUT',
        headers: {
          host: 'localhost:3000',
          origin: 'http://localhost:3000',
          'sec-fetch-site': 'same-origin',
        },
      }),
    );
    expect(sameOrigin.ok).toBe(true);
  });

  it('rate limiter enforces window limits and extractClientIp respects TRUST_PROXY_HEADERS', () => {
    const req = new Request('http://localhost:3000/api/auth/login', {
      headers: { 'x-forwarded-for': '203.0.113.9, 10.0.0.1' },
    });
    expect(extractClientIp(req)).toBe('local');
    process.env.TRUST_PROXY_HEADERS = 'true';
    expect(extractClientIp(req)).toBe('203.0.113.9');

    const now = 1_700_000_000_000;
    expect(checkRateLimit({ key: 'k1', limit: 2, windowMs: 60_000, nowMs: now }).allowed).toBe(
      true,
    );
    expect(
      checkRateLimit({ key: 'k1', limit: 2, windowMs: 60_000, nowMs: now + 100 }).allowed,
    ).toBe(true);
    const blocked = checkRateLimit({ key: 'k1', limit: 2, windowMs: 60_000, nowMs: now + 200 });
    expect(blocked.allowed).toBe(false);
    expect(blocked.retryAfterSec).toBe(60);

    expect(
      checkRateLimit({ key: 'k1', limit: 2, windowMs: 60_000, nowMs: now + 61_000 }).allowed,
    ).toBe(true);
  });

  it('discoverOidcMetadata uses redirect: "error" and validates userinfo_endpoint against SSRF', async () => {
    let sawRedirectError = false;
    globalThis.fetch = vi.fn().mockImplementation(async (_url: string, init?: RequestInit) => {
      sawRedirectError = init?.redirect === 'error';
      return new Response(
        JSON.stringify({
          issuer: 'https://ssrf-check.example.com/oauth2',
          authorization_endpoint: 'https://ssrf-check.example.com/oauth2/authorize',
          token_endpoint: 'https://ssrf-check.example.com/oauth2/token',
          jwks_uri: 'https://ssrf-check.example.com/oauth2/jwks',
          userinfo_endpoint: 'http://169.254.169.254/latest/meta-data',
        }),
        { status: 200 },
      );
    }) as typeof fetch;

    await expect(
      discoverOidcMetadata('https://ssrf-check.example.com/oauth2', true),
    ).rejects.toThrow();
    expect(sawRedirectError).toBe(true);
  });

  it('rejects OIDC ID tokens with email_verified === false', async () => {
    const { publicKey, privateKey } = await generateKeyPair('RS256');
    const jwk = await exportJWK(publicKey);
    jwk.kid = 'sec-kid-1';
    jwk.alg = 'RS256';
    jwk.use = 'sig';

    const signedIdToken = await new SignJWT({
      email: 'unverified@example.com',
      email_verified: false,
      nonce: 'nonce-sec-1',
    })
      .setProtectedHeader({ alg: 'RS256', kid: 'sec-kid-1', typ: 'JWT' })
      .setSubject('sub-unverified')
      .setIssuer('https://idp-sec.example.com/oauth2')
      .setAudience('sec-client')
      .setIssuedAt()
      .setExpirationTime('5m')
      .sign(privateKey);

    globalThis.fetch = vi.fn().mockImplementation(async (url: string) => {
      if (url.endsWith('/token')) {
        return new Response(
          JSON.stringify({ id_token: signedIdToken, scope: 'openid profile email' }),
          { status: 200 },
        );
      }
      if (url.endsWith('/jwks')) {
        return new Response(JSON.stringify({ keys: [jwk] }), { status: 200 });
      }
      return new Response('{}', { status: 404 });
    }) as typeof fetch;

    const result = await exchangeAndInspectOidcCallback({
      config: {
        enabled: true,
        issuerUrl: 'https://idp-sec.example.com/oauth2',
        clientId: 'sec-client',
        clientSecret: 'sec-secret',
        scopes: 'openid profile email',
        groupsClaim: 'groups',
        engineerGroups: [],
        supportGroups: [],
        defaultRole: 'tier2_support',
        providerLabel: 'Sec OIDC',
      },
      metadata: {
        issuer: 'https://idp-sec.example.com/oauth2',
        authorization_endpoint: 'https://idp-sec.example.com/oauth2/authorize',
        token_endpoint: 'https://idp-sec.example.com/oauth2/token',
        jwks_uri: 'https://idp-sec.example.com/oauth2/jwks',
      },
      code: 'auth-code-sec',
      redirectUri: 'http://localhost:3000/api/auth/oidc/callback',
      codeVerifier: 'verifier-sec',
      expectedNonce: 'nonce-sec-1',
    });

    expect(result.ok).toBe(false);
    expect(result.identity).toBeNull();
    expect(result.diagnosis?.rawError).toContain('email_verified=false');
  });
});
