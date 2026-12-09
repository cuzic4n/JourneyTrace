import { isHiddenAicInternalTree } from '@/lib/aic/constants';
import { AicApiError, assertSafePathSegment } from '@/lib/aic/errors';
import { aicFetch } from '@/lib/aic/http';
import { escapeCrestFilterValue, resolveUser } from '@/lib/aic/users';
import { HttpRequestError } from '@/lib/auth/rbac';
import type { TenantWithSecrets } from '@/lib/tenants/repository';
import { chunkTimeWindow, resolveTimeWindow, type TimeWindowChunk } from './chunker';
import {
  reconstructRunTrace,
  redactTraceForRole,
  summarizeRunsFromAuthEvents,
  type RawAicLogEvent,
} from './correlator';
import type {
  GetRunTraceParams,
  JourneyRunSummary,
  JourneyTrace,
  LogProvider,
  SearchRunsParams,
} from './provider';
import {
  resolveTenantLogSources,
  usesSubTransactionPrefix,
  type DebugLogSource,
} from './sources';

export const MAX_LOG_PAGES = 5;
export const DEFAULT_LOG_PAGE_SIZE = 1000;
export const TREE_EVENT_QUERY_FILTER =
  '(/payload/eventName eq "AM-NODE-LOGIN-COMPLETED" or /payload/eventName eq "AM-TREE-LOGIN-COMPLETED" or /payload/eventName eq "AM-TREE-LOGIN-STARTED")';

function isNonJourneyTreeName(treeName: string | undefined): boolean {
  return !treeName || treeName === 'Unknown';
}

export interface TailRunsParams {
  cookie?: string;
  query?: string;
  treeName?: string;
  realm?: string;
}

export interface TailRunsResult {
  runs: JourneyRunSummary[];
  pagedResultsCookie: string | null;
  eventCount: number;
}
const TRANSACTION_BATCH_SIZE = 20;
const DEBUG_WINDOW_PAD_MS = 5 * 60 * 1000;
const REVERSE_DISCOVERY_SLICE_MS = [
  1 * 60 * 60 * 1000,
  2 * 60 * 60 * 1000,
  3 * 60 * 60 * 1000,
  6 * 60 * 60 * 1000,
  12 * 60 * 60 * 1000,
] as const;
const UUID_PREFIX_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}(?:[-/].*)?$/i;
const BARE_UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function assertLogCredentials(tenant: TenantWithSecrets): void {
  if (!tenant.logApiKey?.trim() || !tenant.logApiSecret?.trim()) {
    throw new HttpRequestError(
      400,
      'Tenant Log API key and secret are required',
      'MISSING_LOG_CREDENTIALS',
    );
  }
}

function buildSingleOrGroupFilter(clauses: string[]): string {
  if (clauses.length === 1) {
    return clauses[0];
  }
  return `(${clauses.join(' or ')})`;
}

function buildTreeFilterClause(treeName: string): string {
  const escaped = escapeCrestFilterValue(treeName);
  return buildSingleOrGroupFilter([
    `/payload/entries/info/treeName eq "${escaped}"`,
    `/payload/entries/moduleId eq "${escaped}"`,
  ]);
}

/**
 * Splits a discovery window into progressive newest-first slices (1h, 2h, 3h, 6h, 12h)
 * so AIC `/monitoring/logs` (which paginates oldest-first) returns recent runs before
 * hitting per-query page limits on wider 6h/24h searches.
 */
export function buildNewestFirstDiscoveryChunks(
  chunks: TimeWindowChunk[],
): TimeWindowChunk[] {
  if (chunks.length === 0) return [];
  const startMs = Date.parse(chunks[0].beginTime);
  const endMs = Date.parse(chunks[chunks.length - 1].endTime);
  if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs <= startMs) {
    return [...chunks].reverse();
  }

  const slices: TimeWindowChunk[] = [];
  let cursorEnd = endMs;
  let stepIdx = 0;

  while (cursorEnd > startMs) {
    const duration =
      REVERSE_DISCOVERY_SLICE_MS[Math.min(stepIdx, REVERSE_DISCOVERY_SLICE_MS.length - 1)]!;
    const cursorStart = Math.max(startMs, cursorEnd - duration);
    slices.push({
      beginTime: new Date(cursorStart).toISOString(),
      endTime: new Date(cursorEnd).toISOString(),
    });
    cursorEnd = cursorStart;
    stepIdx += 1;
  }

  return slices;
}

async function queryMonitoringLogs(
  tenant: TenantWithSecrets,
  source: 'am-authentication' | DebugLogSource,
  chunk: TimeWindowChunk,
  queryFilter?: string,
  maxPages = MAX_LOG_PAGES,
): Promise<RawAicLogEvent[]> {
  assertLogCredentials(tenant);

  const collected: RawAicLogEvent[] = [];
  let cookie = '';
  const trimmedFilter = queryFilter?.trim();

  for (let page = 0; page < maxPages; page++) {
    const params = new URLSearchParams({
      source,
      beginTime: chunk.beginTime,
      endTime: chunk.endTime,
      _pageSize: String(DEFAULT_LOG_PAGE_SIZE),
    });
    if (trimmedFilter) {
      params.set('_queryFilter', trimmedFilter);
    }
    if (cookie) {
      params.set('_pagedResultsCookie', cookie);
    }

    const res = await aicFetch(tenant, `/monitoring/logs?${params.toString()}`, {
      method: 'GET',
      headers: {
        'x-api-key': tenant.logApiKey,
        'x-api-secret': tenant.logApiSecret,
      },
    });

    let data: {
      result?: unknown[];
      pagedResultsCookie?: string | null;
    };
    try {
      data = (await res.json()) as {
        result?: unknown[];
        pagedResultsCookie?: string | null;
      };
    } catch {
      throw new AicApiError(502, 'AIC returned invalid JSON from /monitoring/logs', 'AIC_INVALID_RESPONSE');
    }

    const items = Array.isArray(data.result) ? data.result : [];
    for (const item of items) {
      if (item && typeof item === 'object' && !Array.isArray(item)) {
        const record = item as RawAicLogEvent;
        if (typeof record.source === 'string' && record.source.trim().length > 0) {
          collected.push(record);
        } else {
          collected.push({ source, ...record });
        }
      } else if (typeof item === 'string') {
        collected.push({ source, payload: item });
      }
    }

    cookie = typeof data.pagedResultsCookie === 'string' ? data.pagedResultsCookie.trim() : '';
    if (!cookie) {
      break;
    }
  }

  return collected;
}

async function queryMonitoringLogsTail(
  tenant: TenantWithSecrets,
  source: 'am-authentication' | DebugLogSource,
  cookie?: string,
): Promise<{ events: RawAicLogEvent[]; pagedResultsCookie: string | null }> {
  assertLogCredentials(tenant);

  const params = new URLSearchParams({ source });
  const trimmedCookie = cookie?.trim();
  if (trimmedCookie) {
    params.set('_pagedResultsCookie', trimmedCookie);
  }

  const res = await aicFetch(tenant, `/monitoring/logs/tail?${params.toString()}`, {
    method: 'GET',
    headers: {
      'x-api-key': tenant.logApiKey,
      'x-api-secret': tenant.logApiSecret,
    },
  });

  let data: {
    result?: unknown[];
    pagedResultsCookie?: string | null;
  };
  try {
    data = (await res.json()) as {
      result?: unknown[];
      pagedResultsCookie?: string | null;
    };
  } catch {
    throw new AicApiError(
      502,
      'AIC returned invalid JSON from /monitoring/logs/tail',
      'AIC_INVALID_RESPONSE',
    );
  }

  const items = Array.isArray(data.result) ? data.result : [];
  const events: RawAicLogEvent[] = [];
  for (const item of items) {
    if (item && typeof item === 'object' && !Array.isArray(item)) {
      const record = item as RawAicLogEvent;
      if (typeof record.source === 'string' && record.source.trim().length > 0) {
        events.push(record);
      } else {
        events.push({ source, ...record });
      }
    } else if (typeof item === 'string') {
      events.push({ source, payload: item });
    }
  }

  const nextCookie =
    typeof data.pagedResultsCookie === 'string' && data.pagedResultsCookie.trim().length > 0
      ? data.pagedResultsCookie.trim()
      : null;

  return { events, pagedResultsCookie: nextCookie };
}

function extractEventTimeMs(event: RawAicLogEvent): number | null {
  const payload =
    event.payload && typeof event.payload === 'object' && !Array.isArray(event.payload)
      ? (event.payload as Record<string, unknown>)
      : event;
  const rawTs = payload.timestamp ?? event.timestamp;
  if (typeof rawTs === 'number' && Number.isFinite(rawTs)) {
    return rawTs;
  }
  if (typeof rawTs === 'string' && rawTs.trim()) {
    const parsed = Date.parse(rawTs.trim());
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

function computeDebugChunks(
  authEvents: RawAicLogEvent[],
  fallbackChunks: TimeWindowChunk[],
): TimeWindowChunk[] {
  const timestamps = authEvents
    .map(extractEventTimeMs)
    .filter((ms): ms is number => ms !== null);

  if (timestamps.length === 0 || fallbackChunks.length === 0) {
    return fallbackChunks;
  }

  const outerBeginMs = Date.parse(fallbackChunks[0].beginTime);
  const outerEndMs = Date.parse(fallbackChunks[fallbackChunks.length - 1].endTime);
  const minMs = Math.max(outerBeginMs, Math.min(...timestamps) - DEBUG_WINDOW_PAD_MS);
  const maxMs = Math.min(outerEndMs, Math.max(...timestamps) + DEBUG_WINDOW_PAD_MS);

  if (maxMs <= minMs) {
    return fallbackChunks;
  }

  return chunkTimeWindow(minMs, maxMs);
}

function extractEventTransactionId(event: RawAicLogEvent): string | null {
  const payload =
    event.payload && typeof event.payload === 'object' && !Array.isArray(event.payload)
      ? (event.payload as Record<string, unknown>)
      : event;
  const raw = payload.transactionId ?? event.transactionId;
  if (typeof raw === 'string' && raw.trim().length > 0) {
    return raw.trim();
  }
  return null;
}

function stripSubTransactionSuffix(txId: string): string {
  return txId.replace(/\/\d+$/, '');
}

function buildErrorTextFilter(errorText: string): string {
  const escaped = escapeCrestFilterValue(errorText);
  return buildSingleOrGroupFilter([
    `/payload/message co "${escaped}"`,
    `/payload/exception co "${escaped}"`,
    `/payload/logger co "${escaped}"`,
  ]);
}

/**
 * Two-pass PingOne AIC `/monitoring/logs` provider implementing Pass 1 user resolution +
 * chunked `am-authentication` discovery and Pass 2 `trackingId` + `transactionId` trace
 * reconstruction with RBAC redaction.
 */
export class AicLogProvider implements LogProvider {
  constructor(private readonly tenant: TenantWithSecrets) {}

  private async buildPass1Filter(
    query: string,
    queryType: SearchRunsParams['queryType'] = 'auto',
  ): Promise<string> {
    const strippedWildcard = query.replace(/\*+$/, '').trim();
    const hasTrailingWildcard = /\*+$/.test(query) && strippedWildcard.length > 0;
    const normalizedQuery = hasTrailingWildcard ? strippedWildcard : query;
    const escaped = escapeCrestFilterValue(normalizedQuery);
    const trackingOp =
      hasTrailingWildcard || BARE_UUID_RE.test(normalizedQuery) ? 'sw' : 'eq';

    if (queryType === 'trackingId') {
      return `/payload/trackingIds ${trackingOp} "${escaped}"`;
    }

    if (queryType === 'transactionId') {
      return `/payload/transactionId sw "${escaped}"`;
    }

    if (
      queryType === 'auto' &&
      !normalizedQuery.includes('@') &&
      UUID_PREFIX_RE.test(normalizedQuery)
    ) {
      return buildSingleOrGroupFilter([
        `/payload/trackingIds ${trackingOp} "${escaped}"`,
        `/payload/transactionId sw "${escaped}"`,
      ]);
    }

    const resolved = await resolveUser(this.tenant, normalizedQuery);
    if (resolved) {
      const identifiers = Array.from(
        new Set([resolved.userName, resolved.id].filter((v) => Boolean(v?.trim()))),
      );
      if (identifiers.length > 0) {
        return buildSingleOrGroupFilter(
          identifiers.map((id) => `/payload/principal eq "${escapeCrestFilterValue(id)}"`),
        );
      }
    }

    if (queryType === 'user' || normalizedQuery.includes('@')) {
      return `/payload/principal eq "${escaped}"`;
    }

    return buildSingleOrGroupFilter([
      `/payload/principal eq "${escaped}"`,
      `/payload/trackingIds ${hasTrailingWildcard ? 'sw' : 'eq'} "${escaped}"`,
      `/payload/transactionId sw "${escaped}"`,
    ]);
  }

  private async searchRunsByErrorText(
    errorText: string,
    params: SearchRunsParams,
    chunks: TimeWindowChunk[],
  ): Promise<JourneyRunSummary[]> {
    const requestedSources =
      params.debugSources !== undefined
        ? resolveTenantLogSources(params.debugSources)
        : resolveTenantLogSources(this.tenant.logSources);
    const searchSources = requestedSources
      .filter((s) => s !== 'am-authentication')
      .slice(0, 2);
    const activeDebugSources: DebugLogSource[] =
      searchSources.length > 0 ? searchSources : ['am-everything'];

    const reverseChunks = buildNewestFirstDiscoveryChunks(chunks);
    const errorFilter = buildErrorTextFilter(errorText);
    const matchedTxPrefixes: string[] = [];
    const seenTx = new Set<string>();

    for (const chunk of reverseChunks) {
      const results = await Promise.all(
        activeDebugSources.map((source) =>
          queryMonitoringLogs(this.tenant, source, chunk, errorFilter, 2),
        ),
      );
      for (const events of results) {
        for (const ev of events) {
          const tx = extractEventTransactionId(ev);
          if (!tx) continue;
          const baseTx = stripSubTransactionSuffix(tx);
          if (!baseTx || seenTx.has(baseTx)) continue;
          seenTx.add(baseTx);
          matchedTxPrefixes.push(baseTx);
          if (matchedTxPrefixes.length >= 40) break;
        }
        if (matchedTxPrefixes.length >= 40) break;
      }
      if (matchedTxPrefixes.length >= 40) break;
    }

    if (matchedTxPrefixes.length === 0) {
      return [];
    }

    const authEvents: RawAicLogEvent[] = [];
    for (let i = 0; i < matchedTxPrefixes.length; i += TRANSACTION_BATCH_SIZE) {
      const batch = matchedTxPrefixes.slice(i, i + TRANSACTION_BATCH_SIZE);
      const txFilter = buildSingleOrGroupFilter(
        batch.map((tx) => `/payload/transactionId sw "${escapeCrestFilterValue(tx)}"`),
      );
      for (const chunk of chunks) {
        const events = await queryMonitoringLogs(
          this.tenant,
          'am-authentication',
          chunk,
          txFilter,
          MAX_LOG_PAGES,
        );
        authEvents.push(...events);
      }
    }

    let runs = summarizeRunsFromAuthEvents(authEvents);
    const treeFilter = params.treeName?.trim();
    const allowHiddenInternal = Boolean(treeFilter && isHiddenAicInternalTree(treeFilter));
    if (!allowHiddenInternal) {
      runs = runs.filter((run) => !isHiddenAicInternalTree(run.treeName));
    }
    if (treeFilter) {
      runs = runs.filter((run) => run.treeName === treeFilter);
    }
    const queryFilter = params.query?.trim().toLowerCase();
    if (queryFilter) {
      runs = runs.filter(
        (run) =>
          run.principal?.toLowerCase().includes(queryFilter) ||
          run.trackingId.toLowerCase().includes(queryFilter) ||
          run.transactionIds.some((tx) => tx.toLowerCase().includes(queryFilter)),
      );
    }
    const limit = params.limit && params.limit > 0 ? params.limit : 50;
    return runs.slice(0, limit);
  }

  async searchRuns(params: SearchRunsParams): Promise<JourneyRunSummary[]> {
    const trimmedQuery = params.query?.trim() ?? '';
    const trimmedErrorText = params.errorText?.trim() ?? '';
    const isUnfilteredRecent = trimmedQuery.length === 0;

    const { chunks } = resolveTimeWindow({
      beginTime: params.beginTime,
      endTime: params.endTime,
    });

    if (trimmedErrorText) {
      return this.searchRunsByErrorText(trimmedErrorText, params, chunks);
    }

    const treeFilter = params.treeName?.trim();
    const queryFilter = isUnfilteredRecent
      ? treeFilter
        ? buildTreeFilterClause(treeFilter)
        : TREE_EVENT_QUERY_FILTER
      : await this.buildPass1Filter(trimmedQuery, params.queryType);
    const orderedChunks = isUnfilteredRecent
      ? buildNewestFirstDiscoveryChunks(chunks)
      : chunks;
    const maxPagesPerChunk =
      isUnfilteredRecent && !treeFilter ? 3 : MAX_LOG_PAGES;
    const effectiveLimit = params.limit && params.limit > 0 ? params.limit : isUnfilteredRecent ? 50 : undefined;

    const allowHiddenInternal = Boolean(treeFilter && isHiddenAicInternalTree(treeFilter));
    const excludeNonJourney = isUnfilteredRecent || Boolean(treeFilter);
    const allAuthEvents: RawAicLogEvent[] = [];

    for (const chunk of orderedChunks) {
      const events = await queryMonitoringLogs(
        this.tenant,
        'am-authentication',
        chunk,
        queryFilter,
        maxPagesPerChunk,
      );
      allAuthEvents.push(...events);
      if (isUnfilteredRecent && effectiveLimit) {
        let candidateRuns = summarizeRunsFromAuthEvents(allAuthEvents);
        if (!allowHiddenInternal) {
          candidateRuns = candidateRuns.filter((run) => !isHiddenAicInternalTree(run.treeName));
        }
        if (excludeNonJourney) {
          candidateRuns = candidateRuns.filter((run) => !isNonJourneyTreeName(run.treeName));
        }
        if (treeFilter) {
          candidateRuns = candidateRuns.filter((run) => run.treeName === treeFilter);
        }
        if (candidateRuns.length >= effectiveLimit) {
          break;
        }
      }
    }

    let runs = summarizeRunsFromAuthEvents(allAuthEvents);
    if (!allowHiddenInternal) {
      runs = runs.filter((run) => !isHiddenAicInternalTree(run.treeName));
    }
    if (excludeNonJourney) {
      runs = runs.filter((run) => !isNonJourneyTreeName(run.treeName));
    }

    if (treeFilter) {
      runs = runs.filter((run) => run.treeName === treeFilter);
    }

    if (effectiveLimit && effectiveLimit > 0) {
      runs = runs.slice(0, effectiveLimit);
    }

    return runs;
  }

  async tailRuns(params: TailRunsParams = {}): Promise<TailRunsResult> {
    let tailResponse: { events: RawAicLogEvent[]; pagedResultsCookie: string | null };
    try {
      tailResponse = await queryMonitoringLogsTail(
        this.tenant,
        'am-authentication',
        params.cookie,
      );
    } catch (err) {
      if (params.cookie?.trim() && err instanceof AicApiError && err.status === 400) {
        // Cursor expired or rejected — reset to the default ~15s tail window
        tailResponse = await queryMonitoringLogsTail(this.tenant, 'am-authentication');
      } else {
        throw err;
      }
    }

    const treeFilter = params.treeName?.trim();
    const allowHiddenInternal = Boolean(treeFilter && isHiddenAicInternalTree(treeFilter));
    const queryFilter = params.query?.trim().toLowerCase().replace(/\*+$/, '');
    const excludeNonJourney = !queryFilter || Boolean(treeFilter);

    let runs = summarizeRunsFromAuthEvents(tailResponse.events);
    if (!allowHiddenInternal) {
      runs = runs.filter((run) => !isHiddenAicInternalTree(run.treeName));
    }
    if (excludeNonJourney) {
      runs = runs.filter((run) => !isNonJourneyTreeName(run.treeName));
    }
    if (treeFilter) {
      runs = runs.filter((run) => run.treeName === treeFilter);
    }

    if (queryFilter) {
      runs = runs.filter(
        (run) =>
          run.principal?.toLowerCase().includes(queryFilter) ||
          run.trackingId.toLowerCase().includes(queryFilter) ||
          run.transactionIds.some((tx) => tx.toLowerCase().includes(queryFilter)),
      );
    }

    return {
      runs,
      pagedResultsCookie: tailResponse.pagedResultsCookie,
      eventCount: tailResponse.events.length,
    };
  }

  async getRunTrace(params: GetRunTraceParams): Promise<JourneyTrace> {
    const cleanTrackingId = assertSafePathSegment(
      params.trackingId,
      'Tracking ID',
      'INVALID_TRACKING_ID',
    );
    const { chunks } = resolveTimeWindow({
      beginTime: params.beginTime,
      endTime: params.endTime,
    });

    const authFilter = `/payload/trackingIds eq "${escapeCrestFilterValue(cleanTrackingId)}"`;
    const authEvents: RawAicLogEvent[] = [];

    for (const chunk of chunks) {
      const events = await queryMonitoringLogs(
        this.tenant,
        'am-authentication',
        chunk,
        authFilter,
      );
      authEvents.push(...events);
    }

    if (authEvents.length === 0) {
      throw new HttpRequestError(404, 'Journey run not found', 'RUN_NOT_FOUND');
    }

    const preliminary = reconstructRunTrace(authEvents, [], {
      trackingId: cleanTrackingId,
    });
    const txIds = preliminary.run.transactionIds;
    const debugSources =
      params.debugSources !== undefined
        ? resolveTenantLogSources(params.debugSources)
        : resolveTenantLogSources(this.tenant.logSources);
    const debugEvents: RawAicLogEvent[] = [];

    if (txIds.length > 0 && debugSources.length > 0) {
      const debugChunks = computeDebugChunks(authEvents, chunks);
      const sourceResults = await Promise.all(
        debugSources.map(async (source) => {
          if (source === 'am-authentication') {
            return authEvents.map((ev) => ({
              ...ev,
              source: 'am-authentication',
            }));
          }
          const collectedForSource: RawAicLogEvent[] = [];
          const usePrefixMatch = usesSubTransactionPrefix(source);
          for (let i = 0; i < txIds.length; i += TRANSACTION_BATCH_SIZE) {
            const batch = txIds.slice(i, i + TRANSACTION_BATCH_SIZE);
            const txFilter = buildSingleOrGroupFilter(
              batch.map((tx) => {
                const escaped = escapeCrestFilterValue(tx);
                return usePrefixMatch
                  ? `/payload/transactionId sw "${escaped}"`
                  : `/payload/transactionId eq "${escaped}"`;
              }),
            );
            for (const chunk of debugChunks) {
              const logs = await queryMonitoringLogs(
                this.tenant,
                source,
                chunk,
                txFilter,
              );
              collectedForSource.push(...logs);
            }
          }
          return collectedForSource;
        }),
      );
      for (const logs of sourceResults) {
        debugEvents.push(...logs);
      }
    }

    const rawTrace = reconstructRunTrace(authEvents, debugEvents, {
      trackingId: cleanTrackingId,
      queriedDebugSources: debugSources,
    });
    return redactTraceForRole(rawTrace, params.role);
  }
}
