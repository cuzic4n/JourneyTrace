import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { exportJWK, generateKeyPair } from 'jose';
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

import { clearAccessTokenCache } from '@/lib/aic/auth';
import { AicTenantAsleepError } from '@/lib/aic/errors';
import { escapeCrestFilterValue, getUserSnapshot, resolveUser } from '@/lib/aic/users';
import { HttpRequestError } from '@/lib/auth/rbac';

async function makeTenantWithKey(
  overrides?: Partial<TenantWithSecrets>,
): Promise<TenantWithSecrets> {
  const { privateKey } = await generateKeyPair('RS256', { extractable: true });
  const jwk = await exportJWK(privateKey);
  return {
    id: '11111111-1111-4111-8111-111111111111',
    name: 'Chico Dev Tenant',
    fqdn: 'openam-chico.forgeblocks.com',
    realm: 'alpha',
    serviceAccountId: 'sa-uuid-1234',
    serviceAccountJwk: JSON.stringify(jwk),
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

describe('AIC user resolution & MFA snapshot (Review Focus #3)', () => {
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

  it('escapes backslashes, double quotes, and control characters in CREST filter values', () => {
    expect(escapeCrestFilterValue('alice" or _id sw "')).toBe('alice\\" or _id sw \\"');
    expect(escapeCrestFilterValue('domain\\alice"\r\n\t\0')).toBe('domain\\\\alice\\"');
  });

  it('resolveUser sends safely escaped _queryFilter and respects custom attribute overrides', async () => {
    const tenant = await makeTenantWithKey({
      managedUserObject: 'custom_users',
      usernameAttribute: 'uid',
      emailAttribute: 'emailAddress',
    });

    const requestedUrls: string[] = [];
    globalThis.fetch = vi.fn().mockImplementation(async (url: string) => {
      requestedUrls.push(url);
      if (url.endsWith('/am/oauth2/access_token')) {
        return new Response(JSON.stringify({ access_token: 'sa-tok', expires_in: 600 }), {
          status: 200,
        });
      }
      if (url.includes('/openidm/managed/custom_users')) {
        return new Response(
          JSON.stringify({
            result: [
              {
                _id: 'idm-user-99',
                uid: 'alice"test',
                emailAddress: 'alice@example.com',
              },
            ],
          }),
          { status: 200 },
        );
      }
      return new Response('Not found', { status: 404 });
    }) as typeof fetch;

    const found = await resolveUser(tenant, 'alice"test');
    expect(found).toEqual({
      id: 'idm-user-99',
      userName: 'alice"test',
      mail: 'alice@example.com',
    });

    const idmUrl = new URL(requestedUrls.find((u) => u.includes('/openidm/managed/custom_users'))!);
    expect(idmUrl.searchParams.get('_queryFilter')).toBe(
      'uid eq "alice\\"test" or emailAddress eq "alice\\"test"',
    );
  });

  it('getUserSnapshot queries all 4 2FA device factors and strips raw public keys, secrets, and recovery codes', async () => {
    const tenant = await makeTenantWithKey();
    const calledUrls: string[] = [];

    globalThis.fetch = vi.fn().mockImplementation(async (url: string) => {
      calledUrls.push(url);
      if (url.endsWith('/am/oauth2/access_token')) {
        return new Response(JSON.stringify({ access_token: 'sa-tok', expires_in: 600 }), {
          status: 200,
        });
      }
      if (url.includes('/openidm/managed/alpha_user/user-123')) {
        return new Response(
          JSON.stringify({
            _id: 'user-123',
            userName: 'alice',
            mail: 'alice@example.com',
            accountStatus: 'active',
            pwdAccountLockedTime: '2026-12-01T10:00:00Z',
            password: 'should-never-appear',
          }),
          { status: 200 },
        );
      }
      if (url.includes('/devices/2fa/webauthn')) {
        return new Response(
          JSON.stringify({
            result: [
              {
                uuid: 'wa-1',
                deviceName: 'MacBook Touch ID',
                createdDate: 1700000000000,
                lastAccessDate: 1700100000000,
                credentialId: 'SECRET_CRED_ID',
                publicKey: { kty: 'EC', x: 'SECRET_PUBLIC_KEY' },
                recoveryCodes: ['CODE-1', 'CODE-2'],
              },
            ],
          }),
          { status: 200 },
        );
      }
      if (url.includes('/devices/2fa/oath')) {
        return new Response(
          JSON.stringify({
            result: [
              {
                uuid: 'oath-1',
                deviceName: 'Authenticator App',
                createdDate: '2026-01-05T00:00:00.000Z',
                sharedSecret: 'JBSWY3DPEHPK3PXP',
                key: 'RAW_OATH_KEY',
                recoveryCodes: ['REC-999'],
              },
            ],
          }),
          { status: 200 },
        );
      }
      if (url.includes('/devices/2fa/push')) {
        return new Response(
          JSON.stringify({
            result: [
              {
                uuid: 'push-1',
                deviceName: 'iPhone 16 Pro',
                createdDate: 1700000000000,
                lastAccessDate: null,
                sharedSecret: 'PUSH_SHARED_SECRET',
                communicationId: 'COMM_SECRET',
              },
            ],
          }),
          { status: 200 },
        );
      }
      if (url.includes('/devices/2fa/bound')) {
        return new Response(
          JSON.stringify({
            result: [
              {
                uuid: 'bound-1',
                deviceName: 'Pixel Passkey',
                createdDate: 1700000000000,
                key: { jwk: 'RAW_BOUND_KEY' },
              },
            ],
          }),
          { status: 200 },
        );
      }
      return new Response('Not Found', { status: 404 });
    }) as typeof fetch;

    const snapshot = await getUserSnapshot(tenant, 'user-123');

    expect(calledUrls.some((u) => u.includes('/devices/2fa/webauthn'))).toBe(true);
    expect(calledUrls.some((u) => u.includes('/devices/2fa/oath'))).toBe(true);
    expect(calledUrls.some((u) => u.includes('/devices/2fa/push'))).toBe(true);
    expect(calledUrls.some((u) => u.includes('/devices/2fa/bound'))).toBe(true);

    expect(snapshot.id).toBe('user-123');
    expect(snapshot.userName).toBe('alice');
    expect(snapshot.mail).toBe('alice@example.com');
    expect(snapshot.accountStatus).toBe('active');
    expect(snapshot.isLocked).toBe(true);
    expect(snapshot.devices).toHaveLength(4);

    for (const device of snapshot.devices) {
      expect(Object.keys(device).sort()).toEqual([
        'createdAt',
        'deviceName',
        'factor',
        'id',
        'lastUsedAt',
      ]);
    }

    const serialized = JSON.stringify(snapshot);
    expect(serialized).not.toContain('SECRET_CRED_ID');
    expect(serialized).not.toContain('SECRET_PUBLIC_KEY');
    expect(serialized).not.toContain('JBSWY3DPEHPK3PXP');
    expect(serialized).not.toContain('RAW_OATH_KEY');
    expect(serialized).not.toContain('PUSH_SHARED_SECRET');
    expect(serialized).not.toContain('RAW_BOUND_KEY');
    expect(serialized).not.toContain('CODE-1');
    expect(serialized).not.toContain('REC-999');
    expect(serialized).not.toContain('should-never-appear');
  });

  it('propagates AicTenantAsleepError when tenant returns 503 during snapshot', async () => {
    const tenant = await makeTenantWithKey();
    globalThis.fetch = vi.fn().mockImplementation(async (url: string) => {
      if (url.endsWith('/am/oauth2/access_token')) {
        return new Response(JSON.stringify({ access_token: 'sa-tok', expires_in: 600 }), {
          status: 200,
        });
      }
      return new Response('Service Unavailable', { status: 503 });
    }) as typeof fetch;

    await expect(getUserSnapshot(tenant, 'user-123')).rejects.toBeInstanceOf(AicTenantAsleepError);
  });

  it('falls back to resolveUser when snapshot userId is a userName rather than IDM _id', async () => {
    const tenant = await makeTenantWithKey();
    globalThis.fetch = vi.fn().mockImplementation(async (url: string) => {
      if (url.endsWith('/am/oauth2/access_token')) {
        return new Response(JSON.stringify({ access_token: 'sa-tok', expires_in: 600 }), {
          status: 200,
        });
      }
      if (url.includes('/openidm/managed/alpha_user?') && url.includes('_queryFilter=')) {
        return new Response(
          JSON.stringify({
            result: [{ _id: 'uuid-999', userName: 'alice', mail: 'alice@example.com' }],
          }),
          { status: 200 },
        );
      }
      if (url.endsWith('/openidm/managed/alpha_user/uuid-999')) {
        return new Response(
          JSON.stringify({
            _id: 'uuid-999',
            userName: 'alice',
            mail: 'alice@example.com',
            accountStatus: 'active',
          }),
          { status: 200 },
        );
      }
      if (url.includes('/users/alice/devices/2fa/oath')) {
        return new Response(
          JSON.stringify({
            result: [{ uuid: 'oath-9', deviceName: 'Authy', sharedSecret: 'SECRET' }],
          }),
          { status: 200 },
        );
      }
      if (url.includes('/devices/2fa/')) {
        return new Response(JSON.stringify({ result: [] }), { status: 200 });
      }
      return new Response('Not found', { status: 404 });
    }) as typeof fetch;

    const snapshot = await getUserSnapshot(tenant, 'alice');
    expect(snapshot.id).toBe('uuid-999');
    expect(snapshot.userName).toBe('alice');
    expect(snapshot.devices).toEqual([
      {
        id: 'oath-9',
        factor: 'oath',
        deviceName: 'Authy',
        createdAt: null,
        lastUsedAt: null,
      },
    ]);
  });

  it('rejects dot-segment and delimiter userIds (., .., /, \\, ?, #) and invalid tenant realm with 400 before calling fetch', async () => {
    const fetchSpy = vi.fn().mockResolvedValue(new Response('{}', { status: 200 }));
    globalThis.fetch = fetchSpy as typeof fetch;

    const tenant = await makeTenantWithKey();
    for (const badUserId of ['', '   ', '.', '..', 'a/b', 'a\\b', 'a?b', 'a#b']) {
      await expect(getUserSnapshot(tenant, badUserId)).rejects.toBeInstanceOf(HttpRequestError);
    }

    const badRealmTenant = await makeTenantWithKey({ realm: '..' });
    await expect(getUserSnapshot(badRealmTenant, 'user-1')).rejects.toBeInstanceOf(HttpRequestError);

    expect(fetchSpy).not.toHaveBeenCalled();
  });
});
