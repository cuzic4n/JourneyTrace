import type { JourneyRunSummary } from '@/lib/logs/provider';

export interface MergeTailedRunsResult {
  runs: JourneyRunSummary[];
  newTrackingIds: string[];
  updatedTrackingIds: string[];
}

function toMs(iso: string | undefined): number {
  if (!iso) return Number.NaN;
  return Date.parse(iso);
}

function mergeTwoRuns(
  existing: JourneyRunSummary,
  incoming: JourneyRunSummary,
): { merged: JourneyRunSummary; changed: boolean } {
  const existingStartMs = toMs(existing.startTime);
  const incomingStartMs = toMs(incoming.startTime);
  const startTime =
    Number.isFinite(existingStartMs) && Number.isFinite(incomingStartMs)
      ? existingStartMs <= incomingStartMs
        ? existing.startTime
        : incoming.startTime
      : Number.isFinite(incomingStartMs)
        ? incoming.startTime
        : existing.startTime;

  const existingEndMs = toMs(existing.endTime);
  const incomingEndMs = toMs(incoming.endTime);
  const incomingIsNewer =
    Number.isFinite(incomingEndMs) &&
    (!Number.isFinite(existingEndMs) || incomingEndMs >= existingEndMs);
  const endTime =
    Number.isFinite(existingEndMs) && Number.isFinite(incomingEndMs)
      ? incomingEndMs >= existingEndMs
        ? incoming.endTime
        : existing.endTime
      : Number.isFinite(incomingEndMs)
        ? incoming.endTime
        : existing.endTime;

  const mergedStartMs = toMs(startTime);
  const mergedEndMs = toMs(endTime);
  const durationMs =
    Number.isFinite(mergedStartMs) && Number.isFinite(mergedEndMs)
      ? Math.max(0, mergedEndMs - mergedStartMs)
      : Math.max(existing.durationMs, incoming.durationMs);

  const txSet = new Set(existing.transactionIds);
  const mergedTxs = [...existing.transactionIds];
  for (const tx of incoming.transactionIds) {
    if (tx && !txSet.has(tx)) {
      txSet.add(tx);
      mergedTxs.push(tx);
    }
  }

  const incomingTerminal = incoming.status === 'success' || incoming.status === 'failure';
  const existingTerminal = existing.status === 'success' || existing.status === 'failure';
  const status = incomingTerminal
    ? incoming.status
    : existingTerminal
      ? existing.status
      : incoming.status;

  const takeIncomingLastNode = incomingIsNewer || (incomingTerminal && !existingTerminal);
  const lastNodeId = takeIncomingLastNode
    ? (incoming.lastNodeId ?? existing.lastNodeId)
    : (existing.lastNodeId ?? incoming.lastNodeId);
  const lastNodeDisplayName = takeIncomingLastNode
    ? (incoming.lastNodeDisplayName ?? existing.lastNodeDisplayName)
    : (existing.lastNodeDisplayName ?? incoming.lastNodeDisplayName);

  const principal = incoming.principal || existing.principal;
  const treeName =
    existing.treeName && existing.treeName !== 'Unknown'
      ? existing.treeName
      : incoming.treeName || existing.treeName;

  const merged: JourneyRunSummary = {
    trackingId: existing.trackingId,
    treeName,
    principal,
    startTime,
    endTime,
    durationMs,
    status,
    lastNodeId: lastNodeId ?? null,
    lastNodeDisplayName: lastNodeDisplayName ?? null,
    transactionIds: mergedTxs,
  };

  const changed =
    merged.startTime !== existing.startTime ||
    merged.endTime !== existing.endTime ||
    merged.durationMs !== existing.durationMs ||
    merged.status !== existing.status ||
    merged.principal !== existing.principal ||
    merged.treeName !== existing.treeName ||
    merged.lastNodeId !== existing.lastNodeId ||
    merged.lastNodeDisplayName !== existing.lastNodeDisplayName ||
    merged.transactionIds.length !== existing.transactionIds.length;

  return { merged, changed };
}

/**
 * Merges newly tailed runs into the existing runs list without discarding prior runs
 * when a tail poll returns an empty or partial delta. Matches existing runs by
 * `trackingId` or overlapping `transactionIds` and sorts newest-first.
 */
export function mergeTailedRuns(
  existing: JourneyRunSummary[],
  incoming: JourneyRunSummary[],
  maxRuns = 100,
): MergeTailedRunsResult {
  if (incoming.length === 0) {
    return {
      runs: existing,
      newTrackingIds: [],
      updatedTrackingIds: [],
    };
  }

  const mergedList = [...existing];
  const newTrackingIds: string[] = [];
  const updatedTrackingIds: string[] = [];

  for (const inc of incoming) {
    const incTxSet = new Set(inc.transactionIds);
    const matchIdx = mergedList.findIndex(
      (cur) =>
        cur.trackingId === inc.trackingId ||
        cur.transactionIds.some((tx) => tx && incTxSet.has(tx)),
    );

    if (matchIdx >= 0) {
      const { merged, changed } = mergeTwoRuns(mergedList[matchIdx]!, inc);
      if (changed) {
        mergedList[matchIdx] = merged;
        if (!updatedTrackingIds.includes(merged.trackingId)) {
          updatedTrackingIds.push(merged.trackingId);
        }
      }
    } else {
      mergedList.push(inc);
      newTrackingIds.push(inc.trackingId);
    }
  }

  if (newTrackingIds.length === 0 && updatedTrackingIds.length === 0) {
    return {
      runs: existing,
      newTrackingIds,
      updatedTrackingIds,
    };
  }

  mergedList.sort((a, b) => {
    const endDiff = (Date.parse(b.endTime) || 0) - (Date.parse(a.endTime) || 0);
    if (endDiff !== 0) return endDiff;
    const startDiff = (Date.parse(b.startTime) || 0) - (Date.parse(a.startTime) || 0);
    if (startDiff !== 0) return startDiff;
    return b.trackingId.localeCompare(a.trackingId);
  });

  return {
    runs: mergedList.slice(0, Math.max(1, maxRuns)),
    newTrackingIds,
    updatedTrackingIds,
  };
}
