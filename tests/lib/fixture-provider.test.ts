import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createFakeTenantsDb } from '../helpers/fake-tenants-db';
import { users } from '@/db/schema';
import { SESSION_COOKIE_NAME, createSession } from '@/lib/auth/session';
import { AIC_FAILURE_NODE_ID, AIC_SUCCESS_NODE_ID } from '@/lib/logs/correlator';
import { HttpRequestError } from '@/lib/auth/rbac';

const mockCookieStore = {
  get: vi.fn<(name: string) => { value: string } | undefined>(),
};

let fakeDbBundle = createFakeTenantsDb();

vi.mock('next/headers', () => ({
  cookies: async () => mockCookieStore,
}));

vi.mock('@/db', () => ({
  getDb: () => fakeDbBundle.db,
}));

import {
  DEMO_SAFE_TENANT,
  DEMO_TENANT_ID,
  FixtureLogProvider,
  getDemoJourney,
  getDemoUserSnapshot,
} from '@/lib/fixtures/fixture-provider';
import { GET as tenantsGet, POST as tenantsPost } from '@/app/api/tenants/route';
import {
  DELETE as tenantDelete,
  GET as tenantGet,
  PATCH as tenantPatch,
} from '@/app/api/tenants/[id]/route';
import { POST as tenantTestPost } from '@/app/api/tenants/[id]/test/route';
import { GET as journeyGet } from '@/app/api/tenants/[id]/journeys/[treeName]/route';
import { POST as journeySyncPost } from '@/app/api/tenants/[id]/journeys/[treeName]/sync/route';
import { GET as userSnapshotGet } from '@/app/api/tenants/[id]/users/[userId]/snapshot/route';
import { POST as searchRunsPost } from '@/app/api/tenants/[id]/runs/search/route';
import { GET as runTraceGet } from '@/app/api/tenants/[id]/runs/[trackingId]/route';

async function loginAs(role: 'iam_engineer' | 'tier2_support', email: string) {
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

describe('Synthetic Demo Fixture Mode (FixtureLogProvider & demo-sandbox routes)', () => {
  const originalAuditHashTargets = process.env.AUDIT_HASH_TARGETS;
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    delete process.env.AUDIT_HASH_TARGETS;
    fakeDbBundle = createFakeTenantsDb();
    mockCookieStore.get.mockReset();
    mockCookieStore.get.mockReturnValue(undefined);
  });

  afterEach(() => {
    vi.useRealTimers();
    globalThis.fetch = originalFetch;
    if (originalAuditHashTargets === undefined) {
      delete process.env.AUDIT_HASH_TARGETS;
    } else {
      process.env.AUDIT_HASH_TARGETS = originalAuditHashTargets;
    }
    vi.restoreAllMocks();
  });

  it('FixtureLogProvider.searchRuns({ query: "alice" }) returns 3 realistic runs on ComplexLoginJourney (script failure, push abandoned, passkey success)', async () => {
    const provider = new FixtureLogProvider();

    const runs = await provider.searchRuns({ query: 'alice' });
    expect(runs).toHaveLength(3);
    expect(runs.every((run) => run.treeName === 'ComplexLoginJourney')).toBe(true);
    expect(runs.every((run) => run.principal === 'alice')).toBe(true);

    const byTrackingId = new Map(runs.map((run) => [run.trackingId, run]));
    const scriptFail = byTrackingId.get('trk-demo-script-fail-001');
    const pushAbandoned = byTrackingId.get('trk-demo-push-abandoned-002');
    const passkeySuccess = byTrackingId.get('trk-demo-passkey-success-003');

    expect(scriptFail).toBeDefined();
    expect(scriptFail!.status).toBe('failure');
    expect(scriptFail!.lastNodeDisplayName).toBe('CheckDeviceRiskAndRoute');

    expect(pushAbandoned).toBeDefined();
    expect(pushAbandoned!.status).toBe('abandoned');

    expect(passkeySuccess).toBeDefined();
    expect(passkeySuccess!.status).toBe('success');
    expect(passkeySuccess!.lastNodeId).toBe(AIC_SUCCESS_NODE_ID);

    // Also resolves by email, user ID, trackingId, and transactionId
    const byEmail = await provider.searchRuns({ query: 'Alice@Example.com', queryType: 'user' });
    expect(byEmail).toHaveLength(3);

    const byUserId = await provider.searchRuns({ query: 'usr-alice-001', queryType: 'user' });
    expect(byUserId).toHaveLength(3);

    const byTracking = await provider.searchRuns({
      query: 'trk-demo-push-abandoned-002',
      queryType: 'trackingId',
    });
    expect(byTracking).toHaveLength(1);
    expect(byTracking[0].trackingId).toBe('trk-demo-push-abandoned-002');

    const firstTx = scriptFail!.transactionIds[0];
    const byTx = await provider.searchRuns({ query: firstTx, queryType: 'transactionId' });
    expect(byTx.map((r) => r.trackingId)).toContain('trk-demo-script-fail-001');

    expect(await provider.searchRuns({ query: 'alice', limit: 2 })).toHaveLength(2);
    expect(await provider.searchRuns({ query: 'alice', treeName: 'OtherTree' })).toEqual([]);
    expect(
      await provider.searchRuns({
        query: 'alice',
        beginTime: '2025-01-01T00:00:00.000Z',
        endTime: '2025-01-02T00:00:00.000Z',
      }),
    ).toEqual([]);

    expect(await provider.searchRuns({ query: 'nobody@example.com' })).toEqual([]);
    const allRuns = await provider.searchRuns({ query: '   ' });
    expect(allRuns).toHaveLength(3);
  });

  it('FixtureLogProvider.getRunTrace enforces tier2_support redaction vs iam_engineer full logs and aligns 1-to-1 with tree nodeIds', async () => {
    const provider = new FixtureLogProvider();
    const journey = getDemoJourney('ComplexLoginJourney', 'iam_engineer');
    expect(journey).not.toBeNull();

    const rootNodes = (journey!.treeJson.nodes ?? {}) as Record<
      string,
      { nodeType: string; displayName: string; connections?: Record<string, string> }
    >;
    const innerNodes = (journey!.nestedTrees.MFA_Chooser_SubTree.treeJson.nodes ?? {}) as Record<
      string,
      { nodeType: string; displayName: string; connections?: Record<string, string> }
    >;

    const tier2Trace = await provider.getRunTrace({
      trackingId: 'trk-demo-script-fail-001',
      role: 'tier2_support',
    });
    expect(tier2Trace.redactedForRole).toBe('tier2_support');
    expect(tier2Trace.run.status).toBe('failure');

    for (const step of tier2Trace.steps) {
      for (const log of step.debugLogs) {
        expect('rawPayload' in log).toBe(false);
        expect(log.rawPayload).toBeUndefined();
      }
    }
    const serializedTier2 = JSON.stringify(tier2Trace);
    expect(serializedTier2).not.toContain('StandardScriptEngine.java');
    expect(serializedTier2).not.toContain('com.sun.identity');

    const engTrace = await provider.getRunTrace({
      trackingId: 'trk-demo-script-fail-001',
      role: 'iam_engineer',
    });
    expect(engTrace.redactedForRole).toBe('iam_engineer');
    expect(engTrace.queriedDebugSources).toEqual(['am-everything']);
    const failingStep = engTrace.steps.find((s) => s.nodeId === 'node-script-device-risk');
    expect(failingStep).toBeDefined();
    expect(failingStep!.isFailure).toBe(true);
    expect(failingStep!.debugLogs.length).toBeGreaterThan(0);
    expect(failingStep!.debugLogs.some((l) => l.rawPayload !== undefined)).toBe(true);
    expect(failingStep!.debugLogs.every((l) => l.logSource === 'am-everything')).toBe(true);
    expect(JSON.stringify(failingStep!.debugLogs)).toContain('StandardScriptEngine.java');

    const withIdmDemoTrace = await provider.getRunTrace({
      trackingId: 'trk-demo-script-fail-001',
      role: 'iam_engineer',
      debugSources: ['am-everything', 'idm-everything'],
    });
    const withIdmStep = withIdmDemoTrace.steps.find((s) => s.nodeId === 'node-script-device-risk');
    expect(withIdmDemoTrace.queriedDebugSources).toEqual(['am-everything', 'idm-everything']);
    expect(withIdmStep!.debugLogs.map((l) => l.logSource)).toEqual(
      expect.arrayContaining(['am-everything', 'idm-everything']),
    );

    // Verify all 3 runs' nodeIds, nodeTypes, and outcomes align with ComplexLoginJourney or MFA_Chooser_SubTree
    for (const trackingId of [
      'trk-demo-script-fail-001',
      'trk-demo-push-abandoned-002',
      'trk-demo-passkey-success-003',
    ]) {
      const trace = await provider.getRunTrace({ trackingId, role: 'iam_engineer' });
      for (const step of trace.steps) {
        if (step.nodeId === AIC_SUCCESS_NODE_ID || step.nodeId === AIC_FAILURE_NODE_ID) {
          continue;
        }
        const matchedNode = rootNodes[step.nodeId] ?? innerNodes[step.nodeId];
        expect(matchedNode).toBeDefined();
        expect(step.nodeType).toBe(matchedNode.nodeType);
        expect(step.displayName).toBe(matchedNode.displayName);
        if (step.nodeOutcome !== null && matchedNode.connections) {
          expect(Object.keys(matchedNode.connections)).toContain(step.nodeOutcome);
        }
      }
    }

    await expect(
      provider.getRunTrace({ trackingId: 'trk-does-not-exist', role: 'iam_engineer' }),
    ).rejects.toBeInstanceOf(HttpRequestError);
  });

  it('getDemoJourney exposes ComplexLoginJourney + MFA_Chooser_SubTree with authentic coordinates and strips scriptsJson for tier2_support', () => {
    const engBundle = getDemoJourney('ComplexLoginJourney', 'iam_engineer');
    expect(engBundle).not.toBeNull();
    expect(engBundle!.treeName).toBe('ComplexLoginJourney');

    const rootTree = engBundle!.treeJson as {
      _id: string;
      _rev: string;
      entryNodeId: string;
      nodes: Record<string, { nodeType: string; displayName: string; x: number; y: number }>;
      staticNodes: Record<string, { x: number; y: number }>;
    };

    expect(rootTree._id).toBe('ComplexLoginJourney');
    expect(rootTree.entryNodeId).toBeDefined();
    expect(rootTree.staticNodes.startNode).toBeDefined();
    expect(rootTree.staticNodes[AIC_SUCCESS_NODE_ID]).toBeDefined();
    expect(rootTree.staticNodes[AIC_FAILURE_NODE_ID]).toBeDefined();

    const rootNodeTypes = Object.values(rootTree.nodes).map((n) => n.nodeType);
    expect(rootNodeTypes).toContain('PageNode');
    expect(rootNodeTypes).toContain('DataStoreDecisionNode');
    expect(rootNodeTypes).toContain('ScriptedDecisionNode');
    expect(rootNodeTypes).toContain('InnerTreeEvaluatorNode');

    // Non-overlapping coordinates on root tree
    const rootCoords = [
      ...Object.values(rootTree.nodes).map((n) => ({ x: n.x, y: n.y })),
      ...Object.values(rootTree.staticNodes).map((n) => ({ x: n.x, y: n.y })),
    ];
    for (let i = 0; i < rootCoords.length; i++) {
      expect(typeof rootCoords[i].x).toBe('number');
      expect(typeof rootCoords[i].y).toBe('number');
      for (let j = i + 1; j < rootCoords.length; j++) {
        const dx = Math.abs(rootCoords[i].x - rootCoords[j].x);
        const dy = Math.abs(rootCoords[i].y - rootCoords[j].y);
        expect(dx >= 150 || dy >= 120).toBe(true);
      }
    }

    // Script source present for iam_engineer, with line 18 matching the TypeError trace
    const scriptEntries = Object.values(engBundle!.scriptsJson) as Array<{
      name: string;
      script: string;
    }>;
    const riskScript = scriptEntries.find((s) => s.name === 'CheckDeviceRiskAndRoute');
    expect(riskScript).toBeDefined();
    expect(riskScript!.script.split('\n')[17]).toContain('deviceProfile.trustScore');

    // Nested MFA_Chooser_SubTree contains WebAuthnAuthenticationNode, PushSenderNode, OathTokenVerifierNode
    const innerBundle = engBundle!.nestedTrees.MFA_Chooser_SubTree;
    expect(innerBundle).toBeDefined();
    const innerTree = innerBundle.treeJson as {
      nodes: Record<string, { nodeType: string; x: number; y: number }>;
      staticNodes: Record<string, { x: number; y: number }>;
    };
    const innerTypes = Object.values(innerTree.nodes).map((n) => n.nodeType);
    expect(innerTypes).toContain('WebAuthnAuthenticationNode');
    expect(innerTypes).toContain('PushSenderNode');
    expect(innerTypes).toContain('OathTokenVerifierNode');
    expect(innerTree.staticNodes.startNode).toBeDefined();
    expect(innerTree.staticNodes[AIC_SUCCESS_NODE_ID]).toBeDefined();
    expect(innerTree.staticNodes[AIC_FAILURE_NODE_ID]).toBeDefined();

    // Direct lookup of nested tree also works
    expect(getDemoJourney('MFA_Chooser_SubTree', 'iam_engineer')).not.toBeNull();
    expect(getDemoJourney('MissingTree', 'iam_engineer')).toBeNull();

    // tier2_support strips scriptsJson everywhere
    const tier2Bundle = getDemoJourney('ComplexLoginJourney', 'tier2_support');
    expect(tier2Bundle).not.toBeNull();
    expect(tier2Bundle!.scriptsJson).toEqual({});
    expect(tier2Bundle!.nestedTrees.MFA_Chooser_SubTree.scriptsJson).toEqual({});
    expect(JSON.stringify(tier2Bundle)).not.toContain('trustScore');
  });

  it('getDemoUserSnapshot returns realistic sanitized 2FA devices for alice', () => {
    const snap = getDemoUserSnapshot('alice');
    expect(snap).not.toBeNull();
    expect(snap!.id).toBe('usr-alice-001');
    expect(snap!.userName).toBe('alice');
    expect(snap!.mail).toBe('alice@example.com');
    expect(snap!.devices.map((d) => d.factor)).toEqual(
      expect.arrayContaining(['webauthn', 'oath', 'push']),
    );
    expect(getDemoUserSnapshot('alice@example.com')?.id).toBe('usr-alice-001');
    expect(getDemoUserSnapshot('usr-alice-001')?.id).toBe('usr-alice-001');
    expect(getDemoUserSnapshot('unknown-user')).toBeNull();
  });

  it('wires DEMO_TENANT_ID cleanly into API routes (zero fetch calls, RBAC redaction, audit logs, and 403 on edit/delete/test/sync/create)', async () => {
    const fetchSpy = vi.fn().mockRejectedValue(new Error('Should never fetch in demo mode'));
    globalThis.fetch = fetchSpy as typeof fetch;

    await loginAs('tier2_support', 'tier2@example.com');

    // GET /api/tenants includes Demo Sandbox (Synthetic)
    const listRes = await tenantsGet();
    expect(listRes.status).toBe(200);
    const listBody = await listRes.json();
    const demoEntry = listBody.tenants.find((t: { id: string }) => t.id === DEMO_TENANT_ID);
    expect(demoEntry).toMatchObject({
      id: DEMO_TENANT_ID,
      name: DEMO_SAFE_TENANT.name,
      isDemo: true,
    });

    // GET /api/tenants/demo-sandbox returns 200
    const singleRes = await tenantGet(
      new Request(`http://localhost:3000/api/tenants/${DEMO_TENANT_ID}`),
      { params: Promise.resolve({ id: DEMO_TENANT_ID }) },
    );
    expect(singleRes.status).toBe(200);

    // GET /journeys/ComplexLoginJourney as tier2_support -> source: 'fixture', scriptsJson stripped
    const jTier2Res = await journeyGet(
      new Request(
        `http://localhost:3000/api/tenants/${DEMO_TENANT_ID}/journeys/ComplexLoginJourney`,
      ),
      { params: Promise.resolve({ id: DEMO_TENANT_ID, treeName: 'ComplexLoginJourney' }) },
    );
    expect(jTier2Res.status).toBe(200);
    const jTier2Body = await jTier2Res.json();
    expect(jTier2Body.source).toBe('fixture');
    expect(jTier2Body.journey.scriptsJson).toEqual({});

    // POST /runs/search with 1h preset -> all 3 runs + hashed audit log
    const searchRes = await searchRunsPost(
      new Request(`http://localhost:3000/api/tenants/${DEMO_TENANT_ID}/runs/search`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ query: 'alice', preset: '1h' }),
      }),
      { params: Promise.resolve({ id: DEMO_TENANT_ID }) },
    );
    expect(searchRes.status).toBe(200);
    const searchBody = await searchRes.json();
    expect(searchBody.runs).toHaveLength(3);
    expect(
      fakeDbBundle.state.auditLogs.some(
        (a) => a.action === 'runs.search' && a.target_hash === 'alice',
      ),
    ).toBe(true);

    // GET /runs/trk-demo-script-fail-001 as tier2_support -> redacted + audit log
    const traceTier2Res = await runTraceGet(
      new Request(
        `http://localhost:3000/api/tenants/${DEMO_TENANT_ID}/runs/trk-demo-script-fail-001`,
      ),
      {
        params: Promise.resolve({
          id: DEMO_TENANT_ID,
          trackingId: 'trk-demo-script-fail-001',
        }),
      },
    );
    expect(traceTier2Res.status).toBe(200);
    const traceTier2Body = await traceTier2Res.json();
    expect(traceTier2Body.trace.redactedForRole).toBe('tier2_support');
    expect(JSON.stringify(traceTier2Body)).not.toContain('StandardScriptEngine.java');
    expect(
      fakeDbBundle.state.auditLogs.some(
        (a) =>
          a.action === 'runs.trace' &&
          a.tracking_id === 'trk-demo-script-fail-001' &&
          a.tree_name === 'ComplexLoginJourney',
      ),
    ).toBe(true);

    // 404 & 400 validation checks on demo routes
    const missingTreeRes = await journeyGet(
      new Request(`http://localhost:3000/api/tenants/${DEMO_TENANT_ID}/journeys/MissingTree`),
      { params: Promise.resolve({ id: DEMO_TENANT_ID, treeName: 'MissingTree' }) },
    );
    expect(missingTreeRes.status).toBe(404);

    const traversalTreeRes = await journeyGet(
      new Request(`http://localhost:3000/api/tenants/${DEMO_TENANT_ID}/journeys/%2e%2e`),
      { params: Promise.resolve({ id: DEMO_TENANT_ID, treeName: '%2e%2e' }) },
    );
    expect(traversalTreeRes.status).toBe(400);

    const missingUserRes = await userSnapshotGet(
      new Request(`http://localhost:3000/api/tenants/${DEMO_TENANT_ID}/users/unknown/snapshot`),
      { params: Promise.resolve({ id: DEMO_TENANT_ID, userId: 'unknown' }) },
    );
    expect(missingUserRes.status).toBe(404);

    const missingTraceRes = await runTraceGet(
      new Request(`http://localhost:3000/api/tenants/${DEMO_TENANT_ID}/runs/trk-missing`),
      { params: Promise.resolve({ id: DEMO_TENANT_ID, trackingId: 'trk-missing' }) },
    );
    expect(missingTraceRes.status).toBe(404);

    const traversalTraceRes = await runTraceGet(
      new Request(`http://localhost:3000/api/tenants/${DEMO_TENANT_ID}/runs/%2e%2e`),
      { params: Promise.resolve({ id: DEMO_TENANT_ID, trackingId: '%2e%2e' }) },
    );
    expect(traversalTraceRes.status).toBe(400);

    // GET /users/alice/snapshot -> 200 + hashed audit log
    const snapRes = await userSnapshotGet(
      new Request(`http://localhost:3000/api/tenants/${DEMO_TENANT_ID}/users/alice/snapshot`),
      { params: Promise.resolve({ id: DEMO_TENANT_ID, userId: 'alice' }) },
    );
    expect(snapRes.status).toBe(200);
    const snapBody = await snapRes.json();
    expect(snapBody.snapshot.id).toBe('usr-alice-001');
    expect(
      fakeDbBundle.state.auditLogs.some(
        (a) => a.action === 'user.snapshot' && a.target_hash === 'alice',
      ),
    ).toBe(true);

    // Switch to iam_engineer -> verify full script/trace access + 403 on write/sync/test/create
    await loginAs('iam_engineer', 'eng@example.com');

    const jEngRes = await journeyGet(
      new Request(
        `http://localhost:3000/api/tenants/${DEMO_TENANT_ID}/journeys/ComplexLoginJourney`,
      ),
      { params: Promise.resolve({ id: DEMO_TENANT_ID, treeName: 'ComplexLoginJourney' }) },
    );
    expect(jEngRes.status).toBe(200);
    const jEngBody = await jEngRes.json();
    expect(Object.keys(jEngBody.journey.scriptsJson).length).toBeGreaterThan(0);

    const traceEngRes = await runTraceGet(
      new Request(
        `http://localhost:3000/api/tenants/${DEMO_TENANT_ID}/runs/trk-demo-script-fail-001`,
      ),
      {
        params: Promise.resolve({
          id: DEMO_TENANT_ID,
          trackingId: 'trk-demo-script-fail-001',
        }),
      },
    );
    expect(traceEngRes.status).toBe(200);
    const traceEngBody = await traceEngRes.json();
    expect(traceEngBody.trace.redactedForRole).toBe('iam_engineer');
    expect(JSON.stringify(traceEngBody)).toContain('StandardScriptEngine.java');

    // All write/sync/test/reserved-create attempts on demo-sandbox return 403 DEMO_TENANT_READ_ONLY
    const syncRes = await journeySyncPost(
      new Request(
        `http://localhost:3000/api/tenants/${DEMO_TENANT_ID}/journeys/ComplexLoginJourney/sync`,
        { method: 'POST' },
      ),
      { params: Promise.resolve({ id: DEMO_TENANT_ID, treeName: 'ComplexLoginJourney' }) },
    );
    expect(syncRes.status).toBe(403);
    expect(await syncRes.json()).toMatchObject({ code: 'DEMO_TENANT_READ_ONLY' });

    const patchRes = await tenantPatch(
      new Request(`http://localhost:3000/api/tenants/${DEMO_TENANT_ID}`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ isActive: false }),
      }),
      { params: Promise.resolve({ id: DEMO_TENANT_ID }) },
    );
    expect(patchRes.status).toBe(403);
    expect(await patchRes.json()).toMatchObject({ code: 'DEMO_TENANT_READ_ONLY' });

    const delRes = await tenantDelete(
      new Request(`http://localhost:3000/api/tenants/${DEMO_TENANT_ID}`, {
        method: 'DELETE',
      }),
      { params: Promise.resolve({ id: DEMO_TENANT_ID }) },
    );
    expect(delRes.status).toBe(403);
    expect(await delRes.json()).toMatchObject({ code: 'DEMO_TENANT_READ_ONLY' });

    const testRes = await tenantTestPost(
      new Request(`http://localhost:3000/api/tenants/${DEMO_TENANT_ID}/test`, {
        method: 'POST',
      }),
      { params: Promise.resolve({ id: DEMO_TENANT_ID }) },
    );
    expect(testRes.status).toBe(403);
    expect(await testRes.json()).toMatchObject({ code: 'DEMO_TENANT_READ_ONLY' });

    const createReservedRes = await tenantsPost(
      new Request('http://localhost:3000/api/tenants', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          id: DEMO_TENANT_ID,
          name: 'Demo Sandbox (Synthetic)',
          fqdn: 'openam-chico.forgeblocks.com',
          serviceAccountId: 'sa-1',
          serviceAccountJwk: '{"kty":"RSA"}',
          logApiKey: 'key',
          logApiSecret: 'secret',
        }),
      }),
    );
    expect(createReservedRes.status).toBe(403);
    expect(await createReservedRes.json()).toMatchObject({ code: 'DEMO_TENANT_READ_ONLY' });

    const createReservedByNameRes = await tenantsPost(
      new Request('http://localhost:3000/api/tenants', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          name: 'demo-sandbox',
          fqdn: 'openam-chico.forgeblocks.com',
          serviceAccountId: 'sa-1',
          serviceAccountJwk: '{"kty":"RSA"}',
          logApiKey: 'key',
          logApiSecret: 'secret',
        }),
      }),
    );
    expect(createReservedByNameRes.status).toBe(403);
    expect(await createReservedByNameRes.json()).toMatchObject({ code: 'DEMO_TENANT_READ_ONLY' });

    // Confirm actor email addresses are never written into audit_logs
    const serializedAudit = JSON.stringify(fakeDbBundle.state.auditLogs).toLowerCase();
    expect(serializedAudit).not.toContain('tier2@example.com');
    expect(serializedAudit).not.toContain('eng@example.com');

    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('refreshes demo anchor within <= 5 minutes so preset: "1h" still returns all 3 runs after 20 minutes elapse', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-08T12:00:00.000Z'));

    await loginAs('tier2_support', 'tier2@example.com');

    // Initial 1h search primes cachedAnchorMs at 12:00:00Z
    const initialSearchRes = await searchRunsPost(
      new Request(`http://localhost:3000/api/tenants/${DEMO_TENANT_ID}/runs/search`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ query: 'alice', preset: '1h' }),
      }),
      { params: Promise.resolve({ id: DEMO_TENANT_ID }) },
    );
    expect(initialSearchRes.status).toBe(200);
    expect((await initialSearchRes.json()).runs).toHaveLength(3);

    // Advance wall clock by 20 minutes: without <= 5m refresh, Run 3 (-47m) would now be -67m and dropped from 1h preset
    vi.advanceTimersByTime(20 * 60 * 1000);

    const laterSearchRes = await searchRunsPost(
      new Request(`http://localhost:3000/api/tenants/${DEMO_TENANT_ID}/runs/search`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ query: 'alice', preset: '1h' }),
      }),
      { params: Promise.resolve({ id: DEMO_TENANT_ID }) },
    );
    expect(laterSearchRes.status).toBe(200);
    const laterBody = await laterSearchRes.json();
    expect(laterBody.runs).toHaveLength(3);
    expect(laterBody.runs.map((r: { trackingId: string }) => r.trackingId)).toContain(
      'trk-demo-passkey-success-003',
    );

    const traceRes = await runTraceGet(
      new Request(
        `http://localhost:3000/api/tenants/${DEMO_TENANT_ID}/runs/trk-demo-passkey-success-003`,
      ),
      {
        params: Promise.resolve({
          id: DEMO_TENANT_ID,
          trackingId: 'trk-demo-passkey-success-003',
        }),
      },
    );
    expect(traceRes.status).toBe(200);
    const traceBody = await traceRes.json();
    expect(traceBody.trace.run.status).toBe('success');
  });
});
