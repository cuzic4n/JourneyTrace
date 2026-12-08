import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createFakeTenantsDb } from '../helpers/fake-tenants-db';
import { users } from '@/db/schema';
import { SESSION_COOKIE_NAME, createSession } from '@/lib/auth/session';

const mockCookieStore = {
  get: vi.fn<(name: string) => { value: string } | undefined>(),
};

const mockDnsLookup = vi.fn<
  (hostname: string, options?: unknown) => Promise<Array<{ address: string; family: number }>>
>();

let fakeDbBundle = createFakeTenantsDb();

vi.mock('next/headers', () => ({
  cookies: async () => mockCookieStore,
}));

vi.mock('@/db', () => ({
  getDb: () => fakeDbBundle.db,
}));

vi.mock('node:dns/promises', () => ({
  default: {
    lookup: (...args: [string, unknown?]) => mockDnsLookup(...args),
  },
  lookup: (...args: [string, unknown?]) => mockDnsLookup(...args),
}));

import { GET as tenantsGet, POST as tenantsPost } from '@/app/api/tenants/route';
import {
  DELETE as tenantDelete,
  GET as tenantGet,
  PATCH as tenantPatch,
} from '@/app/api/tenants/[id]/route';
import { POST as tenantTestPost } from '@/app/api/tenants/[id]/test/route';
import { getTenantWithSecrets } from '@/lib/tenants/repository';

function makeJsonRequest(url: string, method: string, body?: unknown): Request {
  return new Request(url, {
    method,
    headers: { 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

async function createUserAndLogin(role: 'iam_engineer' | 'tier2_support', email: string) {
  const [user] = await fakeDbBundle.db
    .insert(users)
    .values({
      email,
      name: role === 'iam_engineer' ? 'IAM Engineer' : 'Tier 2 Support',
      passwordHash: 'scrypt:salt:hash',
      role,
    })
    .returning();

  const { token } = await createSession(user.id);
  mockCookieStore.get.mockImplementation((name) =>
    name === SESSION_COOKIE_NAME ? { value: token } : undefined,
  );
  return user;
}

const VALID_TENANT_PAYLOAD = {
  name: 'Chico Dev Tenant',
  fqdn: 'https://OpenAM-Chico.ForgeBlocks.com/',
  realm: 'alpha',
  serviceAccountId: 'sa-uuid-1234',
  serviceAccountJwk: '{"kty":"RSA","kid":"key-1","d":"secret-private-exponent"}',
  logApiKey: 'log-key-abc',
  logApiSecret: 'log-secret-xyz',
  managedUserObject: 'alpha_user',
  usernameAttribute: 'userName',
  emailAttribute: 'mail',
  isActive: true,
  schedule: {
    enabled: true,
    onlySpinDown: false,
    idleSleep: false,
    weekdays: [1, 2, 3, 4, 5],
    spinUpTime: '06:45',
    spinDownTime: '16:00',
    timezone: 'America/Los_Angeles',
    weekendSpinDownDays: [0, 6],
    warmupMinutes: 20,
  },
};

describe('tenants API routes', () => {
  const originalKey = process.env.TENANT_ENCRYPTION_KEY;
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    process.env.TENANT_ENCRYPTION_KEY = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';
    fakeDbBundle = createFakeTenantsDb();
    mockCookieStore.get.mockReset();
    mockCookieStore.get.mockReturnValue(undefined);

    mockDnsLookup.mockReset();
    mockDnsLookup.mockImplementation(async (hostname: string) => {
      if (hostname.includes('rebind') || hostname.includes('internal')) {
        return [{ address: '127.0.0.1', family: 4 }];
      }
      return [{ address: '34.120.10.5', family: 4 }];
    });
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    if (originalKey === undefined) {
      delete process.env.TENANT_ENCRYPTION_KEY;
    } else {
      process.env.TENANT_ENCRYPTION_KEY = originalKey;
    }
  });

  it('rejects unauthenticated requests with 401', async () => {
    const getRes = await tenantsGet();
    expect(getRes.status).toBe(401);

    const postRes = await tenantsPost(
      makeJsonRequest('http://localhost:3000/api/tenants', 'POST', VALID_TENANT_PAYLOAD),
    );
    expect(postRes.status).toBe(401);
  });

  it('returns 403 for tier2_support on POST, PATCH, and DELETE /api/tenants', async () => {
    await createUserAndLogin('tier2_support', 'support@example.com');

    const postRes = await tenantsPost(
      makeJsonRequest('http://localhost:3000/api/tenants', 'POST', VALID_TENANT_PAYLOAD),
    );
    expect(postRes.status).toBe(403);
    expect(fakeDbBundle.state.tenants).toHaveLength(0);

    const fakeId = '11111111-1111-4111-8111-111111111111';
    const patchRes = await tenantPatch(
      makeJsonRequest(`http://localhost:3000/api/tenants/${fakeId}`, 'PATCH', { name: 'Hacked' }),
      { params: Promise.resolve({ id: fakeId }) },
    );
    expect(patchRes.status).toBe(403);

    const delRes = await tenantDelete(
      makeJsonRequest(`http://localhost:3000/api/tenants/${fakeId}`, 'DELETE'),
      { params: Promise.resolve({ id: fakeId }) },
    );
    expect(delRes.status).toBe(403);
  });

  it('rejects SSRF-unsafe FQDNs with 400 and never stores them', async () => {
    await createUserAndLogin('iam_engineer', 'admin@example.com');

    for (const badFqdn of [
      'http://openam-chico.forgeblocks.com',
      'https://127.0.0.1',
      'https://169.254.169.254',
      'https://localhost',
      'https://rebind.forgeblocks.com',
    ]) {
      const res = await tenantsPost(
        makeJsonRequest('http://localhost:3000/api/tenants', 'POST', {
          ...VALID_TENANT_PAYLOAD,
          fqdn: badFqdn,
        }),
      );
      expect(res.status).toBe(400);
    }

    expect(fakeDbBundle.state.tenants).toHaveLength(0);
  });

  it('GET /api/tenants never returns serviceAccountJwkEnc, logApiSecretEnc, or plaintext secrets', async () => {
    await createUserAndLogin('iam_engineer', 'admin@example.com');

    const createRes = await tenantsPost(
      makeJsonRequest('http://localhost:3000/api/tenants', 'POST', VALID_TENANT_PAYLOAD),
    );
    expect(createRes.status).toBe(201);
    const createdBody = await createRes.json();
    expect(createdBody.tenant.fqdn).toBe('openam-chico.forgeblocks.com');
    expect(createdBody.tenant.hasServiceAccountJwk).toBe(true);
    expect(createdBody.tenant.hasLogApiSecret).toBe(true);
    expect(JSON.stringify(createdBody)).not.toContain('secret-private-exponent');
    expect(JSON.stringify(createdBody)).not.toContain('log-secret-xyz');
    expect(createdBody.tenant).not.toHaveProperty('serviceAccountJwkEnc');
    expect(createdBody.tenant).not.toHaveProperty('logApiSecretEnc');

    // Verify secrets are encrypted at rest in DB
    expect(fakeDbBundle.state.tenants).toHaveLength(1);
    const stored = fakeDbBundle.state.tenants[0];
    expect(stored.service_account_jwk_enc).toMatch(/^v1:/);
    expect(stored.log_api_secret_enc).toMatch(/^v1:/);
    expect(stored.service_account_jwk_enc).not.toContain('secret-private-exponent');
    expect(stored.log_api_secret_enc).not.toContain('log-secret-xyz');

    // Now list as tier2_support
    await createUserAndLogin('tier2_support', 'tier2@example.com');
    const listRes = await tenantsGet();
    expect(listRes.status).toBe(200);
    const listBody = await listRes.json();
    expect(listBody.tenants).toHaveLength(2);
    for (const item of listBody.tenants) {
      expect(item).not.toHaveProperty('serviceAccountJwkEnc');
      expect(item).not.toHaveProperty('logApiSecretEnc');
      expect(item).not.toHaveProperty('serviceAccountJwk');
      expect(item).not.toHaveProperty('logApiSecret');
    }
    expect(listBody.tenants[0].id).toBe(stored.id);
    expect(listBody.tenants[0].hasServiceAccountJwk).toBe(true);
    expect(listBody.tenants[0].hasLogApiSecret).toBe(true);
    expect(listBody.tenants[1]).toMatchObject({
      id: 'demo-sandbox',
      name: 'Demo Sandbox (Synthetic)',
      isDemo: true,
    });

    const singleRes = await tenantGet(
      makeJsonRequest(`http://localhost:3000/api/tenants/${stored.id}`, 'GET'),
      { params: Promise.resolve({ id: stored.id }) },
    );
    expect(singleRes.status).toBe(200);
    const singleBody = await singleRes.json();
    expect(singleBody.tenant).not.toHaveProperty('serviceAccountJwkEnc');
    expect(singleBody.tenant).not.toHaveProperty('logApiSecretEnc');
  });

  it('PATCH /api/tenants/[id] preserves existing encrypted secrets when fields are omitted or empty strings (Review Focus #5)', async () => {
    await createUserAndLogin('iam_engineer', 'admin@example.com');

    const createRes = await tenantsPost(
      makeJsonRequest('http://localhost:3000/api/tenants', 'POST', VALID_TENANT_PAYLOAD),
    );
    const { tenant } = await createRes.json();

    const originalJwkEnc = fakeDbBundle.state.tenants[0].service_account_jwk_enc;
    const originalLogSecretEnc = fakeDbBundle.state.tenants[0].log_api_secret_enc;

    // 1. Omitted secrets
    const patchOmitted = await tenantPatch(
      makeJsonRequest(`http://localhost:3000/api/tenants/${tenant.id}`, 'PATCH', {
        name: 'Chico Dev Updated',
        isActive: false,
      }),
      { params: Promise.resolve({ id: tenant.id }) },
    );
    expect(patchOmitted.status).toBe(200);
    expect(fakeDbBundle.state.tenants[0].service_account_jwk_enc).toBe(originalJwkEnc);
    expect(fakeDbBundle.state.tenants[0].log_api_secret_enc).toBe(originalLogSecretEnc);
    expect(fakeDbBundle.state.tenants[0].name).toBe('Chico Dev Updated');
    expect(fakeDbBundle.state.tenants[0].is_active).toBe(false);

    // 2. Empty strings ""
    const patchBlank = await tenantPatch(
      makeJsonRequest(`http://localhost:3000/api/tenants/${tenant.id}`, 'PATCH', {
        name: 'Chico Dev Blank Secrets',
        serviceAccountJwk: '',
        logApiSecret: '',
      }),
      { params: Promise.resolve({ id: tenant.id }) },
    );
    expect(patchBlank.status).toBe(200);
    expect(fakeDbBundle.state.tenants[0].service_account_jwk_enc).toBe(originalJwkEnc);
    expect(fakeDbBundle.state.tenants[0].log_api_secret_enc).toBe(originalLogSecretEnc);

    const decryptedAfterBlank = await getTenantWithSecrets(tenant.id);
    expect(decryptedAfterBlank?.serviceAccountJwk).toBe(VALID_TENANT_PAYLOAD.serviceAccountJwk);
    expect(decryptedAfterBlank?.logApiSecret).toBe(VALID_TENANT_PAYLOAD.logApiSecret);

    // 3. Updating one secret replaces only that secret
    const patchOneSecret = await tenantPatch(
      makeJsonRequest(`http://localhost:3000/api/tenants/${tenant.id}`, 'PATCH', {
        serviceAccountJwk: '',
        logApiSecret: 'rotated-log-secret-999',
      }),
      { params: Promise.resolve({ id: tenant.id }) },
    );
    expect(patchOneSecret.status).toBe(200);
    expect(fakeDbBundle.state.tenants[0].service_account_jwk_enc).toBe(originalJwkEnc);
    expect(fakeDbBundle.state.tenants[0].log_api_secret_enc).not.toBe(originalLogSecretEnc);

    const decryptedAfterRotate = await getTenantWithSecrets(tenant.id);
    expect(decryptedAfterRotate?.serviceAccountJwk).toBe(VALID_TENANT_PAYLOAD.serviceAccountJwk);
    expect(decryptedAfterRotate?.logApiSecret).toBe('rotated-log-secret-999');
  });

  it('DELETE /api/tenants/[id] deletes tenant for iam_engineer and returns 404 when absent', async () => {
    await createUserAndLogin('iam_engineer', 'admin@example.com');

    const createRes = await tenantsPost(
      makeJsonRequest('http://localhost:3000/api/tenants', 'POST', VALID_TENANT_PAYLOAD),
    );
    const { tenant } = await createRes.json();

    const delRes = await tenantDelete(
      makeJsonRequest(`http://localhost:3000/api/tenants/${tenant.id}`, 'DELETE'),
      { params: Promise.resolve({ id: tenant.id }) },
    );
    expect(delRes.status).toBe(200);
    expect(fakeDbBundle.state.tenants).toHaveLength(0);

    const delMissing = await tenantDelete(
      makeJsonRequest(`http://localhost:3000/api/tenants/${tenant.id}`, 'DELETE'),
      { params: Promise.resolve({ id: tenant.id }) },
    );
    expect(delMissing.status).toBe(404);
  });

  it('POST /api/tenants/[id]/test treats 502, 503, and timeout as asleep_or_warming instead of 500', async () => {
    await createUserAndLogin('iam_engineer', 'admin@example.com');

    const createRes = await tenantsPost(
      makeJsonRequest('http://localhost:3000/api/tenants', 'POST', VALID_TENANT_PAYLOAD),
    );
    const { tenant } = await createRes.json();

    // 200 OK -> reachable
    globalThis.fetch = vi.fn().mockResolvedValueOnce(
      new Response(JSON.stringify({ version: '7.5' }), { status: 200 }),
    ) as typeof fetch;

    const okRes = await tenantTestPost(
      makeJsonRequest(`http://localhost:3000/api/tenants/${tenant.id}/test`, 'POST'),
      { params: Promise.resolve({ id: tenant.id }) },
    );
    expect(okRes.status).toBe(200);
    expect(await okRes.json()).toMatchObject({
      reachable: true,
      status: 'reachable',
      httpStatus: 200,
    });

    // 502 Bad Gateway -> asleep_or_warming
    globalThis.fetch = vi.fn().mockResolvedValueOnce(
      new Response('Bad Gateway', { status: 502 }),
    ) as typeof fetch;

    const badGwRes = await tenantTestPost(
      makeJsonRequest(`http://localhost:3000/api/tenants/${tenant.id}/test`, 'POST'),
      { params: Promise.resolve({ id: tenant.id }) },
    );
    expect(badGwRes.status).toBe(200);
    expect(await badGwRes.json()).toMatchObject({
      reachable: false,
      status: 'asleep_or_warming',
      httpStatus: 502,
    });

    // 503 Service Unavailable -> asleep_or_warming
    globalThis.fetch = vi.fn().mockResolvedValueOnce(
      new Response('Service Unavailable', { status: 503 }),
    ) as typeof fetch;

    const unavailRes = await tenantTestPost(
      makeJsonRequest(`http://localhost:3000/api/tenants/${tenant.id}/test`, 'POST'),
      { params: Promise.resolve({ id: tenant.id }) },
    );
    expect(unavailRes.status).toBe(200);
    expect(await unavailRes.json()).toMatchObject({
      reachable: false,
      status: 'asleep_or_warming',
      httpStatus: 503,
    });

    // Network timeout / AbortError -> asleep_or_warming
    const timeoutErr = new DOMException('The operation was aborted due to timeout', 'TimeoutError');
    globalThis.fetch = vi.fn().mockRejectedValueOnce(timeoutErr) as typeof fetch;

    const timeoutRes = await tenantTestPost(
      makeJsonRequest(`http://localhost:3000/api/tenants/${tenant.id}/test`, 'POST'),
      { params: Promise.resolve({ id: tenant.id }) },
    );
    expect(timeoutRes.status).toBe(200);
    expect(await timeoutRes.json()).toMatchObject({
      reachable: false,
      status: 'asleep_or_warming',
    });
  });

  it('POST /api/tenants/[id]/test enforces SSRF DNS re-validation and active check for tier2_support', async () => {
    await createUserAndLogin('iam_engineer', 'admin@example.com');

    const createRes = await tenantsPost(
      makeJsonRequest('http://localhost:3000/api/tenants', 'POST', VALID_TENANT_PAYLOAD),
    );
    const { tenant } = await createRes.json();

    // Simulate DNS rebinding after creation -> must block with 400 and never call fetch
    const fetchSpy = vi.fn();
    globalThis.fetch = fetchSpy as typeof fetch;
    mockDnsLookup.mockResolvedValueOnce([{ address: '169.254.169.254', family: 4 }]);

    const rebindRes = await tenantTestPost(
      makeJsonRequest(`http://localhost:3000/api/tenants/${tenant.id}/test`, 'POST'),
      { params: Promise.resolve({ id: tenant.id }) },
    );
    expect(rebindRes.status).toBe(400);
    expect(fetchSpy).not.toHaveBeenCalled();

    // Restore public DNS, deactivate tenant, and check tier2_support receives 403
    mockDnsLookup.mockResolvedValue([{ address: '34.120.10.5', family: 4 }]);
    await tenantPatch(
      makeJsonRequest(`http://localhost:3000/api/tenants/${tenant.id}`, 'PATCH', {
        isActive: false,
        managedUserObject: '',
      }),
      { params: Promise.resolve({ id: tenant.id }) },
    );
    expect(fakeDbBundle.state.tenants[0].managed_user_object).toBeNull();

    await createUserAndLogin('tier2_support', 'tier2@example.com');
    const pausedTestRes = await tenantTestPost(
      makeJsonRequest(`http://localhost:3000/api/tenants/${tenant.id}/test`, 'POST'),
      { params: Promise.resolve({ id: tenant.id }) },
    );
    expect(pausedTestRes.status).toBe(403);
  });

  it('rejects invalid IANA timezones in tenant schedule with 400', async () => {
    await createUserAndLogin('iam_engineer', 'admin@example.com');

    const badRes = await tenantsPost(
      makeJsonRequest('http://localhost:3000/api/tenants', 'POST', {
        ...VALID_TENANT_PAYLOAD,
        schedule: {
          ...VALID_TENANT_PAYLOAD.schedule,
          timezone: 'Invalid/Timezone',
        },
      }),
    );
    expect(badRes.status).toBe(400);
  });

  it('defaults logSources to [am-everything, idm-everything], persists custom logSources including [], and rejects invalid sources with 400', async () => {
    await createUserAndLogin('iam_engineer', 'admin@example.com');

    // Default when omitted
    const defaultCreateRes = await tenantsPost(
      makeJsonRequest('http://localhost:3000/api/tenants', 'POST', VALID_TENANT_PAYLOAD),
    );
    expect(defaultCreateRes.status).toBe(201);
    const { tenant: defaultTenant } = await defaultCreateRes.json();
    expect(defaultTenant.logSources).toEqual(['am-everything', 'idm-everything']);

    // Custom subset + all-21 catalog sources via PATCH
    const patchRes = await tenantPatch(
      makeJsonRequest(`http://localhost:3000/api/tenants/${defaultTenant.id}`, 'PATCH', {
        logSources: [
          'idm-everything',
          'idm-recon',
          'iga-api',
          'environment-access',
          'jas',
          'ws-everything',
          'am-config',
          'idm-everything',
        ],
      }),
      { params: Promise.resolve({ id: defaultTenant.id }) },
    );
    expect(patchRes.status).toBe(200);
    const patchedBody = await patchRes.json();
    expect(patchedBody.tenant.logSources).toEqual([
      'idm-everything',
      'idm-recon',
      'iga-api',
      'environment-access',
      'jas',
      'ws-everything',
      'am-config',
    ]);

    // Empty array preserved (not reverted to defaults)
    const emptyPatchRes = await tenantPatch(
      makeJsonRequest(`http://localhost:3000/api/tenants/${defaultTenant.id}`, 'PATCH', {
        logSources: [],
      }),
      { params: Promise.resolve({ id: defaultTenant.id }) },
    );
    expect(emptyPatchRes.status).toBe(200);
    const emptyBody = await emptyPatchRes.json();
    expect(emptyBody.tenant.logSources).toEqual([]);

    // Invalid log source name rejected with 400
    const badSourcePost = await tenantsPost(
      makeJsonRequest('http://localhost:3000/api/tenants', 'POST', {
        ...VALID_TENANT_PAYLOAD,
        logSources: ['am-everything', 'invalid-source'],
      }),
    );
    expect(badSourcePost.status).toBe(400);
  });
});
