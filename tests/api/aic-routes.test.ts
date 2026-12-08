import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { exportJWK, generateKeyPair } from 'jose';
import { createFakeAicDb } from '../helpers/fake-aic-db';
import { users } from '@/db/schema';
import { encryptSecret } from '@/lib/crypto/secrets';
import { SESSION_COOKIE_NAME, createSession } from '@/lib/auth/session';
import { clearAccessTokenCache } from '@/lib/aic/auth';

const mockCookieStore = {
  get: vi.fn<(name: string) => { value: string } | undefined>(),
};

const mockDnsLookup = vi.fn<
  (hostname: string, options?: unknown) => Promise<Array<{ address: string; family: number }>>
>();

let fakeDbBundle = createFakeAicDb();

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

import { GET as journeyGet } from '@/app/api/tenants/[id]/journeys/[treeName]/route';
import { POST as journeySyncPost } from '@/app/api/tenants/[id]/journeys/[treeName]/sync/route';
import { GET as userSnapshotGet } from '@/app/api/tenants/[id]/users/[userId]/snapshot/route';

const TENANT_ID = '11111111-1111-4111-8111-111111111111';

async function loginAs(role: 'iam_engineer' | 'tier2_support', email: string) {
  const [user] = await fakeDbBundle.db
    .insert(users)
    .values({
      email,
      name: role === 'iam_engineer' ? 'IAM Engineer' : 'Tier 2 Agent',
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

async function seedTenant() {
  const { privateKey } = await generateKeyPair('RS256', { extractable: true });
  const jwk = await exportJWK(privateKey);

  fakeDbBundle.state.tenants.push({
    id: TENANT_ID,
    name: 'Chico Dev Tenant',
    fqdn: 'openam-chico.forgeblocks.com',
    realm: 'alpha',
    service_account_id: 'sa-uuid-1234',
    service_account_jwk_enc: encryptSecret(JSON.stringify(jwk)),
    log_api_key: 'log-key-abc',
    log_api_secret_enc: encryptSecret('log-secret-xyz'),
    managed_user_object: 'alpha_user',
    username_attribute: 'userName',
    email_attribute: 'mail',
    is_active: true,
    schedule_json: null,
    created_by: null,
    created_at: new Date(),
    updated_at: new Date(),
  });
}

describe('AIC journey & user snapshot API routes', () => {
  const originalKey = process.env.TENANT_ENCRYPTION_KEY;
  const originalAuditHashTargets = process.env.AUDIT_HASH_TARGETS;
  const originalFetch = globalThis.fetch;

  beforeEach(async () => {
    delete process.env.AUDIT_HASH_TARGETS;
    process.env.TENANT_ENCRYPTION_KEY =
      '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';
    clearAccessTokenCache();
    fakeDbBundle = createFakeAicDb();
    mockCookieStore.get.mockReset();
    mockCookieStore.get.mockReturnValue(undefined);
    mockDnsLookup.mockReset();
    mockDnsLookup.mockResolvedValue([{ address: '34.120.10.5', family: 4 }]);
    await seedTenant();
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    if (originalKey === undefined) {
      delete process.env.TENANT_ENCRYPTION_KEY;
    } else {
      process.env.TENANT_ENCRYPTION_KEY = originalKey;
    }
    if (originalAuditHashTargets === undefined) {
      delete process.env.AUDIT_HASH_TARGETS;
    } else {
      process.env.AUDIT_HASH_TARGETS = originalAuditHashTargets;
    }
    vi.restoreAllMocks();
  });

  it('rejects unauthenticated requests with 401 across all AIC routes', async () => {
    const jRes = await journeyGet(
      new Request(`http://localhost:3000/api/tenants/${TENANT_ID}/journeys/Login`),
      { params: Promise.resolve({ id: TENANT_ID, treeName: 'Login' }) },
    );
    expect(jRes.status).toBe(401);

    const sRes = await journeySyncPost(
      new Request(`http://localhost:3000/api/tenants/${TENANT_ID}/journeys/Login/sync`, {
        method: 'POST',
      }),
      { params: Promise.resolve({ id: TENANT_ID, treeName: 'Login' }) },
    );
    expect(sRes.status).toBe(401);

    const uRes = await userSnapshotGet(
      new Request(`http://localhost:3000/api/tenants/${TENANT_ID}/users/alice/snapshot`),
      { params: Promise.resolve({ id: TENANT_ID, userId: 'alice' }) },
    );
    expect(uRes.status).toBe(401);
  });

  it('serves cached journeys even when tenant is asleep and strips scriptsJson for tier2_support', async () => {
    fakeDbBundle.state.journeyCache.push({
      id: '33333333-3333-4333-8333-333333333333',
      tenant_id: TENANT_ID,
      realm: 'alpha',
      tree_name: 'Login',
      rev: 'rev-1',
      tree_json: {
        _id: 'Login',
        nodes: {
          n1: { displayName: 'Risk', nodeType: 'ScriptedDecisionNode', x: 10, y: 20, connections: {} },
        },
        staticNodes: {},
      },
      nodes_json: {
        n1: { _id: 'n1', script: 's1' },
      },
      scripts_json: {
        s1: { id: 's1', name: 'RiskScript', language: 'JAVASCRIPT', script: 'TOP_SECRET_SOURCE' },
      },
      synced_at: new Date(),
    });

    const fetchSpy = vi.fn().mockResolvedValue(new Response('Bad Gateway', { status: 502 }));
    globalThis.fetch = fetchSpy as typeof fetch;

    await loginAs('tier2_support', 'tier2@example.com');
    const tier2Res = await journeyGet(
      new Request(`http://localhost:3000/api/tenants/${TENANT_ID}/journeys/Login`),
      { params: Promise.resolve({ id: TENANT_ID, treeName: 'Login' }) },
    );
    expect(tier2Res.status).toBe(200);
    expect(fetchSpy).not.toHaveBeenCalled();
    const tier2Body = await tier2Res.json();
    expect(tier2Body.source).toBe('cache');
    expect(tier2Body.journey.scriptsJson).toEqual({});
    expect(JSON.stringify(tier2Body)).not.toContain('TOP_SECRET_SOURCE');

    await loginAs('iam_engineer', 'eng@example.com');
    const engRes = await journeyGet(
      new Request(`http://localhost:3000/api/tenants/${TENANT_ID}/journeys/Login`),
      { params: Promise.resolve({ id: TENANT_ID, treeName: 'Login' }) },
    );
    expect(engRes.status).toBe(200);
    const engBody = await engRes.json();
    expect(engBody.journey.scriptsJson.s1.script).toBe('TOP_SECRET_SOURCE');
  });

  it('returns 503 TENANT_ASLEEP when uncached journey fetch hits sleeping tenant, and forbids tier2_support from /sync', async () => {
    globalThis.fetch = vi
      .fn()
      .mockResolvedValue(new Response('Bad Gateway', { status: 502 })) as typeof fetch;

    await loginAs('tier2_support', 'tier2@example.com');

    const uncachedRes = await journeyGet(
      new Request(`http://localhost:3000/api/tenants/${TENANT_ID}/journeys/UncachedTree`),
      { params: Promise.resolve({ id: TENANT_ID, treeName: 'UncachedTree' }) },
    );
    expect(uncachedRes.status).toBe(503);
    expect(await uncachedRes.json()).toMatchObject({
      code: 'TENANT_ASLEEP',
      httpStatus: 502,
    });

    const forbiddenSync = await journeySyncPost(
      new Request(`http://localhost:3000/api/tenants/${TENANT_ID}/journeys/Login/sync`, {
        method: 'POST',
      }),
      { params: Promise.resolve({ id: TENANT_ID, treeName: 'Login' }) },
    );
    expect(forbiddenSync.status).toBe(403);
  });

  it('redacts scriptsJson for tier2_support even on live cache-miss fetch while caching scripts for iam_engineer', async () => {
    globalThis.fetch = vi.fn().mockImplementation(async (url: string) => {
      const path = new URL(url).pathname;
      if (path === '/am/oauth2/access_token') {
        return new Response(JSON.stringify({ access_token: 'sa-tok', expires_in: 600 }), {
          status: 200,
        });
      }
      if (path.endsWith('/trees/LiveTree')) {
        return new Response(
          JSON.stringify({
            _id: 'LiveTree',
            _rev: 'rev-1',
            nodes: {
              n1: { displayName: 'Script', nodeType: 'ScriptedDecisionNode', x: 1, y: 2, connections: {} },
            },
            staticNodes: {},
          }),
          { status: 200 },
        );
      }
      if (path.endsWith('/nodes/ScriptedDecisionNode/n1')) {
        return new Response(JSON.stringify({ _id: 'n1', script: 's1' }), { status: 200 });
      }
      if (path.endsWith('/scripts/s1')) {
        return new Response(
          JSON.stringify({
            _id: 's1',
            name: 'LiveScript',
            language: 'JAVASCRIPT',
            script: Buffer.from('const secret = "LIVE_SECRET";', 'utf8').toString('base64'),
          }),
          { status: 200 },
        );
      }
      return new Response('Not found', { status: 404 });
    }) as typeof fetch;

    await loginAs('tier2_support', 'tier2@example.com');
    const missRes = await journeyGet(
      new Request(`http://localhost:3000/api/tenants/${TENANT_ID}/journeys/LiveTree`),
      { params: Promise.resolve({ id: TENANT_ID, treeName: 'LiveTree' }) },
    );
    expect(missRes.status).toBe(200);
    const missBody = await missRes.json();
    expect(missBody.source).toBe('live');
    expect(missBody.journey.scriptsJson).toEqual({});
    expect(JSON.stringify(missBody)).not.toContain('LIVE_SECRET');

    // Subsequent iam_engineer read from cache receives the full decoded script
    await loginAs('iam_engineer', 'eng@example.com');
    const engRes = await journeyGet(
      new Request(`http://localhost:3000/api/tenants/${TENANT_ID}/journeys/LiveTree`),
      { params: Promise.resolve({ id: TENANT_ID, treeName: 'LiveTree' }) },
    );
    expect(engRes.status).toBe(200);
    const engBody = await engRes.json();
    expect(engBody.source).toBe('cache');
    expect(engBody.journey.scriptsJson.s1.script).toBe('const secret = "LIVE_SECRET";');
  });

  it('POST /sync refreshes cache and writes audit log for iam_engineer', async () => {
    await loginAs('iam_engineer', 'eng@example.com');

    globalThis.fetch = vi.fn().mockImplementation(async (url: string) => {
      const path = new URL(url).pathname;
      if (path === '/am/oauth2/access_token') {
        return new Response(JSON.stringify({ access_token: 'sa-tok', expires_in: 600 }), {
          status: 200,
        });
      }
      if (path.endsWith('/trees/FreshTree')) {
        return new Response(
          JSON.stringify({ _id: 'FreshTree', _rev: 'rev-fresh', nodes: {}, staticNodes: {} }),
          { status: 200 },
        );
      }
      return new Response('Not found', { status: 404 });
    }) as typeof fetch;

    const syncRes = await journeySyncPost(
      new Request(`http://localhost:3000/api/tenants/${TENANT_ID}/journeys/FreshTree/sync`, {
        method: 'POST',
      }),
      { params: Promise.resolve({ id: TENANT_ID, treeName: 'FreshTree' }) },
    );
    expect(syncRes.status).toBe(200);
    const body = await syncRes.json();
    expect(body.journey.rev).toBe('rev-fresh');
    expect(fakeDbBundle.state.auditLogs).toHaveLength(1);
    expect(fakeDbBundle.state.auditLogs[0]).toMatchObject({
      action: 'journey.sync',
      tree_name: 'FreshTree',
      tenant_id: TENANT_ID,
    });
  });

  it('GET /users/[userId]/snapshot returns sanitized MFA devices, hashes audit target, and maps 502 to 503 TENANT_ASLEEP', async () => {
    await loginAs('tier2_support', 'tier2@example.com');

    globalThis.fetch = vi.fn().mockImplementation(async (url: string) => {
      const path = new URL(url).pathname;
      if (path === '/am/oauth2/access_token') {
        return new Response(JSON.stringify({ access_token: 'sa-tok', expires_in: 600 }), {
          status: 200,
        });
      }
      if (path.includes('/openidm/managed/alpha_user/u-1')) {
        return new Response(
          JSON.stringify({
            _id: 'u-1',
            userName: 'Alice.User',
            mail: 'alice@example.com',
            accountStatus: 'active',
          }),
          { status: 200 },
        );
      }
      if (path.includes('/devices/2fa/webauthn')) {
        return new Response(
          JSON.stringify({
            result: [
              {
                uuid: 'wa-1',
                deviceName: 'YubiKey',
                createdDate: 1700000000000,
                publicKey: 'SECRET_KEY',
                credentialId: 'SECRET_CRED',
              },
            ],
          }),
          { status: 200 },
        );
      }
      if (path.includes('/devices/2fa/')) {
        return new Response(JSON.stringify({ result: [] }), { status: 200 });
      }
      return new Response('Not found', { status: 404 });
    }) as typeof fetch;

    const snapRes = await userSnapshotGet(
      new Request(`http://localhost:3000/api/tenants/${TENANT_ID}/users/u-1/snapshot`),
      { params: Promise.resolve({ id: TENANT_ID, userId: 'u-1' }) },
    );
    expect(snapRes.status).toBe(200);
    const snapBody = await snapRes.json();
    expect(snapBody.snapshot.devices).toHaveLength(1);
    expect(snapBody.snapshot.devices[0]).toEqual({
      id: 'wa-1',
      factor: 'webauthn',
      deviceName: 'YubiKey',
      createdAt: new Date(1700000000000).toISOString(),
      lastUsedAt: null,
    });
    expect(JSON.stringify(snapBody)).not.toContain('SECRET_KEY');
    expect(JSON.stringify(snapBody)).not.toContain('SECRET_CRED');

    expect(fakeDbBundle.state.auditLogs).toHaveLength(1);
    expect(fakeDbBundle.state.auditLogs[0].action).toBe('user.snapshot');
    expect(fakeDbBundle.state.auditLogs[0].target_hash).toBe('Alice.User');

    // Sleeping tenant during snapshot -> 503 TENANT_ASLEEP
    globalThis.fetch = vi.fn().mockImplementation(async (url: string) => {
      if (url.endsWith('/am/oauth2/access_token')) {
        return new Response(JSON.stringify({ access_token: 'sa-tok', expires_in: 600 }), {
          status: 200,
        });
      }
      return new Response('Bad Gateway', { status: 502 });
    }) as typeof fetch;

    const asleepRes = await userSnapshotGet(
      new Request(`http://localhost:3000/api/tenants/${TENANT_ID}/users/u-1/snapshot`),
      { params: Promise.resolve({ id: TENANT_ID, userId: 'u-1' }) },
    );
    expect(asleepRes.status).toBe(503);
    expect(await asleepRes.json()).toMatchObject({
      code: 'TENANT_ASLEEP',
      httpStatus: 502,
    });
  });

  it('rejects dot-segment and delimiter route params (%2e%2e, .., ., /, \\, ?, #) with 400 and never calls fetch', async () => {
    await loginAs('iam_engineer', 'eng@example.com');
    const fetchSpy = vi.fn().mockResolvedValue(new Response('{}', { status: 200 }));
    globalThis.fetch = fetchSpy as typeof fetch;

    const badParams = ['%2e%2e', '..', '.', '%2e', '', 'a%2fb', 'a%5cb', 'a%3fb', 'a%23b'];

    for (const bad of badParams) {
      const jRes = await journeyGet(
        new Request(`http://localhost:3000/api/tenants/${TENANT_ID}/journeys/${bad || 'empty'}`),
        { params: Promise.resolve({ id: TENANT_ID, treeName: bad }) },
      );
      expect(jRes.status).toBe(400);

      const sRes = await journeySyncPost(
        new Request(`http://localhost:3000/api/tenants/${TENANT_ID}/journeys/${bad || 'empty'}/sync`, {
          method: 'POST',
        }),
        { params: Promise.resolve({ id: TENANT_ID, treeName: bad }) },
      );
      expect(sRes.status).toBe(400);

      const uRes = await userSnapshotGet(
        new Request(`http://localhost:3000/api/tenants/${TENANT_ID}/users/${bad || 'empty'}/snapshot`),
        { params: Promise.resolve({ id: TENANT_ID, userId: bad }) },
      );
      expect(uRes.status).toBe(400);
    }

    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('rejects untrusted AIC InnerTreeEvaluatorNode tree ".." with 400 without fetching or caching parent endpoints', async () => {
    await loginAs('iam_engineer', 'eng@example.com');

    const requestedPaths: string[] = [];
    globalThis.fetch = vi.fn().mockImplementation(async (url: string) => {
      const path = new URL(url).pathname;
      requestedPaths.push(path);
      if (path === '/am/oauth2/access_token') {
        return new Response(JSON.stringify({ access_token: 'sa-tok', expires_in: 600 }), {
          status: 200,
        });
      }
      if (path.endsWith('/trees/ParentTree')) {
        return new Response(
          JSON.stringify({
            _id: 'ParentTree',
            _rev: 'rev-1',
            nodes: {
              n1: {
                displayName: 'Inner',
                nodeType: 'InnerTreeEvaluatorNode',
                x: 1,
                y: 2,
                connections: {},
              },
            },
            staticNodes: {},
          }),
          { status: 200 },
        );
      }
      if (path.endsWith('/nodes/InnerTreeEvaluatorNode/n1')) {
        return new Response(JSON.stringify({ _id: 'n1', tree: '..' }), { status: 200 });
      }
      return new Response('Unexpected fetch', { status: 500 });
    }) as typeof fetch;

    const res = await journeyGet(
      new Request(`http://localhost:3000/api/tenants/${TENANT_ID}/journeys/ParentTree`),
      { params: Promise.resolve({ id: TENANT_ID, treeName: 'ParentTree' }) },
    );

    expect(res.status).toBe(400);
    expect(requestedPaths.some((p) => p.endsWith('/trees/..') || p === '/am/json/realms/root/realms/alpha/realm-config/authentication/authenticationtrees')).toBe(false);
    expect(fakeDbBundle.state.journeyCache.some((row) => row.tree_name === '..')).toBe(false);
  });

  it('blocks live AIC endpoints with 409 TENANT_PAUSED when tenant isActive=false while still serving cached journeys', async () => {
    await loginAs('iam_engineer', 'eng@example.com');
    fakeDbBundle.state.tenants[0].is_active = false;
    fakeDbBundle.state.journeyCache.push({
      id: '33333333-3333-4333-8333-333333333333',
      tenant_id: TENANT_ID,
      realm: 'alpha',
      tree_name: 'CachedTree',
      rev: 'rev-1',
      tree_json: { _id: 'CachedTree', nodes: {}, staticNodes: {} },
      nodes_json: {},
      scripts_json: {},
      synced_at: new Date(),
    });

    const fetchSpy = vi.fn().mockResolvedValue(new Response('{}', { status: 200 }));
    globalThis.fetch = fetchSpy as typeof fetch;

    const cachedRes = await journeyGet(
      new Request(`http://localhost:3000/api/tenants/${TENANT_ID}/journeys/CachedTree`),
      { params: Promise.resolve({ id: TENANT_ID, treeName: 'CachedTree' }) },
    );
    expect(cachedRes.status).toBe(200);
    expect(await cachedRes.json()).toMatchObject({ source: 'cache' });

    const missRes = await journeyGet(
      new Request(`http://localhost:3000/api/tenants/${TENANT_ID}/journeys/UncachedTree`),
      { params: Promise.resolve({ id: TENANT_ID, treeName: 'UncachedTree' }) },
    );
    expect(missRes.status).toBe(409);
    expect(await missRes.json()).toMatchObject({ code: 'TENANT_PAUSED' });

    const syncRes = await journeySyncPost(
      new Request(`http://localhost:3000/api/tenants/${TENANT_ID}/journeys/CachedTree/sync`, {
        method: 'POST',
      }),
      { params: Promise.resolve({ id: TENANT_ID, treeName: 'CachedTree' }) },
    );
    expect(syncRes.status).toBe(409);
    expect(await syncRes.json()).toMatchObject({ code: 'TENANT_PAUSED' });

    const snapRes = await userSnapshotGet(
      new Request(`http://localhost:3000/api/tenants/${TENANT_ID}/users/alice/snapshot`),
      { params: Promise.resolve({ id: TENANT_ID, userId: 'alice' }) },
    );
    expect(snapRes.status).toBe(409);
    expect(await snapRes.json()).toMatchObject({ code: 'TENANT_PAUSED' });

    expect(fetchSpy).not.toHaveBeenCalled();
  });
});
