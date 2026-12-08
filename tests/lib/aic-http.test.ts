import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { exportJWK, generateKeyPair, jwtVerify } from 'jose';
import type { TenantWithSecrets } from '@/lib/tenants/repository';

const mockDnsLookup = vi.fn<
  (hostname: string, options?: unknown) => Promise<Array<{ address: string; family: number }>>
>();

vi.mock('node:dns/promises', () => ({
  default: {
    lookup: (...args: [string, unknown?]) => mockDnsLookup(...args),
  },
  lookup: (...args: [string, unknown?]) => mockDnsLookup(...args),
}));

import { AicApiError, AicTenantAsleepError } from '@/lib/aic/errors';
import { aicFetch, amRealmBasePath } from '@/lib/aic/http';
import { clearAccessTokenCache, getServiceAccountAccessToken } from '@/lib/aic/auth';
import { HttpRequestError } from '@/lib/auth/rbac';

function makeTenant(overrides?: Partial<TenantWithSecrets>): TenantWithSecrets {
  return {
    id: '11111111-1111-4111-8111-111111111111',
    name: 'Chico Dev Tenant',
    fqdn: 'openam-chico.forgeblocks.com',
    realm: 'alpha',
    serviceAccountId: 'sa-uuid-1234',
    serviceAccountJwk: '{}',
    logApiKey: 'log-key-abc',
    logApiSecret: 'log-secret-xyz',
    managedUserObject: 'alpha_user',
    usernameAttribute: 'userName',
    emailAttribute: 'mail',
    isActive: true,
    schedule: null,
    createdBy: null,
    createdAt: new Date(),
    updatedAt: new Date(),
    ...overrides,
  };
}

describe('aicFetch (Review Focus #1: sleeping tenant handling & SSRF)', () => {
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    clearAccessTokenCache();
    mockDnsLookup.mockReset();
    mockDnsLookup.mockResolvedValue([{ address: '34.120.10.5', family: 4 }]);
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    vi.restoreAllMocks();
  });

  it('throws AicTenantAsleepError on 502, 503, 504, AbortError, TimeoutError, and network TypeError', async () => {
    const tenant = makeTenant();

    for (const status of [502, 503, 504]) {
      globalThis.fetch = vi.fn().mockResolvedValueOnce(
        new Response('Gateway error', { status }),
      ) as typeof fetch;

      await expect(aicFetch(tenant, '/am/json/serverinfo/*')).rejects.toSatisfy(
        (err: unknown) =>
          err instanceof AicTenantAsleepError &&
          err.httpStatus === status &&
          err.code === 'TENANT_ASLEEP',
      );
    }

    globalThis.fetch = vi
      .fn()
      .mockRejectedValueOnce(new DOMException('Aborted', 'AbortError')) as typeof fetch;
    await expect(aicFetch(tenant, '/am/json/serverinfo/*')).rejects.toSatisfy(
      (err: unknown) => err instanceof AicTenantAsleepError && err.httpStatus === null,
    );

    globalThis.fetch = vi
      .fn()
      .mockRejectedValueOnce(new DOMException('Timeout', 'TimeoutError')) as typeof fetch;
    await expect(aicFetch(tenant, '/am/json/serverinfo/*')).rejects.toBeInstanceOf(
      AicTenantAsleepError,
    );

    globalThis.fetch = vi
      .fn()
      .mockRejectedValueOnce(new TypeError('fetch failed')) as typeof fetch;
    await expect(aicFetch(tenant, '/am/json/serverinfo/*')).rejects.toBeInstanceOf(
      AicTenantAsleepError,
    );
  });

  it('throws AicApiError (never AicTenantAsleepError) on 401, 403, 404, and 500', async () => {
    const tenant = makeTenant();

    for (const status of [401, 403, 404, 500]) {
      globalThis.fetch = vi.fn().mockResolvedValueOnce(
        new Response(JSON.stringify({ message: `Error ${status}` }), {
          status,
          headers: { 'content-type': 'application/json' },
        }),
      ) as typeof fetch;

      await expect(aicFetch(tenant, '/am/json/serverinfo/*')).rejects.toSatisfy(
        (err: unknown) =>
          err instanceof AicApiError &&
          !(err instanceof AicTenantAsleepError) &&
          err.status === status,
      );
    }
  });

  it('enforces SSRF validation on FQDN, redirect: error, and safe request paths', async () => {
    const fetchSpy = vi.fn().mockResolvedValue(new Response('{}', { status: 200 }));
    globalThis.fetch = fetchSpy as typeof fetch;

    mockDnsLookup.mockResolvedValueOnce([{ address: '127.0.0.1', family: 4 }]);
    await expect(
      aicFetch(makeTenant({ fqdn: 'rebind.forgeblocks.com' }), '/am/json/serverinfo/*'),
    ).rejects.toBeInstanceOf(HttpRequestError);
    expect(fetchSpy).not.toHaveBeenCalled();

    await expect(
      aicFetch(makeTenant(), 'https://evil.example.com/steal'),
    ).rejects.toBeInstanceOf(HttpRequestError);
    await expect(aicFetch(makeTenant(), '//evil.example.com/steal')).rejects.toBeInstanceOf(
      HttpRequestError,
    );
    expect(fetchSpy).not.toHaveBeenCalled();

    await aicFetch(makeTenant(), '/am/json/serverinfo/*');
    expect(fetchSpy).toHaveBeenCalledWith(
      'https://openam-chico.forgeblocks.com/am/json/serverinfo/*',
      expect.objectContaining({
        redirect: 'error',
      }),
    );
  });

  it('rejects dot-segment traversal paths (., .., %2e, %2e%2e) with 400 AIC_INVALID_PATH before calling fetch', async () => {
    const fetchSpy = vi.fn().mockResolvedValue(new Response('{}', { status: 200 }));
    globalThis.fetch = fetchSpy as typeof fetch;

    const traversalPaths = [
      '.',
      '..',
      '/am/json/trees/.',
      '/am/json/trees/..',
      '/am/json/trees/%2e',
      '/am/json/trees/%2e%2e',
      '/am/json/trees/%2E%2E',
      '/am/json/trees/.%2e/child',
      '/am/json/trees/..#fragment',
      '/am/json/trees/%2e%2e?query=1',
    ];

    for (const badPath of traversalPaths) {
      await expect(aicFetch(makeTenant(), badPath)).rejects.toSatisfy(
        (err: unknown) =>
          err instanceof AicApiError &&
          err.status === 400 &&
          err.code === 'AIC_INVALID_PATH',
      );
    }

    expect(fetchSpy).not.toHaveBeenCalled();

    for (const badRealm of ['', '.', '..', 'alpha/beta', 'alpha\\beta', 'alpha?x', 'alpha#y']) {
      expect(() => amRealmBasePath(badRealm)).toThrowError(HttpRequestError);
    }
  });
});

describe('getServiceAccountAccessToken (RFC 7523 JWT bearer)', () => {
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    clearAccessTokenCache();
    mockDnsLookup.mockReset();
    mockDnsLookup.mockResolvedValue([{ address: '34.120.10.5', family: 4 }]);
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    vi.restoreAllMocks();
  });

  it('signs RS256 and ES256 assertions with required claims, exchanges token, and caches with 60s skew', async () => {
    const rsaPair = await generateKeyPair('RS256', { extractable: true });
    const rsaPrivateJwk = await exportJWK(rsaPair.privateKey);
    rsaPrivateJwk.kid = 'rsa-key-1';

    const fetchMock = vi.fn().mockImplementation(async (_url: string, init?: RequestInit) => {
      const bodyParams = new URLSearchParams(String(init?.body ?? ''));
      expect(bodyParams.get('client_id')).toBe('service-account');
      expect(bodyParams.get('grant_type')).toBe('urn:ietf:params:oauth:grant-type:jwt-bearer');
      expect(bodyParams.get('scope')).toBe('fr:am:* fr:idm:*');

      const assertion = bodyParams.get('assertion');
      expect(assertion).toBeTruthy();

      const verified = await jwtVerify(assertion!, rsaPair.publicKey, {
        issuer: 'sa-uuid-1234',
        subject: 'sa-uuid-1234',
        audience: 'https://openam-chico.forgeblocks.com/am/oauth2/access_token',
      });
      expect(verified.protectedHeader.alg).toBe('RS256');
      expect(verified.protectedHeader.kid).toBe('rsa-key-1');
      expect(typeof verified.payload.jti).toBe('string');
      expect(verified.payload.jti!.length).toBeGreaterThan(10);
      expect(verified.payload.exp! - verified.payload.iat!).toBe(180);

      return new Response(
        JSON.stringify({
          access_token: 'tok-rsa-1',
          expires_in: 120,
          token_type: 'Bearer',
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      );
    });
    globalThis.fetch = fetchMock as typeof fetch;

    const tenant = makeTenant({
      serviceAccountJwk: JSON.stringify(rsaPrivateJwk),
    });

    const token1 = await getServiceAccountAccessToken(tenant);
    const token2 = await getServiceAccountAccessToken(tenant);
    expect(token1).toBe('tok-rsa-1');
    expect(token2).toBe('tok-rsa-1');
    expect(fetchMock).toHaveBeenCalledTimes(1);

    // ES256 key without explicit alg in JWK
    const ecPair = await generateKeyPair('ES256', { extractable: true });
    const ecPrivateJwk = await exportJWK(ecPair.privateKey);
    delete ecPrivateJwk.alg;
    ecPrivateJwk.kid = 'ec-key-1';

    const ecFetchMock = vi.fn().mockImplementation(async (_url: string, init?: RequestInit) => {
      const bodyParams = new URLSearchParams(String(init?.body ?? ''));
      const assertion = bodyParams.get('assertion')!;
      const verified = await jwtVerify(assertion, ecPair.publicKey, {
        issuer: 'sa-uuid-1234',
        subject: 'sa-uuid-1234',
        audience: 'https://openam-chico.forgeblocks.com/am/oauth2/access_token',
      });
      expect(verified.protectedHeader.alg).toBe('ES256');

      return new Response(
        JSON.stringify({
          access_token: 'tok-es-1',
          expires_in: 30, // <= 60s skew -> should not remain cached for subsequent call
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      );
    });
    globalThis.fetch = ecFetchMock as typeof fetch;

    const ecTenant = makeTenant({
      id: '22222222-2222-4222-8222-222222222222',
      serviceAccountJwk: JSON.stringify(ecPrivateJwk),
    });

    await expect(getServiceAccountAccessToken(ecTenant)).resolves.toBe('tok-es-1');
    await expect(getServiceAccountAccessToken(ecTenant)).resolves.toBe('tok-es-1');
    expect(ecFetchMock).toHaveBeenCalledTimes(2);
  });

  it('propagates AicTenantAsleepError if token endpoint returns 502', async () => {
    const { privateKey } = await generateKeyPair('RS256', { extractable: true });
    const jwk = await exportJWK(privateKey);
    globalThis.fetch = vi
      .fn()
      .mockResolvedValueOnce(new Response('Bad Gateway', { status: 502 })) as typeof fetch;

    await expect(
      getServiceAccountAccessToken(makeTenant({ serviceAccountJwk: JSON.stringify(jwk) })),
    ).rejects.toBeInstanceOf(AicTenantAsleepError);
  });

  it('rejects malformed or public-only Service Account JWKs without leaking JWK contents', async () => {
    await expect(
      getServiceAccountAccessToken(makeTenant({ serviceAccountJwk: 'not-json' })),
    ).rejects.toBeInstanceOf(AicApiError);

    const { publicKey } = await generateKeyPair('RS256', { extractable: true });
    const publicJwk = await exportJWK(publicKey);
    await expect(
      getServiceAccountAccessToken(makeTenant({ serviceAccountJwk: JSON.stringify(publicJwk) })),
    ).rejects.toBeInstanceOf(AicApiError);
  });
});
