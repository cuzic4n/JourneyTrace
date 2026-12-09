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
      if (url.includes('/devices/2fa/binding')) {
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

    expect(calledUrls.some((u) => u.includes('/devices/2fa/webauthn?_queryFilter=true'))).toBe(true);
    expect(calledUrls.some((u) => u.includes('/devices/2fa/oath?_queryFilter=true'))).toBe(true);
    expect(calledUrls.some((u) => u.includes('/devices/2fa/push?_queryFilter=true'))).toBe(true);
    expect(calledUrls.some((u) => u.includes('/devices/2fa/binding?_queryFilter=true'))).toBe(true);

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
      if (new URL(url).pathname === '/openidm/managed/alpha_user/uuid-999') {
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

  it('email-based getUserSnapshot falls back to profile.userName then profile.id for AM 2FA devices', async () => {
    const tenant = await makeTenantWithKey();
    const called2faPaths: string[] = [];

    // Case 1: /users/<email> 404s, /users/<userName> succeeds (does not need profile.id)
    globalThis.fetch = vi.fn().mockImplementation(async (url: string) => {
      const parsed = new URL(url);
      if (parsed.pathname === '/am/oauth2/access_token') {
        return new Response(JSON.stringify({ access_token: 'sa-tok', expires_in: 600 }), {
          status: 200,
        });
      }
      if (parsed.pathname === '/openidm/managed/alpha_user/alice%40example.com') {
        return new Response('Not found', { status: 404 });
      }
      if (parsed.pathname === '/openidm/managed/alpha_user' && parsed.searchParams.get('_queryFilter')) {
        return new Response(
          JSON.stringify({
            result: [{ _id: 'uuid-999', userName: 'alice', mail: 'alice@example.com' }],
          }),
          { status: 200 },
        );
      }
      if (parsed.pathname === '/openidm/managed/alpha_user/uuid-999') {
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
      if (parsed.pathname.includes('/devices/2fa/')) {
        called2faPaths.push(parsed.pathname);
        if (parsed.pathname.includes('/users/alice%40example.com/devices/2fa/')) {
          return new Response('Not found', { status: 404 });
        }
        if (parsed.pathname.endsWith('/users/alice/devices/2fa/webauthn')) {
          return new Response(
            JSON.stringify({
              result: [{ uuid: 'wa-alice', deviceName: 'Touch ID', createdDate: 1700000000000 }],
            }),
            { status: 200 },
          );
        }
        if (parsed.pathname.includes('/users/alice/devices/2fa/')) {
          return new Response(JSON.stringify({ result: [] }), { status: 200 });
        }
      }
      return new Response('Not found', { status: 404 });
    }) as typeof fetch;

    const snapByUserName = await getUserSnapshot(tenant, 'alice@example.com');
    expect(snapByUserName.id).toBe('uuid-999');
    expect(snapByUserName.userName).toBe('alice');
    expect(snapByUserName.devices).toHaveLength(1);
    expect(snapByUserName.devices[0]).toMatchObject({
      id: 'wa-alice',
      factor: 'webauthn',
      deviceName: 'Touch ID',
    });
    expect(called2faPaths.some((p) => p.includes('/users/alice%40example.com/'))).toBe(true);
    expect(called2faPaths.some((p) => p.includes('/users/alice/'))).toBe(true);
    expect(called2faPaths.some((p) => p.includes('/users/uuid-999/'))).toBe(false);

    // Case 2: /users/<email> 404s AND /users/<userName> 404s, falls back to /users/<profile.id>
    const called2faPathsCase2: string[] = [];
    globalThis.fetch = vi.fn().mockImplementation(async (url: string) => {
      const parsed = new URL(url);
      if (parsed.pathname === '/am/oauth2/access_token') {
        return new Response(JSON.stringify({ access_token: 'sa-tok', expires_in: 600 }), {
          status: 200,
        });
      }
      if (parsed.pathname === '/openidm/managed/alpha_user/alice%40example.com') {
        return new Response('Not found', { status: 404 });
      }
      if (parsed.pathname === '/openidm/managed/alpha_user' && parsed.searchParams.get('_queryFilter')) {
        return new Response(
          JSON.stringify({
            result: [{ _id: 'uuid-999', userName: 'alice', mail: 'alice@example.com' }],
          }),
          { status: 200 },
        );
      }
      if (parsed.pathname === '/openidm/managed/alpha_user/uuid-999') {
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
      if (parsed.pathname.includes('/devices/2fa/')) {
        called2faPathsCase2.push(parsed.pathname);
        if (parsed.pathname.endsWith('/users/uuid-999/devices/2fa/push')) {
          return new Response(
            JSON.stringify({
              result: [{ uuid: 'push-uuid', deviceName: 'iPhone', createdDate: 1700000000000 }],
            }),
            { status: 200 },
          );
        }
        if (parsed.pathname.includes('/users/uuid-999/devices/2fa/')) {
          return new Response(JSON.stringify({ result: [] }), { status: 200 });
        }
        return new Response('Not found', { status: 404 });
      }
      return new Response('Not found', { status: 404 });
    }) as typeof fetch;

    const snapById = await getUserSnapshot(tenant, 'alice@example.com');
    expect(snapById.devices).toHaveLength(1);
    expect(snapById.devices[0]).toMatchObject({
      id: 'push-uuid',
      factor: 'push',
      deviceName: 'iPhone',
    });
    expect(called2faPathsCase2.some((p) => p.includes('/users/alice%40example.com/'))).toBe(true);
    expect(called2faPathsCase2.some((p) => p.includes('/users/alice/'))).toBe(true);
    expect(called2faPathsCase2.some((p) => p.includes('/users/uuid-999/'))).toBe(true);
  });

  it('extracts directory context (orgs, roles, groups, safe profile attributes, session count) and handles 403/404 sessions gracefully', async () => {
    const tenant = await makeTenantWithKey();
    let sessionsStatus = 200;

    globalThis.fetch = vi.fn().mockImplementation(async (url: string) => {
      const parsed = new URL(url);
      if (parsed.pathname === '/am/oauth2/access_token') {
        return new Response(JSON.stringify({ access_token: 'sa-tok', expires_in: 600 }), {
          status: 200,
        });
      }
      if (parsed.pathname === '/openidm/managed/alpha_user/usr-ctx-1') {
        return new Response(
          JSON.stringify({
            _id: 'usr-ctx-1',
            userName: 'jdoe',
            mail: 'jdoe@example.com',
            givenName: 'Jane',
            sn: 'Doe',
            department: 'Identity Platform',
            title: 'Principal Engineer',
            password: 'SHOULD_NEVER_APPEAR',
            kbaInfo: [{ secret: 'x' }],
            accountStatus: 'active',
            memberOfOrg: [
              { _ref: 'managed/alpha_organization/org-1', _refProperties: { name: 'Hertz Corp' } },
            ],
            effectiveRoles: [{ _ref: 'managed/alpha_role/role-eng', name: 'IAM Admin' }],
            effectiveGroups: ['cn=MFA-Admins,ou=groups,dc=example,dc=com'],
          }),
          { status: 200 },
        );
      }
      if (parsed.pathname.includes('/devices/2fa/')) {
        return new Response(JSON.stringify({ result: [] }), { status: 200 });
      }
      if (parsed.pathname.endsWith('/sessions')) {
        if (sessionsStatus !== 200) {
          return new Response('Forbidden', { status: sessionsStatus });
        }
        return new Response(JSON.stringify({ result: [{ id: 's1' }, { id: 's2' }] }), {
          status: 200,
        });
      }
      return new Response('Not found', { status: 404 });
    }) as typeof fetch;

    const withSessions = await getUserSnapshot(tenant, 'usr-ctx-1');
    expect(withSessions.displayName).toBe('Jane Doe');
    expect(withSessions.organizations).toEqual([
      { id: 'managed/alpha_organization/org-1', name: 'Hertz Corp' },
    ]);
    expect(withSessions.roles).toEqual([
      { id: 'managed/alpha_role/role-eng', name: 'IAM Admin' },
    ]);
    expect(withSessions.groups).toEqual([
      { id: 'cn=MFA-Admins,ou=groups,dc=example,dc=com', name: 'MFA-Admins' },
    ]);
    expect(withSessions.profileAttributes).toEqual({
      givenName: 'Jane',
      sn: 'Doe',
      department: 'Identity Platform',
      title: 'Principal Engineer',
    });
    expect(JSON.stringify(withSessions)).not.toContain('SHOULD_NEVER_APPEAR');
    expect(withSessions.activeSessionCount).toBe(2);

    // Falls back cleanly when /sessions returns 403
    sessionsStatus = 403;
    const withoutSessions = await getUserSnapshot(tenant, 'usr-ctx-1');
    expect(withoutSessions.activeSessionCount).toBeUndefined();
  });

  it('deduplicates overlapping org refs and translates raw organization/role UUIDs into names with graceful fallback', async () => {
    const tenant = await makeTenantWithKey();
    const orgUuid1 = '4bd31ee8-7cdd-46be-a295-9ffcc644311a';
    const orgUuid2 = 'fdad4339-3560-49a7-be97-b718410a1574';
    const orgUuidMissing = 'cdeec2f1-dcfa-4911-b0ba-cf4b87b06be1';
    const roleUuid = '8190b89d-8b9f-4aa8-855d-f26d41c0a991';
    const orgQueryFilters: string[] = [];

    globalThis.fetch = vi.fn().mockImplementation(async (url: string) => {
      const parsed = new URL(url);
      if (parsed.pathname === '/am/oauth2/access_token') {
        return new Response(JSON.stringify({ access_token: 'sa-tok', expires_in: 600 }), {
          status: 200,
        });
      }
      if (parsed.pathname === '/openidm/managed/alpha_user/usr-uuid-orgs') {
        return new Response(
          JSON.stringify({
            _id: 'usr-uuid-orgs',
            userName: 'chico',
            mail: 'cuzic4n@gmail.com',
            accountStatus: 'active',
            // Expanded org 1 plus overlapping raw UUIDs in memberOfOrgIDs for org 1, org 2, and orgMissing
            memberOfOrg: [{ _ref: `managed/alpha_organization/${orgUuid1}`, name: 'Visa Corp' }],
            memberOfOrgIDs: [orgUuid1, orgUuid2, orgUuidMissing],
            effectiveRoles: [{ _ref: `internal/role/${roleUuid}` }],
          }),
          { status: 200 },
        );
      }
      if (parsed.pathname === '/openidm/managed/alpha_organization') {
        orgQueryFilters.push(parsed.searchParams.get('_queryFilter') ?? '');
        return new Response(
          JSON.stringify({
            result: [{ _id: orgUuid2, name: 'Partner Sandbox' }],
          }),
          { status: 200 },
        );
      }
      if (parsed.pathname === '/openidm/internal/role') {
        return new Response('Forbidden', { status: 403 });
      }
      if (parsed.pathname.includes('/devices/2fa/')) {
        return new Response(JSON.stringify({ result: [] }), { status: 200 });
      }
      if (parsed.pathname.endsWith('/sessions')) {
        return new Response(JSON.stringify({ result: [] }), { status: 200 });
      }
      return new Response('Not found', { status: 404 });
    }) as typeof fetch;

    const snapshot = await getUserSnapshot(tenant, 'usr-uuid-orgs');
    expect(orgQueryFilters).toHaveLength(1);
    expect(orgQueryFilters[0]).not.toContain(orgUuid1);
    expect(orgQueryFilters[0]).toContain(`_id eq "${orgUuid2}"`);
    expect(orgQueryFilters[0]).toContain(`_id eq "${orgUuidMissing}"`);

    expect(snapshot.organizations).toEqual([
      { id: `managed/alpha_organization/${orgUuid1}`, name: 'Visa Corp' },
      { id: orgUuid2, name: 'Partner Sandbox' },
      { id: orgUuidMissing, name: orgUuidMissing },
    ]);
    // Unresolvable internal/role 403 falls back cleanly without breaking snapshot
    expect(snapshot.roles).toEqual([{ id: `internal/role/${roleUuid}`, name: roleUuid }]);
  });
});
