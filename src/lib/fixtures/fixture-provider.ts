import type { UserRole } from '@/db/schema';
import { assertSafePathSegment } from '@/lib/aic/errors';
import { redactJourneyForRole, type JourneyBundle } from '@/lib/aic/journeys';
import type { UserSnapshot } from '@/lib/aic/users';
import { HttpAuthError, HttpRequestError } from '@/lib/auth/rbac';
import { resolveTimeWindow } from '@/lib/logs/chunker';
import {
  reconstructRunTrace,
  redactTraceForRole,
  summarizeRunsFromAuthEvents,
} from '@/lib/logs/correlator';
import type {
  GetRunTraceParams,
  JourneyRunSummary,
  JourneyTrace,
  LogProvider,
  SearchRunsParams,
} from '@/lib/logs/provider';
import {
  DEFAULT_DEBUG_LOG_SOURCES,
  resolveTenantLogSources,
} from '@/lib/logs/sources';
import {
  buildDemoUserSnapshot,
  DEMO_ALICE_USER,
  DEMO_SAFE_TENANT,
  DEMO_SCHEDULE_STATUS,
  DEMO_TENANT_ID,
  getDemoRawLogDataset,
  getRawDemoJourneyBundle,
} from './demo-data';

export { DEMO_SAFE_TENANT, DEMO_SCHEDULE_STATUS, DEMO_TENANT_ID };

const ALICE_USER_IDENTIFIERS = new Set([
  DEMO_ALICE_USER.userName.toLowerCase(),
  DEMO_ALICE_USER.mail.toLowerCase(),
  DEMO_ALICE_USER.id.toLowerCase(),
]);

function matchesRunQuery(
  run: JourneyRunSummary,
  normalizedQuery: string,
  queryType: SearchRunsParams['queryType'] = 'auto',
): boolean {
  const strippedWildcard = normalizedQuery.replace(/\*+$/, '').trim();
  const hasTrailingWildcard = /\*+$/.test(normalizedQuery) && strippedWildcard.length > 0;
  const term = hasTrailingWildcard ? strippedWildcard : normalizedQuery;

  const matchesTracking = (id: string) => {
    const lower = id.toLowerCase();
    return hasTrailingWildcard ? lower.startsWith(term) : lower === term;
  };
  const matchesTransaction = (tx: string) => tx.toLowerCase().startsWith(term);

  if (queryType === 'trackingId') {
    return matchesTracking(run.trackingId);
  }

  if (queryType === 'transactionId') {
    return run.transactionIds.some(matchesTransaction);
  }

  const isAliceMatch =
    ALICE_USER_IDENTIFIERS.has(term) || run.principal?.toLowerCase() === term;

  if (queryType === 'user') {
    return isAliceMatch;
  }

  return (
    isAliceMatch ||
    matchesTracking(run.trackingId) ||
    run.transactionIds.some(matchesTransaction)
  );
}

/**
 * Offline synthetic `LogProvider` serving realistic PingOne AIC multi-MFA journeys and traces
 * for the `Demo Sandbox (Synthetic)` tenant with zero outbound network calls.
 */
export class FixtureLogProvider implements LogProvider {
  async searchRuns(params: SearchRunsParams): Promise<JourneyRunSummary[]> {
    const trimmedQuery = params.query?.trim() ?? '';

    let windowRange: { beginMs: number; endMs: number } | null = null;
    if (params.beginTime || params.endTime) {
      const resolved = resolveTimeWindow({
        beginTime: params.beginTime,
        endTime: params.endTime,
      });
      windowRange = {
        beginMs: Date.parse(resolved.beginTime),
        endMs: Date.parse(resolved.endTime),
      };
    }

    const { authEvents, debugEvents } = getDemoRawLogDataset();
    let runs = summarizeRunsFromAuthEvents(authEvents);

    const errorText = params.errorText?.trim().toLowerCase();
    if (errorText) {
      const matchingTxBaseSet = new Set<string>();
      for (const ev of debugEvents) {
        let serialized = '';
        try {
          serialized = JSON.stringify(ev.payload ?? ev).toLowerCase();
        } catch {
          serialized = '';
        }
        if (serialized.includes(errorText)) {
          const payload =
            ev.payload && typeof ev.payload === 'object' && !Array.isArray(ev.payload)
              ? (ev.payload as Record<string, unknown>)
              : ev;
          const rawTx = payload.transactionId;
          if (typeof rawTx === 'string' && rawTx.trim()) {
            matchingTxBaseSet.add(rawTx.trim().replace(/\/\d+$/, '').toLowerCase());
          }
        }
      }
      runs = runs.filter((run) =>
        run.transactionIds.some((tx) =>
          matchingTxBaseSet.has(tx.replace(/\/\d+$/, '').toLowerCase()),
        ),
      );
    }

    if (trimmedQuery) {
      const normalizedQuery = trimmedQuery.toLowerCase();
      runs = runs.filter((run) => matchesRunQuery(run, normalizedQuery, params.queryType));
    }

    if (windowRange) {
      const { beginMs, endMs } = windowRange;
      runs = runs.filter((run) => {
        const startMs = Date.parse(run.startTime);
        const endMsRun = Date.parse(run.endTime);
        return endMsRun >= beginMs && startMs <= endMs;
      });
    }

    const treeFilter = params.treeName?.trim();
    if (treeFilter) {
      runs = runs.filter((run) => run.treeName === treeFilter);
    }

    if (params.limit && params.limit > 0) {
      runs = runs.slice(0, params.limit);
    }

    return runs;
  }

  async getRunTrace(params: GetRunTraceParams): Promise<JourneyTrace> {
    const cleanTrackingId = assertSafePathSegment(
      params.trackingId,
      'Tracking ID',
      'INVALID_TRACKING_ID',
    );

    if (params.beginTime || params.endTime) {
      resolveTimeWindow({
        beginTime: params.beginTime,
        endTime: params.endTime,
      });
    }

    const activeSources =
      params.debugSources !== undefined
        ? resolveTenantLogSources(params.debugSources)
        : [...DEFAULT_DEBUG_LOG_SOURCES];
    const activeSourceSet = new Set<string>(activeSources);

    const { authEvents, debugEvents } = getDemoRawLogDataset();
    const filteredDebugEvents = debugEvents.filter(
      (ev) => typeof ev.source === 'string' && activeSourceSet.has(ev.source),
    );
    const trace = reconstructRunTrace(authEvents, filteredDebugEvents, {
      trackingId: cleanTrackingId,
      queriedDebugSources: activeSources,
    });

    if (trace.steps.length === 0) {
      throw new HttpRequestError(404, 'Journey run not found', 'RUN_NOT_FOUND');
    }

    return redactTraceForRole(trace, params.role);
  }
}

/**
 * Returns a role-redacted synthetic `JourneyBundle` for `Demo Sandbox (Synthetic)` (supporting
 * `ComplexLoginJourney` and `MFA_Chooser_SubTree`), or `null` if unknown.
 */
export function getDemoJourney(treeName: string, role: UserRole): JourneyBundle | null {
  const cleanTreeName = assertSafePathSegment(treeName, 'Journey tree name', 'INVALID_TREE_NAME');
  const bundle = getRawDemoJourneyBundle(cleanTreeName);
  if (!bundle) {
    return null;
  }
  return redactJourneyForRole(bundle, role);
}

/**
 * Rejects write, sync, or live-connectivity operations targeting the synthetic
 * `Demo Sandbox (Synthetic)` tenant with `403 DEMO_TENANT_READ_ONLY`.
 */
export function assertNotDemoTenant(idOrName: string): void {
  const normalized = idOrName.trim().toLowerCase();
  if (normalized === DEMO_TENANT_ID || normalized === DEMO_SAFE_TENANT.name.toLowerCase()) {
    throw new HttpAuthError(
      403,
      'Demo Sandbox tenant is synthetic and read-only',
      'DEMO_TENANT_READ_ONLY',
    );
  }
}

/**
 * Returns an ephemeral synthetic `UserSnapshot` (with safe WebAuthn/OATH/Push device metadata)
 * matching `alice`, `alice@example.com`, or `usr-alice-001`, or `null` if unknown.
 */
export function getDemoUserSnapshot(userId: string): UserSnapshot | null {
  const cleanUserId = assertSafePathSegment(userId, 'User ID', 'INVALID_USER_ID');
  if (!ALICE_USER_IDENTIFIERS.has(cleanUserId.toLowerCase())) {
    return null;
  }
  return buildDemoUserSnapshot();
}
