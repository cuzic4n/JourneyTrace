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
import { HttpRequestError } from '@/lib/auth/rbac';
import { FixtureLogProvider } from '@/lib/fixtures/fixture-provider';
import {
  AicLogProvider,
  buildNewestFirstDiscoveryChunks,
  MAX_LOG_PAGES,
  TREE_EVENT_QUERY_FILTER,
} from '@/lib/logs/aic-provider';
import { withTenantRealm } from '@/lib/tenants/repository';

async function makeTenant(overrides?: Partial<TenantWithSecrets>): Promise<TenantWithSecrets> {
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

describe('AicLogProvider (two-pass /monitoring/logs correlation & safety caps)', () => {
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

  it('Pass 1 resolves user, escapes CREST filter, chunks >24h windows, sends x-api-key/secret, and caps pagination at 5 pages', async () => {
    const tenant = await makeTenant();
    const logUrls: URL[] = [];
    const seenAuthHeaders: Array<{ key: string | null; secret: string | null; auth: string | null }> = [];
    let pageCalls = 0;

    globalThis.fetch = vi.fn().mockImplementation(async (url: string, init?: RequestInit) => {
      const parsed = new URL(url);
      if (parsed.pathname === '/am/oauth2/access_token') {
        return new Response(JSON.stringify({ access_token: 'sa-tok', expires_in: 600 }), {
          status: 200,
        });
      }
      if (parsed.pathname.includes('/openidm/managed/alpha_user')) {
        return new Response(
          JSON.stringify({
            result: [{ _id: 'idm-id-77', userName: 'alice"admin', mail: 'alice@example.com' }],
          }),
          { status: 200 },
        );
      }
      if (parsed.pathname === '/monitoring/logs') {
        logUrls.push(parsed);
        const headers = new Headers(init?.headers);
        seenAuthHeaders.push({
          key: headers.get('x-api-key'),
          secret: headers.get('x-api-secret'),
          auth: headers.get('authorization'),
        });

        pageCalls++;
        if (pageCalls < MAX_LOG_PAGES) {
          return new Response(
            JSON.stringify({
              result: [
                {
                  timestamp: `2026-12-01T0${pageCalls}:00:00.000Z`,
                  source: 'am-authentication',
                  payload: {
                    eventName: 'AM-NODE-LOGIN-COMPLETED',
                    transactionId: `tx-p${pageCalls}`,
                    trackingIds: ['trk-paginated'],
                    principal: ['alice"admin'],
                    entries: [
                      {
                        info: {
                          treeName: 'Login',
                          nodeId: `n-${pageCalls}`,
                          displayName: `Node ${pageCalls}`,
                          nodeType: 'DataStoreDecisionNode',
                          nodeOutcome: 'true',
                        },
                      },
                    ],
                  },
                },
              ],
              pagedResultsCookie: `cookie-${pageCalls}`,
            }),
            { status: 200 },
          );
        }

        // Still return a pagedResultsCookie on page 5 to verify the 5-page cap stops pagination
        return new Response(
          JSON.stringify({
            result: [
              {
                timestamp: '2026-12-01T09:00:00.000Z',
                source: 'am-authentication',
                payload: {
                  eventName: 'AM-TREE-LOGIN-COMPLETED',
                  transactionId: 'tx-final',
                  trackingIds: ['trk-paginated'],
                  principal: ['alice"admin'],
                  result: 'SUCCESSFUL',
                  entries: [{ info: { treeName: 'Login' } }],
                },
              },
            ],
            pagedResultsCookie: 'cookie-5-ignored',
          }),
          { status: 200 },
        );
      }
      return new Response('Not found', { status: 404 });
    }) as typeof fetch;

    const provider = new AicLogProvider(tenant);
    const runs = await provider.searchRuns({
      query: 'alice"admin',
      queryType: 'user',
      beginTime: '2026-12-01T00:00:00.000Z',
      endTime: '2026-12-01T12:00:00.000Z',
    });

    expect(runs).toHaveLength(1);
    expect(runs[0].trackingId).toBe('trk-paginated');
    expect(runs[0].status).toBe('success');

    // Window hit 5-page cap despite cookie on page 5
    expect(logUrls).toHaveLength(MAX_LOG_PAGES);
    for (const h of seenAuthHeaders) {
      expect(h.key).toBe('log-key-abc');
      expect(h.secret).toBe('log-secret-xyz');
      expect(h.auth).toBeNull();
    }

    const firstFilter = logUrls[0].searchParams.get('_queryFilter');
    expect(firstFilter).toBe(
      '(/payload/principal eq "alice\\"admin" or /payload/principal eq "idm-id-77")',
    );
    expect(logUrls[0].searchParams.get('source')).toBe('am-authentication');
    expect(logUrls[1].searchParams.get('_pagedResultsCookie')).toBe('cookie-1');

    // Enforce >24h window rejection
    await expect(
      provider.searchRuns({
        query: 'alice',
        beginTime: '2026-12-01T00:00:00.000Z',
        endTime: '2026-12-02T12:00:00.000Z',
      }),
    ).rejects.toMatchObject({ code: 'TIME_WINDOW_TOO_LARGE' });
  });

  it('Pass 2 recovers pre-username am-authentication nodes and correlates am-everything logs with role redaction', async () => {
    const tenant = await makeTenant();
    const seenFilters: Array<{ source: string | null; filter: string | null }> = [];

    globalThis.fetch = vi.fn().mockImplementation(async (url: string) => {
      const parsed = new URL(url);
      if (parsed.pathname === '/monitoring/logs') {
        const source = parsed.searchParams.get('source');
        const filter = parsed.searchParams.get('_queryFilter');
        seenFilters.push({ source, filter });

        if (source === 'am-authentication') {
          return new Response(
            JSON.stringify({
              result: [
                {
                  timestamp: '2026-12-07T08:00:00.000Z',
                  source: 'am-authentication',
                  payload: {
                    eventName: 'AM-NODE-LOGIN-COMPLETED',
                    transactionId: 'tx-pre',
                    trackingIds: ['trk-pass2'],
                    entries: [
                      {
                        info: {
                          treeName: 'ComplexLoginJourney',
                          nodeId: 'page-node',
                          displayName: 'Username Page',
                          nodeType: 'PageNode',
                          nodeOutcome: 'outcome',
                        },
                      },
                    ],
                  },
                },
                {
                  timestamp: '2026-12-07T08:00:02.000Z',
                  source: 'am-authentication',
                  payload: {
                    eventName: 'AM-NODE-LOGIN-COMPLETED',
                    transactionId: 'tx-risk',
                    trackingIds: ['trk-pass2'],
                    principal: ['alice'],
                    entries: [
                      {
                        info: {
                          treeName: 'ComplexLoginJourney',
                          nodeId: 'script-node',
                          displayName: 'RiskCheck',
                          nodeType: 'ScriptedDecisionNode',
                          nodeOutcome: 'Error',
                        },
                      },
                    ],
                  },
                },
                {
                  timestamp: '2026-12-07T08:00:02.100Z',
                  source: 'am-authentication',
                  payload: {
                    eventName: 'AM-TREE-LOGIN-COMPLETED',
                    transactionId: 'tx-risk',
                    trackingIds: ['trk-pass2'],
                    principal: ['alice'],
                    result: 'FAILED',
                    entries: [{ info: { treeName: 'ComplexLoginJourney' } }],
                  },
                },
              ],
            }),
            { status: 200 },
          );
        }

        if (source === 'am-everything') {
          return new Response(
            JSON.stringify({
              result: [
                {
                  timestamp: '2026-12-07T08:00:01.950Z',
                  type: 'application/json',
                  source: 'am-everything',
                  payload: {
                    level: 'ERROR',
                    transactionId: 'tx-risk',
                    message: 'Risk script failed',
                    exception:
                      'javax.script.ScriptException: Boom\n\tat org.forgerock.openam.scripting.Eval.run(Eval.java:10)',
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
                  timestamp: '2026-12-07T08:00:01.920Z',
                  type: 'application/json',
                  source: 'idm-everything',
                  payload: {
                    level: 'ERROR',
                    transactionId: 'tx-risk/0',
                    message: 'IDM patch node failed',
                    exception:
                      'org.forgerock.openidm.objset.BadRequestException: Invalid attr\n\tat org.forgerock.openidm.managed.ManagedObjectSet.update(ManagedObjectSet.java:88)',
                  },
                },
              ],
            }),
            { status: 200 },
          );
        }
      }
      return new Response('Not found', { status: 404 });
    }) as typeof fetch;

    const provider = new AicLogProvider({
      ...tenant,
      logSources: ['am-everything', 'idm-everything'],
    });
    const tier2Trace = await provider.getRunTrace({
      trackingId: 'trk-pass2',
      role: 'tier2_support',
      beginTime: '2026-12-07T07:00:00.000Z',
      endTime: '2026-12-07T09:00:00.000Z',
    });

    expect(tier2Trace.queriedDebugSources).toEqual(['am-everything', 'idm-everything']);

    const defaultProvider = new AicLogProvider(tenant);
    const defaultTrace = await defaultProvider.getRunTrace({
      trackingId: 'trk-pass2',
      role: 'tier2_support',
      beginTime: '2026-12-07T07:00:00.000Z',
      endTime: '2026-12-07T09:00:00.000Z',
    });
    expect(defaultTrace.queriedDebugSources).toEqual(['am-everything']);
    expect(seenFilters[0]).toEqual({
      source: 'am-authentication',
      filter: '/payload/trackingIds eq "trk-pass2"',
    });
    expect(seenFilters.slice(1)).toEqual(
      expect.arrayContaining([
        {
          source: 'am-everything',
          filter: '(/payload/transactionId eq "tx-pre" or /payload/transactionId eq "tx-risk")',
        },
        {
          source: 'idm-everything',
          filter: '(/payload/transactionId sw "tx-pre" or /payload/transactionId sw "tx-risk")',
        },
      ]),
    );

    expect(tier2Trace.steps).toHaveLength(3);
    expect(tier2Trace.steps[0].nodeId).toBe('page-node');
    expect(tier2Trace.steps[1].debugLogs).toHaveLength(2);
    for (const log of tier2Trace.steps[1].debugLogs) {
      expect('rawPayload' in log).toBe(false);
    }
    expect(JSON.stringify(tier2Trace.steps[1].debugLogs)).not.toContain('Eval.java:10');
    expect(JSON.stringify(tier2Trace.steps[1].debugLogs)).not.toContain('ManagedObjectSet.java:88');

    const engTrace = await provider.getRunTrace({
      trackingId: 'trk-pass2',
      role: 'iam_engineer',
      beginTime: '2026-12-07T07:00:00.000Z',
      endTime: '2026-12-07T09:00:00.000Z',
    });
    expect(engTrace.steps[1].debugLogs).toHaveLength(2);
    expect(engTrace.steps[1].debugLogs.map((l) => l.logSource)).toEqual([
      'idm-everything',
      'am-everything',
    ]);
    expect(JSON.stringify(engTrace.steps[1].debugLogs)).toContain('Eval.java:10');
    expect(JSON.stringify(engTrace.steps[1].debugLogs)).toContain('ManagedObjectSet.java:88');
  });

  it('respects tenant.logSources and per-call debugSources overrides (including empty [] to skip Pass 2)', async () => {
    const tenant = await makeTenant({ logSources: ['am-everything'] });
    const queriedSources: Array<string | null> = [];

    globalThis.fetch = vi.fn().mockImplementation(async (url: string) => {
      const parsed = new URL(url);
      if (parsed.pathname === '/monitoring/logs') {
        const source = parsed.searchParams.get('source');
        queriedSources.push(source);
        if (source === 'am-authentication') {
          return new Response(
            JSON.stringify({
              result: [
                {
                  timestamp: '2026-12-07T08:00:00.000Z',
                  source: 'am-authentication',
                  payload: {
                    eventName: 'AM-NODE-LOGIN-COMPLETED',
                    transactionId: 'tx-cfg',
                    trackingIds: ['trk-cfg'],
                    entries: [
                      {
                        info: {
                          treeName: 'Login',
                          nodeId: 'n1',
                          displayName: 'Patch',
                          nodeType: 'PatchObjectNode',
                          nodeOutcome: 'true',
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
        return new Response(
          JSON.stringify({
            result: [
              {
                timestamp: '2026-12-07T08:00:00.100Z',
                payload: {
                  level: 'INFO',
                  transactionId: 'tx-cfg/0',
                  message: `Log from ${source}`,
                },
              },
            ],
          }),
          { status: 200 },
        );
      }
      return new Response('Not found', { status: 404 });
    }) as typeof fetch;

    const provider = new AicLogProvider(tenant);

    // 1. Uses tenant.logSources (only am-everything)
    const tenantDefaultTrace = await provider.getRunTrace({
      trackingId: 'trk-cfg',
      role: 'iam_engineer',
      beginTime: '2026-12-07T07:00:00.000Z',
      endTime: '2026-12-07T09:00:00.000Z',
    });
    expect(queriedSources).toEqual(['am-authentication', 'am-everything']);
    expect(tenantDefaultTrace.queriedDebugSources).toEqual(['am-everything']);
    expect(tenantDefaultTrace.steps[0].debugLogs[0].logSource).toBe('am-everything');

    // 2. Per-call override selects idm-everything
    queriedSources.length = 0;
    const idmOnlyTrace = await provider.getRunTrace({
      trackingId: 'trk-cfg',
      role: 'iam_engineer',
      beginTime: '2026-12-07T07:00:00.000Z',
      endTime: '2026-12-07T09:00:00.000Z',
      debugSources: ['idm-everything'],
    });
    expect(queriedSources).toEqual(['am-authentication', 'idm-everything']);
    expect(idmOnlyTrace.queriedDebugSources).toEqual(['idm-everything']);
    expect(idmOnlyTrace.steps[0].debugLogs[0].logSource).toBe('idm-everything');

    // 3. Empty override skips Pass 2 completely
    queriedSources.length = 0;
    const stepsOnlyTrace = await provider.getRunTrace({
      trackingId: 'trk-cfg',
      role: 'iam_engineer',
      beginTime: '2026-12-07T07:00:00.000Z',
      endTime: '2026-12-07T09:00:00.000Z',
      debugSources: [],
    });
    expect(queriedSources).toEqual(['am-authentication']);
    expect(stepsOnlyTrace.queriedDebugSources).toEqual([]);
    expect(stepsOnlyTrace.steps[0].debugLogs).toEqual([]);

    // 4. Official additional sources: ws-everything & iga-api use sw, am-config uses eq, and am-authentication reuses Pass 1 authEvents without duplicate fetch
    queriedSources.length = 0;
    const extraFilters: Array<{ source: string | null; filter: string | null }> = [];
    const innerFetch = globalThis.fetch;
    globalThis.fetch = vi.fn().mockImplementation(async (url: string, init?: RequestInit) => {
      const parsed = new URL(url);
      if (parsed.pathname === '/monitoring/logs') {
        extraFilters.push({
          source: parsed.searchParams.get('source'),
          filter: parsed.searchParams.get('_queryFilter'),
        });
      }
      return innerFetch(url, init);
    }) as typeof fetch;

    const multiTrace = await provider.getRunTrace({
      trackingId: 'trk-cfg',
      role: 'iam_engineer',
      beginTime: '2026-12-07T07:00:00.000Z',
      endTime: '2026-12-07T09:00:00.000Z',
      debugSources: ['am-authentication', 'am-config', 'iga-api', 'ws-everything'],
    });
    expect(multiTrace.queriedDebugSources).toEqual([
      'am-authentication',
      'am-config',
      'iga-api',
      'ws-everything',
    ]);
    // Only 1 am-authentication request (Pass 1), plus 3 debug source queries (am-config, iga-api, ws-everything)
    expect(extraFilters.filter((f) => f.source === 'am-authentication')).toHaveLength(1);
    expect(extraFilters).toEqual(
      expect.arrayContaining([
        { source: 'am-config', filter: '/payload/transactionId eq "tx-cfg"' },
        { source: 'iga-api', filter: '/payload/transactionId sw "tx-cfg"' },
        { source: 'ws-everything', filter: '/payload/transactionId sw "tx-cfg"' },
      ]),
    );
  });

  it('propagates AicTenantAsleepError on 502 from /monitoring/logs and throws 404 when trackingId has no events', async () => {
    const tenant = await makeTenant();
    globalThis.fetch = vi
      .fn()
      .mockResolvedValueOnce(new Response('Bad Gateway', { status: 502 })) as typeof fetch;

    const provider = new AicLogProvider(tenant);
    await expect(
      provider.searchRuns({
        query: 'trk-1',
        queryType: 'trackingId',
        beginTime: '2026-12-07T00:00:00.000Z',
        endTime: '2026-12-07T01:00:00.000Z',
      }),
    ).rejects.toBeInstanceOf(AicTenantAsleepError);

    globalThis.fetch = vi
      .fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({ result: [] }), { status: 200 })) as typeof fetch;

    await expect(
      provider.getRunTrace({
        trackingId: 'trk-missing',
        role: 'iam_engineer',
        beginTime: '2026-12-07T00:00:00.000Z',
        endTime: '2026-12-07T01:00:00.000Z',
      }),
    ).rejects.toSatisfy((err: unknown) => err instanceof HttpRequestError && err.status === 404);
  });

  it('supports blank query recent-runs discovery by filtering to tree events, slicing newest-first, discarding Unknown noise, and keeping explicit search escape hatch', async () => {
    const tenant = await makeTenant();
    const seenUrls: URL[] = [];

    globalThis.fetch = vi.fn().mockImplementation(async (url: string) => {
      const parsed = new URL(url);
      if (parsed.pathname === '/monitoring/logs') {
        seenUrls.push(parsed);
        const beginTime = parsed.searchParams.get('beginTime');
        if (beginTime === '2026-12-07T08:00:00.000Z') {
          return new Response(
            JSON.stringify({
              result: [
                {
                  timestamp: '2026-12-07T08:30:00.000Z',
                  type: 'application/json',
                  source: 'am-authentication',
                  payload: {
                    eventName: 'AM-TREE-LOGIN-COMPLETED',
                    transactionId: 'tx-recent-2',
                    trackingIds: ['trk-recent-2'],
                    principal: 'alice@example.com',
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
        return new Response(
          JSON.stringify({
            result: [
              {
                timestamp: '2026-12-07T07:30:00.000Z',
                type: 'application/json',
                source: 'am-authentication',
                payload: {
                  eventName: 'AM-TREE-LOGIN-COMPLETED',
                  transactionId: 'tx-recent-1',
                  trackingIds: ['trk-recent-1'],
                  principal: 'bob@example.com',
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
      return new Response('Unexpected endpoint', { status: 404 });
    }) as typeof fetch;

    const provider = new AicLogProvider(tenant);
    const runs = await provider.searchRuns({
      query: '   ',
      beginTime: '2026-12-07T07:00:00.000Z',
      endTime: '2026-12-07T09:00:00.000Z',
    });

    expect(seenUrls).toHaveLength(2);
    expect(seenUrls[0].searchParams.get('beginTime')).toBe('2026-12-07T08:00:00.000Z');
    expect(seenUrls[0].searchParams.get('endTime')).toBe('2026-12-07T09:00:00.000Z');
    expect(seenUrls[0].searchParams.get('_queryFilter')).toBe(TREE_EVENT_QUERY_FILTER);
    expect(seenUrls[1].searchParams.get('beginTime')).toBe('2026-12-07T07:00:00.000Z');
    expect(seenUrls[1].searchParams.get('endTime')).toBe('2026-12-07T08:00:00.000Z');
    expect(seenUrls[1].searchParams.get('_queryFilter')).toBe(TREE_EVENT_QUERY_FILTER);
    expect(runs).toHaveLength(2);
    expect(runs[0]).toMatchObject({
      trackingId: 'trk-recent-2',
      treeName: 'Login',
      principal: 'alice@example.com',
      status: 'success',
    });
    expect(runs[1]).toMatchObject({
      trackingId: 'trk-recent-1',
      treeName: 'Login',
      principal: 'bob@example.com',
      status: 'success',
    });
  });

  it('builds accurate CREST filters for Auto-detect UUIDs, wildcards, and browser DevTools transactionIds without IDM calls', async () => {
    const tenant = await makeTenant();
    const seenFilters: Array<string | null> = [];
    let idmCalls = 0;

    globalThis.fetch = vi.fn().mockImplementation(async (url: string) => {
      const parsed = new URL(url);
      if (parsed.pathname.includes('/openidm/')) {
        idmCalls += 1;
        return new Response(JSON.stringify({ result: [] }), { status: 200 });
      }
      if (parsed.pathname === '/monitoring/logs') {
        seenFilters.push(parsed.searchParams.get('_queryFilter'));
        return new Response(JSON.stringify({ result: [] }), { status: 200 });
      }
      return new Response('Unexpected endpoint', { status: 404 });
    }) as typeof fetch;

    const provider = new AicLogProvider(tenant);
    const windowOpts = {
      beginTime: '2026-12-08T20:00:00.000Z',
      endTime: '2026-12-08T21:00:00.000Z',
    };

    // 1. Full trackingId-formatted UUID in Auto-detect searches both trackingIds and transactionId
    await provider.searchRuns({
      query: '75ad9e9e-4040-4c6f-a3be-c7d6f53fb9c8-387072',
      queryType: 'auto',
      ...windowOpts,
    });

    // 2. Bare UUID or wildcard UUID strips '*' and uses 'sw' prefix matching on both fields
    await provider.searchRuns({
      query: '75ad9e9e-4040-4c6f-a3be-c7d6f53fb9c8',
      queryType: 'auto',
      ...windowOpts,
    });
    await provider.searchRuns({
      query: '75ad9e9e-4040-4c6f-a3be-c7d6f53fb9c8*',
      queryType: 'auto',
      ...windowOpts,
    });

    // 3. Browser DevTools x-forgerock-transactionid (without '/0') in transactionId mode uses 'sw'
    await provider.searchRuns({
      query: '82b7250a-423a-4667-b626-25f1d07fc973-request-2',
      queryType: 'transactionId',
      ...windowOpts,
    });

    expect(idmCalls).toBe(0);
    expect(seenFilters).toEqual([
      '(/payload/trackingIds eq "75ad9e9e-4040-4c6f-a3be-c7d6f53fb9c8-387072" or /payload/transactionId sw "75ad9e9e-4040-4c6f-a3be-c7d6f53fb9c8-387072")',
      '(/payload/trackingIds sw "75ad9e9e-4040-4c6f-a3be-c7d6f53fb9c8" or /payload/transactionId sw "75ad9e9e-4040-4c6f-a3be-c7d6f53fb9c8")',
      '(/payload/trackingIds sw "75ad9e9e-4040-4c6f-a3be-c7d6f53fb9c8" or /payload/transactionId sw "75ad9e9e-4040-4c6f-a3be-c7d6f53fb9c8")',
      '/payload/transactionId sw "82b7250a-423a-4667-b626-25f1d07fc973-request-2"',
    ]);
  });

  it('hides platform-internal trees such as FRServiceAccountInternal from default searchRuns results', async () => {
    const tenant = await makeTenant();
    globalThis.fetch = vi.fn().mockImplementation(async (url: string) => {
      const parsed = new URL(url);
      if (parsed.pathname === '/monitoring/logs') {
        return new Response(
          JSON.stringify({
            result: [
              {
                timestamp: '2026-12-08T21:55:18.000Z',
                source: 'am-authentication',
                payload: {
                  eventName: 'AM-TREE-LOGIN-COMPLETED',
                  transactionId: 'tx-internal-1',
                  trackingIds: ['trk-internal-1'],
                  principal: 'b9bee807-1030-4360-9d09-2a7976cf3474',
                  result: 'SUCCESSFUL',
                  entries: [{ info: { treeName: 'FRServiceAccountInternal' } }],
                },
              },
              {
                timestamp: '2026-12-08T21:54:00.000Z',
                source: 'am-authentication',
                payload: {
                  eventName: 'AM-TREE-LOGIN-COMPLETED',
                  transactionId: 'tx-user-1',
                  trackingIds: ['trk-user-1'],
                  principal: 'admin@hertz.com',
                  result: 'SUCCESSFUL',
                  entries: [{ info: { treeName: 'OrgLogin_EmailDomain' } }],
                },
              },
            ],
          }),
          { status: 200 },
        );
      }
      return new Response('Unexpected endpoint', { status: 404 });
    }) as typeof fetch;

    const provider = new AicLogProvider(tenant);
    const runs = await provider.searchRuns({
      query: '',
      beginTime: '2026-12-08T21:00:00.000Z',
      endTime: '2026-12-08T22:00:00.000Z',
    });

    expect(runs).toHaveLength(1);
    expect(runs[0].treeName).toBe('OrgLogin_EmailDomain');
  });

  it('buildNewestFirstDiscoveryChunks produces progressive reverse slices for 15m, 1h, 6h, and 24h windows', () => {
    expect(
      buildNewestFirstDiscoveryChunks([
        { beginTime: '2026-12-08T21:45:00.000Z', endTime: '2026-12-08T22:00:00.000Z' },
      ]),
    ).toEqual([
      { beginTime: '2026-12-08T21:45:00.000Z', endTime: '2026-12-08T22:00:00.000Z' },
    ]);

    expect(
      buildNewestFirstDiscoveryChunks([
        { beginTime: '2026-12-08T21:00:00.000Z', endTime: '2026-12-08T22:00:00.000Z' },
      ]),
    ).toEqual([
      { beginTime: '2026-12-08T21:00:00.000Z', endTime: '2026-12-08T22:00:00.000Z' },
    ]);

    expect(
      buildNewestFirstDiscoveryChunks([
        { beginTime: '2026-12-08T16:00:00.000Z', endTime: '2026-12-08T22:00:00.000Z' },
      ]),
    ).toEqual([
      { beginTime: '2026-12-08T21:00:00.000Z', endTime: '2026-12-08T22:00:00.000Z' },
      { beginTime: '2026-12-08T19:00:00.000Z', endTime: '2026-12-08T21:00:00.000Z' },
      { beginTime: '2026-12-08T16:00:00.000Z', endTime: '2026-12-08T19:00:00.000Z' },
    ]);

    expect(
      buildNewestFirstDiscoveryChunks([
        { beginTime: '2026-12-07T22:00:00.000Z', endTime: '2026-12-08T22:00:00.000Z' },
      ]),
    ).toEqual([
      { beginTime: '2026-12-08T21:00:00.000Z', endTime: '2026-12-08T22:00:00.000Z' },
      { beginTime: '2026-12-08T19:00:00.000Z', endTime: '2026-12-08T21:00:00.000Z' },
      { beginTime: '2026-12-08T16:00:00.000Z', endTime: '2026-12-08T19:00:00.000Z' },
      { beginTime: '2026-12-08T10:00:00.000Z', endTime: '2026-12-08T16:00:00.000Z' },
      { beginTime: '2026-12-07T22:00:00.000Z', endTime: '2026-12-08T10:00:00.000Z' },
    ]);
  });

  it('pushes Journey Filter (treeName) into _queryFilter and slices 6h/24h windows newest-first so wider windows never lose recent runs', async () => {
    const tenant = await makeTenant();
    const seenRequests: Array<{ beginTime: string | null; endTime: string | null; filter: string | null }> = [];

    globalThis.fetch = vi.fn().mockImplementation(async (url: string) => {
      const parsed = new URL(url);
      if (parsed.pathname === '/monitoring/logs') {
        const beginTime = parsed.searchParams.get('beginTime');
        const endTime = parsed.searchParams.get('endTime');
        seenRequests.push({
          beginTime,
          endTime,
          filter: parsed.searchParams.get('_queryFilter'),
        });

        if (beginTime === '2026-12-08T21:00:00.000Z') {
          return new Response(
            JSON.stringify({
              result: [
                {
                  timestamp: '2026-12-08T21:31:44.000Z',
                  source: 'am-authentication',
                  payload: {
                    eventName: 'AM-TREE-LOGIN-COMPLETED',
                    transactionId: 'tx-latest',
                    trackingIds: ['trk-latest'],
                    principal: 'admin@hertz.com',
                    result: 'FAILED',
                    entries: [{ info: { treeName: 'OrgLogin_EmailDomain' } }],
                  },
                },
              ],
            }),
            { status: 200 },
          );
        }

        if (beginTime === '2026-12-08T10:00:00.000Z') {
          return new Response(
            JSON.stringify({
              result: [
                {
                  timestamp: '2026-12-08T12:15:00.000Z',
                  source: 'am-authentication',
                  payload: {
                    eventName: 'AM-TREE-LOGIN-COMPLETED',
                    transactionId: 'tx-older',
                    trackingIds: ['trk-older'],
                    principal: 'admin@hertz.com',
                    result: 'SUCCESSFUL',
                    entries: [{ info: { treeName: 'OrgLogin_EmailDomain' } }],
                  },
                },
              ],
            }),
            { status: 200 },
          );
        }

        return new Response(JSON.stringify({ result: [] }), { status: 200 });
      }
      return new Response('Unexpected endpoint', { status: 404 });
    }) as typeof fetch;

    const provider = new AicLogProvider(tenant);
    const allRuns24h = await provider.searchRuns({
      query: '',
      treeName: 'OrgLogin_EmailDomain',
      beginTime: '2026-12-07T22:00:00.000Z',
      endTime: '2026-12-08T22:00:00.000Z',
    });

    const expectedTreeFilter =
      '(/payload/entries/info/treeName eq "OrgLogin_EmailDomain" or /payload/entries/moduleId eq "OrgLogin_EmailDomain")';
    expect(seenRequests).toEqual([
      { beginTime: '2026-12-08T21:00:00.000Z', endTime: '2026-12-08T22:00:00.000Z', filter: expectedTreeFilter },
      { beginTime: '2026-12-08T19:00:00.000Z', endTime: '2026-12-08T21:00:00.000Z', filter: expectedTreeFilter },
      { beginTime: '2026-12-08T16:00:00.000Z', endTime: '2026-12-08T19:00:00.000Z', filter: expectedTreeFilter },
      { beginTime: '2026-12-08T10:00:00.000Z', endTime: '2026-12-08T16:00:00.000Z', filter: expectedTreeFilter },
      { beginTime: '2026-12-07T22:00:00.000Z', endTime: '2026-12-08T10:00:00.000Z', filter: expectedTreeFilter },
    ]);
    expect(allRuns24h.map((r) => r.trackingId)).toEqual(['trk-latest', 'trk-older']);

    // Early-stop stops after newest slice when limit is satisfied
    seenRequests.length = 0;
    const limitedRuns = await provider.searchRuns({
      query: '',
      treeName: 'OrgLogin_EmailDomain',
      beginTime: '2026-12-07T22:00:00.000Z',
      endTime: '2026-12-08T22:00:00.000Z',
      limit: 1,
    });
    expect(seenRequests).toHaveLength(1);
    expect(seenRequests[0]?.beginTime).toBe('2026-12-08T21:00:00.000Z');
    expect(limitedRuns.map((r) => r.trackingId)).toEqual(['trk-latest']);
  });

  it('supports errorText full-text debug log search in AicLogProvider, FixtureLogProvider, and withTenantRealm adaptation', async () => {
    const tenant = await makeTenant({
      realm: 'alpha',
      managedUserObject: 'alpha_user',
    });

    const adaptedDefault = withTenantRealm(tenant, 'bravo');
    expect(adaptedDefault.realm).toBe('bravo');
    expect(adaptedDefault.managedUserObject).toBe('bravo_user');

    const customObjTenant = await makeTenant({
      realm: 'alpha',
      managedUserObject: 'custom_employees',
    });
    const adaptedCustom = withTenantRealm(customObjTenant, 'bravo');
    expect(adaptedCustom.realm).toBe('bravo');
    expect(adaptedCustom.managedUserObject).toBe('custom_employees');

    const seenQueries: Array<{ source: string | null; filter: string | null }> = [];
    globalThis.fetch = vi.fn().mockImplementation(async (url: string) => {
      const parsed = new URL(url);
      if (parsed.pathname === '/monitoring/logs') {
        const source = parsed.searchParams.get('source');
        const filter = parsed.searchParams.get('_queryFilter');
        seenQueries.push({ source, filter });
        if (source === 'am-everything') {
          return new Response(
            JSON.stringify({
              result: [
                {
                  timestamp: '2026-12-08T21:15:00.000Z',
                  source: 'am-everything',
                  payload: {
                    transactionId: 'tx-err-100/0',
                    message: 'Script threw TypeError: null reference',
                  },
                },
                {
                  timestamp: '2026-12-08T21:15:01.000Z',
                  source: 'am-everything',
                  payload: {
                    transactionId: 'tx-err-100/1',
                    message: 'Duplicate sub-tx TypeError',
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
                timestamp: '2026-12-08T21:15:02.000Z',
                source: 'am-authentication',
                payload: {
                  eventName: 'AM-TREE-LOGIN-COMPLETED',
                  transactionId: 'tx-err-100/0',
                  trackingIds: ['trk-err-100'],
                  principal: 'alice@example.com',
                  result: 'FAILED',
                  entries: [{ info: { treeName: 'OrgLogin_EmailDomain' } }],
                },
              },
            ],
          }),
          { status: 200 },
        );
      }
      return new Response('Unexpected endpoint', { status: 404 });
    }) as typeof fetch;

    const provider = new AicLogProvider(tenant);
    const errorRuns = await provider.searchRuns({
      query: '',
      errorText: 'TypeError',
      beginTime: '2026-12-08T21:00:00.000Z',
      endTime: '2026-12-08T22:00:00.000Z',
    });

    expect(errorRuns.map((r) => r.trackingId)).toEqual(['trk-err-100']);
    expect(seenQueries[0]).toEqual({
      source: 'am-everything',
      filter:
        '(/payload/message co "TypeError" or /payload/exception co "TypeError" or /payload/logger co "TypeError")',
    });
    expect(seenQueries[1]).toEqual({
      source: 'am-authentication',
      filter: '/payload/transactionId sw "tx-err-100"',
    });

    // FixtureLogProvider also supports errorText search across demo debug events
    const demoProvider = new FixtureLogProvider();
    const demoMatches = await demoProvider.searchRuns({
      query: '',
      errorText: 'trustScore',
    });
    expect(demoMatches.map((r) => r.trackingId)).toEqual(['trk-demo-script-fail-001']);
  });

  it('tails /monitoring/logs/tail with _pagedResultsCookie cursor, filters, and expired-cookie self-heal', async () => {
    const tenant = await makeTenant();
    const seenTailUrls: URL[] = [];
    let callNum = 0;

    globalThis.fetch = vi.fn().mockImplementation(async (url: string) => {
      const parsed = new URL(url);
      if (parsed.pathname !== '/monitoring/logs/tail') {
        return new Response('Unexpected path', { status: 404 });
      }
      seenTailUrls.push(parsed);
      callNum += 1;

      if (callNum === 1) {
        return new Response(
          JSON.stringify({
            pagedResultsCookie: 'tail-cursor-1',
            result: [
              {
                timestamp: '2026-12-08T22:00:01.000Z',
                source: 'am-authentication',
                payload: {
                  eventName: 'AM-TREE-LOGIN-COMPLETED',
                  transactionId: 'tx-tail-internal/0',
                  trackingIds: ['trk-tail-internal'],
                  principal: 'svc-internal',
                  result: 'SUCCESSFUL',
                  entries: [{ info: { treeName: 'FRServiceAccountInternal' } }],
                },
              },
              {
                timestamp: '2026-12-08T22:00:05.000Z',
                source: 'am-authentication',
                payload: {
                  eventName: 'AM-TREE-LOGIN-COMPLETED',
                  transactionId: 'tx-tail-1/0',
                  trackingIds: ['trk-tail-1'],
                  principal: 'admin@hertz.com',
                  result: 'SUCCESSFUL',
                  entries: [{ info: { treeName: 'OrgLogin_EmailDomain' } }],
                },
              },
            ],
          }),
          { status: 200 },
        );
      }

      if (callNum === 2 && parsed.searchParams.get('_pagedResultsCookie') === 'stale-cookie') {
        return new Response(JSON.stringify({ message: 'Expired cookie' }), { status: 400 });
      }

      return new Response(
        JSON.stringify({
          pagedResultsCookie: 'tail-cursor-fresh',
          result: [
            {
              timestamp: '2026-12-08T22:00:15.000Z',
              source: 'am-authentication',
              payload: {
                eventName: 'AM-TREE-LOGIN-COMPLETED',
                transactionId: 'tx-tail-2/0',
                trackingIds: ['trk-tail-2'],
                principal: 'alice@example.com',
                result: 'FAILED',
                entries: [{ info: { treeName: 'OrgLogin_EmailDomain' } }],
              },
            },
          ],
        }),
        { status: 200 },
      );
    }) as typeof fetch;

    const provider = new AicLogProvider(tenant);
    const first = await provider.tailRuns({ query: 'hertz*' });
    expect(seenTailUrls[0].searchParams.get('source')).toBe('am-authentication');
    expect(seenTailUrls[0].searchParams.get('_pagedResultsCookie')).toBeNull();
    expect(first.pagedResultsCookie).toBe('tail-cursor-1');
    expect(first.runs.map((r) => r.trackingId)).toEqual(['trk-tail-1']);

    // Simulate expired cursor on next poll -> automatically retries without cookie
    const recovered = await provider.tailRuns({ cookie: 'stale-cookie' });
    expect(seenTailUrls[1].searchParams.get('_pagedResultsCookie')).toBe('stale-cookie');
    expect(seenTailUrls[2].searchParams.get('_pagedResultsCookie')).toBeNull();
    expect(recovered.pagedResultsCookie).toBe('tail-cursor-fresh');
    expect(recovered.runs.map((r) => r.trackingId)).toEqual(['trk-tail-2']);
  });

  it('discards Unknown OAuth2/Application client auth noise (e.g. RCSClient) in blank searchRuns & tailRuns while keeping explicit query escape hatch', async () => {
    const tenant = await makeTenant();
    const seenFilters: Array<string | null> = [];

    globalThis.fetch = vi.fn().mockImplementation(async (url: string) => {
      const parsed = new URL(url);
      if (parsed.pathname === '/am/oauth2/access_token') {
        return new Response(JSON.stringify({ access_token: 'sa-tok', expires_in: 600 }), {
          status: 200,
        });
      }
      if (parsed.pathname.includes('/openidm/managed/')) {
        return new Response(JSON.stringify({ result: [] }), { status: 200 });
      }
      if (parsed.pathname === '/monitoring/logs' || parsed.pathname === '/monitoring/logs/tail') {
        seenFilters.push(parsed.searchParams.get('_queryFilter'));
        return new Response(
          JSON.stringify({
            ...(parsed.pathname === '/monitoring/logs/tail'
              ? { pagedResultsCookie: 'tail-next' }
              : {}),
            result: [
              {
                timestamp: '2026-12-09T04:36:34.914Z',
                source: 'am-authentication',
                payload: {
                  eventName: 'AM-LOGIN-COMPLETED',
                  transactionId: 'tx-rcs-1/0',
                  trackingIds: ['trk-rcs-1'],
                  principal: 'RCSClient',
                  result: 'FAILED',
                  entries: [{ info: { moduleId: 'Application' } }],
                },
              },
              {
                timestamp: '2026-12-09T04:36:40.000Z',
                source: 'am-authentication',
                payload: {
                  eventName: 'AM-TREE-LOGIN-COMPLETED',
                  transactionId: 'tx-real-1/0',
                  trackingIds: ['trk-real-1'],
                  principal: 'cuzic4n@gmail.com',
                  result: 'SUCCESSFUL',
                  entries: [{ info: { treeName: 'Baseline-Start' } }],
                },
              },
            ],
          }),
          { status: 200 },
        );
      }
      return new Response('Unexpected', { status: 404 });
    }) as typeof fetch;

    const provider = new AicLogProvider(tenant);
    const recent = await provider.searchRuns({
      query: '',
      beginTime: '2026-12-09T04:00:00.000Z',
      endTime: '2026-12-09T05:00:00.000Z',
    });
    expect(seenFilters[0]).toBe(TREE_EVENT_QUERY_FILTER);
    expect(recent.map((r) => r.trackingId)).toEqual(['trk-real-1']);

    const tailedBlank = await provider.tailRuns({ query: '' });
    expect(tailedBlank.runs.map((r) => r.trackingId)).toEqual(['trk-real-1']);

    // Escape hatch: explicitly querying RCSClient still lets engineers inspect it
    const explicitRcs = await provider.searchRuns({
      query: 'RCSClient',
      beginTime: '2026-12-09T04:00:00.000Z',
      endTime: '2026-12-09T05:00:00.000Z',
    });
    expect(seenFilters[seenFilters.length - 1]).toContain('RCSClient');
    expect(explicitRcs.map((r) => r.trackingId)).toContain('trk-rcs-1');
  });
});
