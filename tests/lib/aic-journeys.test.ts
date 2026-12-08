import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { exportJWK, generateKeyPair } from 'jose';
import { createFakeAicDb } from '../helpers/fake-aic-db';
import type { TenantWithSecrets } from '@/lib/tenants/repository';

const mockDnsLookup = vi.fn<
  (hostname: string, options?: unknown) => Promise<Array<{ address: string; family: number }>>
>();

let fakeDbBundle = createFakeAicDb();

vi.mock('@/db', () => ({
  getDb: () => fakeDbBundle.db,
}));

vi.mock('node:dns/promises', () => ({
  default: {
    lookup: (...args: [string, unknown?]) => mockDnsLookup(...args),
  },
  lookup: (...args: [string, unknown?]) => mockDnsLookup(...args),
}));

import { clearAccessTokenCache } from '@/lib/aic/auth';
import { fetchAndCacheJourney, getCachedJourneyForRole } from '@/lib/aic/journeys';
import { HttpRequestError } from '@/lib/auth/rbac';

const TENANT_ID = '11111111-1111-4111-8111-111111111111';

async function seedTenantInDb(
  overrides?: Partial<TenantWithSecrets>,
): Promise<TenantWithSecrets> {
  const { privateKey } = await generateKeyPair('RS256', { extractable: true });
  const jwk = await exportJWK(privateKey);
  fakeDbBundle.state.tenants.push({
    id: TENANT_ID,
    name: 'Chico Dev Tenant',
    fqdn: 'openam-chico.forgeblocks.com',
    realm: 'alpha',
    service_account_id: 'sa-uuid-1234',
    service_account_jwk_enc: 'v1:enc',
    log_api_key: 'log-key',
    log_api_secret_enc: 'v1:enc',
    managed_user_object: 'alpha_user',
    username_attribute: 'userName',
    email_attribute: 'mail',
    is_active: true,
    schedule_json: null,
    created_by: null,
    created_at: new Date(),
    updated_at: new Date(),
  });

  return {
    id: TENANT_ID,
    name: 'Chico Dev Tenant',
    fqdn: 'openam-chico.forgeblocks.com',
    realm: 'alpha',
    serviceAccountId: 'sa-uuid-1234',
    serviceAccountJwk: JSON.stringify(jwk),
    logApiKey: 'log-key',
    logApiSecret: 'log-secret',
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

describe('AIC journey/script loader & RBAC cache (Review Focus #4)', () => {
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    clearAccessTokenCache();
    fakeDbBundle = createFakeAicDb();
    mockDnsLookup.mockReset();
    mockDnsLookup.mockResolvedValue([{ address: '34.120.10.5', family: 4 }]);
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    vi.restoreAllMocks();
  });

  it('decodes Base64 scripts, resolves PageNode children, breaks InnerTree cycles, and enforces tier2_support script redaction', async () => {
    const tenant = await seedTenantInDb();
    const secretScriptSource = 'var risk = "SECRET_RISK_CHECK"; outcome = "true";';
    const innerScriptSource = 'var inner = "INNER_SECRET"; outcome = "ok";';

    const fetchCounts: Record<string, number> = {};

    globalThis.fetch = vi.fn().mockImplementation(async (url: string) => {
      const path = new URL(url).pathname;
      fetchCounts[path] = (fetchCounts[path] ?? 0) + 1;

      if (path === '/am/oauth2/access_token') {
        return new Response(JSON.stringify({ access_token: 'sa-tok', expires_in: 600 }), {
          status: 200,
        });
      }

      if (path.endsWith('/trees/TreeA')) {
        return new Response(
          JSON.stringify({
            _id: 'TreeA',
            _rev: 'rev-a-1',
            entryNodeId: 'page-1',
            nodes: {
              'page-1': {
                displayName: 'Login Page',
                nodeType: 'PageNode',
                x: 100,
                y: 100,
                connections: { outcome: 'script-1' },
              },
              'script-1': {
                displayName: 'Risk Script',
                nodeType: 'ScriptedDecisionNode',
                x: 300,
                y: 100,
                connections: { true: 'inner-1' },
              },
              'inner-1': {
                displayName: 'Run TreeB',
                nodeType: 'InnerTreeEvaluatorNode',
                x: 500,
                y: 100,
                connections: { true: '70e691a5-1e33-4ac3-a356-e7b6d60d92e0' },
              },
            },
            staticNodes: {
              startNode: { x: 10, y: 100 },
              '70e691a5-1e33-4ac3-a356-e7b6d60d92e0': { x: 700, y: 100 },
            },
          }),
          { status: 200 },
        );
      }

      if (path.endsWith('/trees/TreeB')) {
        return new Response(
          JSON.stringify({
            _id: 'TreeB',
            _rev: 'rev-b-1',
            entryNodeId: 'script-inner',
            nodes: {
              'script-inner': {
                displayName: 'Inner Script',
                nodeType: 'ScriptedDecisionNode',
                x: 200,
                y: 200,
                connections: { ok: 'inner-back-to-a' },
              },
              'inner-back-to-a': {
                displayName: 'Cycle Back to TreeA',
                nodeType: 'InnerTreeEvaluatorNode',
                x: 400,
                y: 200,
                connections: { true: '70e691a5-1e33-4ac3-a356-e7b6d60d92e0' },
              },
            },
            staticNodes: {},
          }),
          { status: 200 },
        );
      }

      if (path.endsWith('/nodes/PageNode/page-1')) {
        return new Response(
          JSON.stringify({
            _id: 'page-1',
            nodes: [
              { _id: 'child-user', nodeType: 'ValidatedUsernameNode', displayName: 'Username' },
              { _id: 'child-script', nodeType: 'ScriptedDecisionNode', displayName: 'Page Script' },
            ],
          }),
          { status: 200 },
        );
      }

      if (path.endsWith('/nodes/ValidatedUsernameNode/child-user')) {
        return new Response(JSON.stringify({ _id: 'child-user', usernameAttribute: 'userName' }), {
          status: 200,
        });
      }

      if (path.endsWith('/nodes/ScriptedDecisionNode/child-script')) {
        return new Response(
          JSON.stringify({ _id: 'child-script', script: 'script-uuid-1' }),
          { status: 200 },
        );
      }

      if (path.endsWith('/nodes/ScriptedDecisionNode/script-1')) {
        return new Response(
          JSON.stringify({ _id: 'script-1', script: 'script-uuid-1', outcomes: ['true'] }),
          { status: 200 },
        );
      }

      if (path.endsWith('/nodes/InnerTreeEvaluatorNode/inner-1')) {
        return new Response(JSON.stringify({ _id: 'inner-1', tree: 'TreeB' }), { status: 200 });
      }

      if (path.endsWith('/nodes/ScriptedDecisionNode/script-inner')) {
        return new Response(
          JSON.stringify({ _id: 'script-inner', script: 'script-uuid-2', outcomes: ['ok'] }),
          { status: 200 },
        );
      }

      if (path.endsWith('/nodes/InnerTreeEvaluatorNode/inner-back-to-a')) {
        return new Response(JSON.stringify({ _id: 'inner-back-to-a', tree: 'TreeA' }), {
          status: 200,
        });
      }

      if (path.endsWith('/scripts/script-uuid-1')) {
        return new Response(
          JSON.stringify({
            _id: 'script-uuid-1',
            name: 'CheckDeviceRisk',
            language: 'JAVASCRIPT',
            script: Buffer.from(secretScriptSource, 'utf8').toString('base64'),
          }),
          { status: 200 },
        );
      }

      if (path.endsWith('/scripts/script-uuid-2')) {
        return new Response(
          JSON.stringify({
            _id: 'script-uuid-2',
            name: 'InnerRiskScript',
            language: 'GROOVY',
            script: Buffer.from(innerScriptSource, 'utf8').toString('base64'),
          }),
          { status: 200 },
        );
      }

      return new Response('Not Found', { status: 404 });
    }) as typeof fetch;

    const bundle = await fetchAndCacheJourney(tenant, 'TreeA');

    // Cycle guard prevented infinite recursion: TreeA and TreeB each fetched once
    expect(fetchCounts['/am/json/realms/root/realms/alpha/realm-config/authentication/authenticationtrees/trees/TreeA']).toBe(1);
    expect(fetchCounts['/am/json/realms/root/realms/alpha/realm-config/authentication/authenticationtrees/trees/TreeB']).toBe(1);

    // PageNode child configs & Base64 decoded scripts present
    expect(bundle.nodesJson['child-user']).toBeDefined();
    expect(bundle.nodesJson['child-script']).toBeDefined();
    expect((bundle.scriptsJson['script-uuid-1'] as { script: string }).script).toBe(
      secretScriptSource,
    );
    expect(bundle.nestedTrees.TreeB).toBeDefined();
    expect(
      (bundle.nestedTrees.TreeB.scriptsJson['script-uuid-2'] as { script: string }).script,
    ).toBe(innerScriptSource);
    expect(bundle.nestedTrees.TreeB.nestedTrees).toEqual({});

    // Verify Postgres cache stored both trees
    expect(fakeDbBundle.state.journeyCache).toHaveLength(2);

    // iam_engineer receives full scriptsJson across root and nestedTrees
    const engineerView = await getCachedJourneyForRole(tenant, 'TreeA', 'iam_engineer');
    expect(engineerView).not.toBeNull();
    expect((engineerView!.scriptsJson['script-uuid-1'] as { script: string }).script).toBe(
      secretScriptSource,
    );
    expect(
      (engineerView!.nestedTrees.TreeB.scriptsJson['script-uuid-2'] as { script: string }).script,
    ).toBe(innerScriptSource);

    // tier2_support MUST receive scriptsJson: {} everywhere while keeping treeJson & nodesJson
    const tier2View = await getCachedJourneyForRole(tenant, 'TreeA', 'tier2_support');
    expect(tier2View).not.toBeNull();
    expect(tier2View!.scriptsJson).toEqual({});
    expect(tier2View!.nestedTrees.TreeB.scriptsJson).toEqual({});
    expect(tier2View!.treeJson).toEqual(bundle.treeJson);
    expect(tier2View!.nodesJson).toEqual(bundle.nodesJson);
    expect(JSON.stringify(tier2View)).not.toContain('SECRET_RISK_CHECK');
    expect(JSON.stringify(tier2View)).not.toContain('INNER_SECRET');
  });

  it('caps inner tree recursion at max depth 5 and skips re-fetching unchanged _rev unless force is true', async () => {
    const tenant = await seedTenantInDb();
    let revValue = 'rev-1';
    let nodeFetchCount = 0;

    globalThis.fetch = vi.fn().mockImplementation(async (url: string) => {
      const path = new URL(url).pathname;
      if (path === '/am/oauth2/access_token') {
        return new Response(JSON.stringify({ access_token: 'sa-tok', expires_in: 600 }), {
          status: 200,
        });
      }
      const treeMatch = /\/trees\/(Chain\d+)$/.exec(path);
      if (treeMatch) {
        const idx = Number(treeMatch[1].replace('Chain', ''));
        const nextTree = `Chain${idx + 1}`;
        return new Response(
          JSON.stringify({
            _id: treeMatch[1],
            _rev: revValue,
            nodes:
              idx < 8
                ? {
                    [`node-${idx}`]: {
                      displayName: `To ${nextTree}`,
                      nodeType: 'InnerTreeEvaluatorNode',
                      x: 100,
                      y: 100,
                      connections: {},
                    },
                  }
                : {},
            staticNodes: {},
          }),
          { status: 200 },
        );
      }
      const nodeMatch = /\/nodes\/InnerTreeEvaluatorNode\/node-(\d+)$/.exec(path);
      if (nodeMatch) {
        nodeFetchCount++;
        const idx = Number(nodeMatch[1]);
        return new Response(
          JSON.stringify({ _id: `node-${idx}`, tree: `Chain${idx + 1}` }),
          { status: 200 },
        );
      }
      return new Response('Not found', { status: 404 });
    }) as typeof fetch;

    const deepBundle = await fetchAndCacheJourney(tenant, 'Chain0');
    // Depths 0 -> 1 -> 2 -> 3 -> 4 -> 5 exist; depth 5 stops recursing into Chain6
    expect(deepBundle.nestedTrees.Chain1?.nestedTrees.Chain2?.nestedTrees.Chain3?.nestedTrees.Chain4?.nestedTrees.Chain5?.nestedTrees).toEqual({});

    const fetchesAfterFirst = nodeFetchCount;

    // Second call with same _rev and force: false should NOT re-fetch node configs
    await fetchAndCacheJourney(tenant, 'Chain0');
    expect(nodeFetchCount).toBe(fetchesAfterFirst);

    // force: true re-fetches node configs
    await fetchAndCacheJourney(tenant, 'Chain0', { force: true });
    expect(nodeFetchCount).toBeGreaterThan(fetchesAfterFirst);

    const beforeRevChange = nodeFetchCount;
    revValue = 'rev-2';
    await fetchAndCacheJourney(tenant, 'Chain0');
    expect(nodeFetchCount).toBeGreaterThan(beforeRevChange);
  });

  it('rejects invalid treeName, realm, nodeId, and scriptId segments with 400 without issuing traversal fetches', async () => {
    const tenant = await seedTenantInDb();
    const fetchSpy = vi.fn().mockImplementation(async (url: string) => {
      const path = new URL(url).pathname;
      if (path === '/am/oauth2/access_token') {
        return new Response(JSON.stringify({ access_token: 'sa-tok', expires_in: 600 }), {
          status: 200,
        });
      }
      if (path.endsWith('/trees/BadScriptTree')) {
        return new Response(
          JSON.stringify({
            _id: 'BadScriptTree',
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
        return new Response(JSON.stringify({ _id: 'n1', script: '..' }), { status: 200 });
      }
      if (path.endsWith('/trees/BadNodeIdTree')) {
        return new Response(
          JSON.stringify({
            _id: 'BadNodeIdTree',
            _rev: 'rev-1',
            nodes: {
              '..': { displayName: 'Traversal', nodeType: 'ScriptedDecisionNode', x: 1, y: 2, connections: {} },
            },
            staticNodes: {},
          }),
          { status: 200 },
        );
      }
      return new Response('Unexpected', { status: 500 });
    });
    globalThis.fetch = fetchSpy as typeof fetch;

    for (const badTree of ['', '.', '..', 'a/b', 'a\\b', 'a?b', 'a#b']) {
      await expect(fetchAndCacheJourney(tenant, badTree)).rejects.toBeInstanceOf(HttpRequestError);
      await expect(getCachedJourneyForRole(tenant, badTree, 'iam_engineer')).rejects.toBeInstanceOf(
        HttpRequestError,
      );
    }

    const badRealmTenant = await seedTenantInDb({ realm: 'alpha/..' });
    await expect(fetchAndCacheJourney(badRealmTenant, 'TreeA')).rejects.toBeInstanceOf(
      HttpRequestError,
    );
    expect(fetchSpy).not.toHaveBeenCalled();

    await expect(fetchAndCacheJourney(tenant, 'BadScriptTree')).rejects.toBeInstanceOf(
      HttpRequestError,
    );
    await expect(fetchAndCacheJourney(tenant, 'BadNodeIdTree')).rejects.toBeInstanceOf(
      HttpRequestError,
    );

    const calledUrls = fetchSpy.mock.calls.map(([u]) => String(u));
    expect(calledUrls.some((u) => u.includes('/scripts/..') || u.endsWith('/scripts'))).toBe(false);
    expect(calledUrls.some((u) => u.includes('/ScriptedDecisionNode/..'))).toBe(false);
  });
});
