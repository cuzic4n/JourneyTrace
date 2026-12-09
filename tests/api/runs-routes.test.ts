import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { exportJWK, generateKeyPair } from 'jose';
import { createFakeAicDb } from '../helpers/fake-aic-db';
import { users } from '@/db/schema';
import { encryptSecret } from '@/lib/crypto/secrets';
import { SESSION_COOKIE_NAME, createSession } from '@/lib/auth/session';
import { clearAccessTokenCache } from '@/lib/aic/auth';
import { TREE_EVENT_QUERY_FILTER } from '@/lib/logs/aic-provider';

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

import { POST as searchRunsPost } from '@/app/api/tenants/[id]/runs/search/route';
import { POST as tailRunsPost } from '@/app/api/tenants/[id]/runs/tail/route';
import { GET as runTraceGet } from '@/app/api/tenants/[id]/runs/[trackingId]/route';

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

describe('Run search & trace API routes', () => {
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

  it('rejects unauthenticated requests with 401 and invalid trackingId params with 400', async () => {
    const s401 = await searchRunsPost(
      new Request(`http://localhost:3000/api/tenants/${TENANT_ID}/runs/search`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ query: 'alice' }),
      }),
      { params: Promise.resolve({ id: TENANT_ID }) },
    );
    expect(s401.status).toBe(401);

    const t401 = await runTraceGet(
      new Request(`http://localhost:3000/api/tenants/${TENANT_ID}/runs/trk-1`),
      { params: Promise.resolve({ id: TENANT_ID, trackingId: 'trk-1' }) },
    );
    expect(t401.status).toBe(401);

    await loginAs('tier2_support', 'tier2@example.com');
    const fetchSpy = vi.fn().mockResolvedValue(new Response('{}', { status: 200 }));
    globalThis.fetch = fetchSpy as typeof fetch;

    for (const bad of ['..', '%2e%2e', '.', '', 'a%2fb', 'a%5cb', 'a%3fb', 'a%23b']) {
      const res = await runTraceGet(
        new Request(`http://localhost:3000/api/tenants/${TENANT_ID}/runs/${bad || 'empty'}`),
        { params: Promise.resolve({ id: TENANT_ID, trackingId: bad }) },
      );
      expect(res.status).toBe(400);
    }
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('POST /runs/search supports 15m preset, rejects >24h windows and disallowed presets with 400, records audit target, and maps asleep 502 to 503', async () => {
    await loginAs('tier2_support', 'tier2@example.com');

    const badWindowRes = await searchRunsPost(
      new Request(`http://localhost:3000/api/tenants/${TENANT_ID}/runs/search`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          query: 'alice',
          beginTime: '2026-12-01T00:00:00.000Z',
          endTime: '2026-12-02T01:00:00.000Z', // 25h > 24h cap
        }),
      }),
      { params: Promise.resolve({ id: TENANT_ID }) },
    );
    expect(badWindowRes.status).toBe(400);

    for (const badPreset of ['72h', '7d']) {
      const badPresetRes = await searchRunsPost(
        new Request(`http://localhost:3000/api/tenants/${TENANT_ID}/runs/search`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            query: 'alice',
            preset: badPreset,
          }),
        }),
        { params: Promise.resolve({ id: TENANT_ID }) },
      );
      expect(badPresetRes.status).toBe(400);
    }

    globalThis.fetch = vi.fn().mockImplementation(async (url: string) => {
      const parsed = new URL(url);
      if (parsed.pathname === '/am/oauth2/access_token') {
        return new Response(JSON.stringify({ access_token: 'sa-tok', expires_in: 600 }), {
          status: 200,
        });
      }
      if (parsed.pathname.includes('/openidm/managed/alpha_user')) {
        return new Response(
          JSON.stringify({
            result: [{ _id: 'u-1', userName: 'alice', mail: 'alice@example.com' }],
          }),
          { status: 200 },
        );
      }
      if (parsed.pathname === '/monitoring/logs') {
        return new Response(
          JSON.stringify({
            result: [
              {
                timestamp: '2026-12-07T09:00:00.000Z',
                source: 'am-authentication',
                payload: {
                  eventName: 'AM-TREE-LOGIN-COMPLETED',
                  transactionId: 'tx-1',
                  trackingIds: ['trk-abc'],
                  principal: ['alice'],
                  result: 'SUCCESSFUL',
                  entries: [{ info: { treeName: 'Login' } }],
                },
              },
            ],
          }),
          { status: 200 },
        );
      }
      return new Response('Not Found', { status: 404 });
    }) as typeof fetch;

    const okRes = await searchRunsPost(
      new Request(`http://localhost:3000/api/tenants/${TENANT_ID}/runs/search`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          query: 'Alice@Example.com',
          queryType: 'user',
          beginTime: '2026-12-07T00:00:00.000Z',
          endTime: '2026-12-07T12:00:00.000Z',
        }),
      }),
      { params: Promise.resolve({ id: TENANT_ID }) },
    );
    expect(okRes.status).toBe(200);
    const body = await okRes.json();
    expect(body.runs).toHaveLength(1);
    expect(body.runs[0].trackingId).toBe('trk-abc');

    const preset15mRes = await searchRunsPost(
      new Request(`http://localhost:3000/api/tenants/${TENANT_ID}/runs/search`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          query: '',
          preset: '15m',
        }),
      }),
      { params: Promise.resolve({ id: TENANT_ID }) },
    );
    expect(preset15mRes.status).toBe(200);
    const preset15mBody = await preset15mRes.json();
    expect(
      Date.parse(preset15mBody.window.endTime) - Date.parse(preset15mBody.window.beginTime),
    ).toBe(15 * 60 * 1000);

    expect(fakeDbBundle.state.auditLogs).toHaveLength(2);
    expect(fakeDbBundle.state.auditLogs[0]).toMatchObject({
      action: 'runs.search',
      tenant_id: TENANT_ID,
      target_hash: 'Alice@Example.com',
    });

    // Sleeping tenant -> 503 TENANT_ASLEEP
    globalThis.fetch = vi
      .fn()
      .mockResolvedValue(new Response('Bad Gateway', { status: 502 })) as typeof fetch;

    const asleepRes = await searchRunsPost(
      new Request(`http://localhost:3000/api/tenants/${TENANT_ID}/runs/search`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ query: 'trk-abc', queryType: 'trackingId' }),
      }),
      { params: Promise.resolve({ id: TENANT_ID }) },
    );
    expect(asleepRes.status).toBe(503);
    expect(await asleepRes.json()).toMatchObject({ code: 'TENANT_ASLEEP', httpStatus: 502 });
  });

  it('GET /runs/[trackingId] enforces RBAC redaction for tier2_support vs iam_engineer and logs non-PII audit entry', async () => {
    globalThis.fetch = vi.fn().mockImplementation(async (url: string) => {
      const parsed = new URL(url);
      if (parsed.pathname === '/monitoring/logs') {
        const source = parsed.searchParams.get('source');
        if (source === 'am-authentication') {
          return new Response(
            JSON.stringify({
              result: [
                {
                  timestamp: '2026-12-07T09:00:00.000Z',
                  source: 'am-authentication',
                  payload: {
                    eventName: 'AM-NODE-LOGIN-COMPLETED',
                    transactionId: 'tx-1',
                    trackingIds: ['trk-123'],
                    principal: ['alice'],
                    entries: [
                      {
                        info: {
                          treeName: 'ComplexLogin',
                          nodeId: 'n1',
                          displayName: 'Risk',
                          nodeType: 'ScriptedDecisionNode',
                          nodeOutcome: 'Error',
                        },
                      },
                    ],
                  },
                },
                {
                  timestamp: '2026-12-07T09:00:01.000Z',
                  source: 'am-authentication',
                  payload: {
                    eventName: 'AM-TREE-LOGIN-COMPLETED',
                    transactionId: 'tx-1',
                    trackingIds: ['trk-123'],
                    principal: ['alice'],
                    result: 'FAILED',
                    entries: [{ info: { treeName: 'ComplexLogin' } }],
                  },
                },
              ],
            }),
            { status: 200 },
          );
        }
        if (source === 'idm-everything') {
          return new Response(
            JSON.stringify({
              result: [
                {
                  timestamp: '2026-12-07T09:00:00.600Z',
                  source: 'idm-everything',
                  payload: {
                    level: 'ERROR',
                    transactionId: 'tx-1/0',
                    message: 'IDM managed object update failed',
                    exception:
                      'org.forgerock.openidm.objset.BadRequestException: Invalid field\n\tat org.forgerock.openidm.managed.ManagedObjectSet.update(ManagedObjectSet.java:55)',
                    internalIdmToken: 'RAW_IDM_SECRET',
                  },
                },
              ],
            }),
            { status: 200 },
          );
        }
        return new Response(
          JSON.stringify({
            result: [
              {
                timestamp: '2026-12-07T09:00:00.500Z',
                source: 'am-everything',
                payload: {
                  level: 'ERROR',
                  transactionId: 'tx-1',
                  message: 'Script failed',
                  exception:
                    'javax.script.ScriptException: SecretBug\n\tat org.forgerock.openam.Script.eval(Script.java:55)',
                  internalToken: 'RAW_PAYLOAD_SECRET',
                },
              },
            ],
          }),
          { status: 200 },
        );
      }
      return new Response('Not Found', { status: 404 });
    }) as typeof fetch;

    await loginAs('tier2_support', 'tier2@example.com');
    const tier2Res = await runTraceGet(
      new Request(
        `http://localhost:3000/api/tenants/${TENANT_ID}/runs/trk-123?beginTime=2026-12-07T08:00:00.000Z&endTime=2026-12-07T10:00:00.000Z`,
      ),
      { params: Promise.resolve({ id: TENANT_ID, trackingId: 'trk-123' }) },
    );
    expect(tier2Res.status).toBe(200);
    const tier2Body = await tier2Res.json();
    expect(tier2Body.trace.redactedForRole).toBe('tier2_support');
    expect(JSON.stringify(tier2Body)).not.toContain('RAW_PAYLOAD_SECRET');
    expect(JSON.stringify(tier2Body)).not.toContain('Script.java:55');

    expect(fakeDbBundle.state.auditLogs).toHaveLength(1);
    expect(fakeDbBundle.state.auditLogs[0]).toMatchObject({
      action: 'runs.trace',
      tracking_id: 'trk-123',
      tree_name: 'ComplexLogin',
    });
    expect(JSON.stringify(fakeDbBundle.state.auditLogs[0])).not.toContain('alice');

    await loginAs('iam_engineer', 'eng@example.com');
    const engRes = await runTraceGet(
      new Request(
        `http://localhost:3000/api/tenants/${TENANT_ID}/runs/trk-123?beginTime=2026-12-07T08:00:00.000Z&endTime=2026-12-07T10:00:00.000Z`,
      ),
      { params: Promise.resolve({ id: TENANT_ID, trackingId: 'trk-123' }) },
    );
    expect(engRes.status).toBe(200);
    const engBody = await engRes.json();
    expect(engBody.trace.redactedForRole).toBe('iam_engineer');
    expect(engBody.trace.queriedDebugSources).toEqual(['am-everything']);
    expect(JSON.stringify(engBody)).toContain('RAW_PAYLOAD_SECRET');
    expect(JSON.stringify(engBody)).toContain('Script.java:55');

    // Also support ?debugSources=am-everything,idm-everything, ?debugSources=idm-everything, ?debugSources=none, and reject invalid sources with 400
    const combinedRes = await runTraceGet(
      new Request(
        `http://localhost:3000/api/tenants/${TENANT_ID}/runs/trk-123?beginTime=2026-12-07T08:00:00.000Z&endTime=2026-12-07T10:00:00.000Z&debugSources=am-everything,idm-everything`,
      ),
      { params: Promise.resolve({ id: TENANT_ID, trackingId: 'trk-123' }) },
    );
    expect(combinedRes.status).toBe(200);
    const combinedBody = await combinedRes.json();
    expect(combinedBody.trace.queriedDebugSources).toEqual(['am-everything', 'idm-everything']);
    expect(JSON.stringify(combinedBody)).toContain('RAW_IDM_SECRET');

    const idmOnlyRes = await runTraceGet(
      new Request(
        `http://localhost:3000/api/tenants/${TENANT_ID}/runs/trk-123?beginTime=2026-12-07T08:00:00.000Z&endTime=2026-12-07T10:00:00.000Z&debugSources=idm-everything`,
      ),
      { params: Promise.resolve({ id: TENANT_ID, trackingId: 'trk-123' }) },
    );
    expect(idmOnlyRes.status).toBe(200);
    const idmOnlyBody = await idmOnlyRes.json();
    expect(idmOnlyBody.trace.queriedDebugSources).toEqual(['idm-everything']);
    expect(idmOnlyBody.trace.steps[0].debugLogs).toHaveLength(1);
    expect(idmOnlyBody.trace.steps[0].debugLogs[0].logSource).toBe('idm-everything');

    const noneRes = await runTraceGet(
      new Request(
        `http://localhost:3000/api/tenants/${TENANT_ID}/runs/trk-123?beginTime=2026-12-07T08:00:00.000Z&endTime=2026-12-07T10:00:00.000Z&debugSources=none`,
      ),
      { params: Promise.resolve({ id: TENANT_ID, trackingId: 'trk-123' }) },
    );
    expect(noneRes.status).toBe(200);
    const noneBody = await noneRes.json();
    expect(noneBody.trace.queriedDebugSources).toEqual([]);
    expect(noneBody.trace.steps[0].debugLogs).toEqual([]);

    const invalidSourceRes = await runTraceGet(
      new Request(
        `http://localhost:3000/api/tenants/${TENANT_ID}/runs/trk-123?debugSources=bogus-source`,
      ),
      { params: Promise.resolve({ id: TENANT_ID, trackingId: 'trk-123' }) },
    );
    expect(invalidSourceRes.status).toBe(400);
    expect(await invalidSourceRes.json()).toMatchObject({ code: 'INVALID_LOG_SOURCE' });
  });

  it('blocks live run search and trace endpoints with 409 TENANT_PAUSED when tenant isActive=false', async () => {
    await loginAs('tier2_support', 'tier2@example.com');
    fakeDbBundle.state.tenants[0].is_active = false;

    const fetchSpy = vi.fn().mockResolvedValue(new Response('{}', { status: 200 }));
    globalThis.fetch = fetchSpy as typeof fetch;

    const searchRes = await searchRunsPost(
      new Request(`http://localhost:3000/api/tenants/${TENANT_ID}/runs/search`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ query: 'alice' }),
      }),
      { params: Promise.resolve({ id: TENANT_ID }) },
    );
    expect(searchRes.status).toBe(409);
    expect(await searchRes.json()).toMatchObject({ code: 'TENANT_PAUSED' });

    const traceRes = await runTraceGet(
      new Request(`http://localhost:3000/api/tenants/${TENANT_ID}/runs/trk-123`),
      { params: Promise.resolve({ id: TENANT_ID, trackingId: 'trk-123' }) },
    );
    expect(traceRes.status).toBe(409);
    expect(await traceRes.json()).toMatchObject({ code: 'TENANT_PAUSED' });

    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('routes mistyped email or whitespace queries in trackingId searches into target_hash instead of tracking_id', async () => {
    await loginAs('tier2_support', 'tier2@example.com');
    globalThis.fetch = vi.fn().mockImplementation(async () =>
      new Response(JSON.stringify({ result: [] }), { status: 200 }),
    ) as typeof fetch;

    const emailRes = await searchRunsPost(
      new Request(`http://localhost:3000/api/tenants/${TENANT_ID}/runs/search`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ query: 'alice@example.com', queryType: 'trackingId' }),
      }),
      { params: Promise.resolve({ id: TENANT_ID }) },
    );
    expect(emailRes.status).toBe(200);

    const spaceRes = await searchRunsPost(
      new Request(`http://localhost:3000/api/tenants/${TENANT_ID}/runs/search`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ query: 'Alice Smith', queryType: 'trackingId' }),
      }),
      { params: Promise.resolve({ id: TENANT_ID }) },
    );
    expect(spaceRes.status).toBe(200);

    const validRes = await searchRunsPost(
      new Request(`http://localhost:3000/api/tenants/${TENANT_ID}/runs/search`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ query: 'trk-valid-001', queryType: 'trackingId' }),
      }),
      { params: Promise.resolve({ id: TENANT_ID }) },
    );
    expect(validRes.status).toBe(200);

    expect(fakeDbBundle.state.auditLogs).toHaveLength(3);
    expect(fakeDbBundle.state.auditLogs[0]).toMatchObject({
      action: 'runs.search',
      tracking_id: null,
      target_hash: 'alice@example.com',
    });
    expect(fakeDbBundle.state.auditLogs[1]).toMatchObject({
      action: 'runs.search',
      tracking_id: null,
      target_hash: 'Alice Smith',
    });
    expect(fakeDbBundle.state.auditLogs[2]).toMatchObject({
      action: 'runs.search',
      tracking_id: 'trk-valid-001',
      target_hash: null,
    });
  });

  it('allows blank query recent-runs search and logs non-PII null targetHash/trackingId', async () => {
    await loginAs('iam_engineer', 'eng@example.com');
    const seenUrls: URL[] = [];

    globalThis.fetch = vi.fn().mockImplementation(async (url: string) => {
      const parsed = new URL(url);
      if (parsed.pathname === '/monitoring/logs') {
        seenUrls.push(parsed);
        return new Response(
          JSON.stringify({
            result: [
              {
                timestamp: '2026-12-07T08:00:00.000Z',
                type: 'application/json',
                source: 'am-authentication',
                payload: {
                  eventName: 'AM-TREE-LOGIN-COMPLETED',
                  transactionId: 'tx-openam-1',
                  trackingIds: ['trk-openam-1'],
                  principal: 'chico',
                  result: 'SUCCESSFUL',
                  entries: [
                    {
                      info: {
                        treeName: 'Login',
                        nodeId: '70e691a5-1e33-4ac3-a356-e7b6d60d92e0',
                        displayName: 'Success',
                        nodeType: 'SuccessNode',
                        nodeOutcome: 'SUCCESSFUL',
                      },
                    },
                  ],
                },
              },
            ],
          }),
          { status: 200 },
        );
      }
      return new Response('Not found', { status: 404 });
    }) as typeof fetch;

    const res = await searchRunsPost(
      new Request(`http://localhost:3000/api/tenants/${TENANT_ID}/runs/search`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ query: '', preset: '24h' }),
      }),
      { params: Promise.resolve({ id: TENANT_ID }) },
    );

    expect(res.status).toBe(200);
    const body = (await res.json()) as { runs: Array<{ trackingId: string }> };
    expect(body.runs).toHaveLength(1);
    expect(body.runs[0].trackingId).toBe('trk-openam-1');
    expect(seenUrls[0].searchParams.get('_queryFilter')).toBe(TREE_EVENT_QUERY_FILTER);
    expect(fakeDbBundle.state.auditLogs[0]).toMatchObject({
      action: 'runs.search',
      target_hash: null,
      tracking_id: null,
    });
  });

  it('POST /runs/tail enforces auth, proxies /monitoring/logs/tail with cursor pagination, and skips per-poll audit spam', async () => {
    const unauthRes = await tailRunsPost(
      new Request(`http://localhost:3000/api/tenants/${TENANT_ID}/runs/tail`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ query: '' }),
      }),
      { params: Promise.resolve({ id: TENANT_ID }) },
    );
    expect(unauthRes.status).toBe(401);

    await loginAs('iam_engineer', 'eng@example.com');
    const tailUrls: URL[] = [];
    globalThis.fetch = vi.fn().mockImplementation(async (url: string) => {
      const parsed = new URL(url);
      if (parsed.pathname === '/monitoring/logs/tail') {
        tailUrls.push(parsed);
        const hasCookie = Boolean(parsed.searchParams.get('_pagedResultsCookie'));
        return new Response(
          JSON.stringify({
            pagedResultsCookie: hasCookie ? 'cursor-2' : 'cursor-1',
            result: hasCookie
              ? []
              : [
                  {
                    timestamp: '2026-12-08T22:01:00.000Z',
                    source: 'am-authentication',
                    payload: {
                      eventName: 'AM-TREE-LOGIN-COMPLETED',
                      transactionId: 'tx-tail-route-1',
                      trackingIds: ['trk-tail-route-1'],
                      principal: 'chico',
                      result: 'SUCCESSFUL',
                      entries: [{ info: { treeName: 'Login' } }],
                    },
                  },
                ],
          }),
          { status: 200 },
        );
      }
      return new Response('Not found', { status: 404 });
    }) as typeof fetch;

    const firstRes = await tailRunsPost(
      new Request(`http://localhost:3000/api/tenants/${TENANT_ID}/runs/tail`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ query: '', treeName: 'Login' }),
      }),
      { params: Promise.resolve({ id: TENANT_ID }) },
    );
    expect(firstRes.status).toBe(200);
    const firstBody = (await firstRes.json()) as {
      runs: Array<{ trackingId: string }>;
      pagedResultsCookie: string | null;
      mode: string;
    };
    expect(firstBody.mode).toBe('tail');
    expect(firstBody.pagedResultsCookie).toBe('cursor-1');
    expect(firstBody.runs.map((r) => r.trackingId)).toEqual(['trk-tail-route-1']);
    expect(tailUrls[0].searchParams.get('source')).toBe('am-authentication');
    expect(fakeDbBundle.state.auditLogs).toHaveLength(1);

    const secondRes = await tailRunsPost(
      new Request(`http://localhost:3000/api/tenants/${TENANT_ID}/runs/tail`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ cookie: 'cursor-1', query: '' }),
      }),
      { params: Promise.resolve({ id: TENANT_ID }) },
    );
    expect(secondRes.status).toBe(200);
    const secondBody = (await secondRes.json()) as {
      runs: Array<{ trackingId: string }>;
      pagedResultsCookie: string | null;
    };
    expect(secondBody.pagedResultsCookie).toBe('cursor-2');
    expect(secondBody.runs).toEqual([]);
    expect(tailUrls[1].searchParams.get('_pagedResultsCookie')).toBe('cursor-1');
    // Steady-state cursor poll does not insert additional audit rows
    expect(fakeDbBundle.state.auditLogs).toHaveLength(1);
  });
});
