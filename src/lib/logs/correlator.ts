import type { UserRole } from '@/db/schema';
import { AIC_FAILURE_NODE_ID, AIC_SUCCESS_NODE_ID } from '@/lib/aic/constants';
import { canViewSensitiveDetails } from '@/lib/auth/rbac';
import type {
  CorrelatedDebugLog,
  JourneyRunStatus,
  JourneyRunSummary,
  JourneyTrace,
  JourneyTraceStep,
} from './provider';
import { isDebugLogSource, type DebugLogSource } from './sources';

export { AIC_FAILURE_NODE_ID, AIC_SUCCESS_NODE_ID };

export type RawAicLogEvent = Record<string, unknown>;

const FAILURE_OUTCOMES = new Set([
  'error',
  'fail',
  'failed',
  'failure',
  'exception',
  'timeout',
  'abort',
]);

const FAILURE_RESULTS = new Set(['FAILED', 'FAILURE', 'ERROR']);
const SUCCESS_RESULTS = new Set(['SUCCESSFUL', 'SUCCESS']);

interface NormalizedAuthEvent {
  seq: number;
  dedupKey: string;
  trackingIds: string[];
  primaryTrackingId: string;
  transactionId: string;
  timestamp: string;
  timestampMs: number;
  eventName: string;
  principal: string | null;
  treeName: string;
  nodeId: string;
  displayName: string;
  nodeType: string;
  nodeOutcome: string | null;
  result: string | null;
  isStarted: boolean;
  isCompleted: boolean;
  isFailure: boolean;
  includeAsStep: boolean;
}

function asRecord(value: unknown): Record<string, unknown> {
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    return value as Record<string, unknown>;
  }
  return {};
}

function pickString(record: Record<string, unknown>, ...keys: string[]): string | null {
  for (const key of keys) {
    const val = record[key];
    if (typeof val === 'string' && val.trim().length > 0) {
      return val.trim();
    }
  }
  return null;
}

function pickOutcomeString(record: Record<string, unknown>, ...keys: string[]): string | null {
  for (const key of keys) {
    const val = record[key];
    if (typeof val === 'string' && val.trim().length > 0) {
      return val.trim();
    }
    if (typeof val === 'boolean') {
      return String(val);
    }
  }
  return null;
}

function normalizeIsoTimestamp(value: unknown): { iso: string; ms: number } {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return { iso: new Date(value).toISOString(), ms: value };
  }
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (trimmed) {
      const parsed = Date.parse(trimmed);
      if (Number.isFinite(parsed)) {
        return { iso: new Date(parsed).toISOString(), ms: parsed };
      }
      return { iso: trimmed, ms: 0 };
    }
  }
  return { iso: '', ms: 0 };
}

function extractTrackingIds(payload: Record<string, unknown>, raw: Record<string, unknown>): string[] {
  const candidates = [payload.trackingIds, raw.trackingIds];
  for (const cand of candidates) {
    if (Array.isArray(cand)) {
      const cleaned = cand
        .filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
        .map((item) => item.trim());
      if (cleaned.length > 0) {
        return cleaned;
      }
    }
  }
  const singular = pickString(payload, 'trackingId') ?? pickString(raw, 'trackingId');
  return singular ? [singular] : [];
}

function extractPrincipal(
  payload: Record<string, unknown>,
  raw: Record<string, unknown>,
  entryInfo: Record<string, unknown>,
): string | null {
  for (const val of [payload.principal, raw.principal, entryInfo.principal]) {
    if (typeof val === 'string' && val.trim().length > 0) {
      return val.trim();
    }
    if (Array.isArray(val)) {
      for (const item of val) {
        if (typeof item === 'string' && item.trim().length > 0) {
          return item.trim();
        }
      }
    }
  }
  return null;
}

function normalizeAuthEvent(
  raw: RawAicLogEvent,
  seq: number,
  fallbackTrackingId?: string,
): NormalizedAuthEvent | null {
  const payload = asRecord(raw.payload);
  const body = Object.keys(payload).length > 0 ? payload : raw;

  const trackingIds = extractTrackingIds(body, raw);
  const primaryTrackingId = trackingIds[0] ?? fallbackTrackingId ?? '';
  if (!primaryTrackingId) {
    return null;
  }

  const entries = Array.isArray(body.entries) ? body.entries : [];
  const firstEntry = entries.length > 0 ? asRecord(entries[0]) : {};
  const entryInfo = asRecord(firstEntry.info);
  const bodyInfo = asRecord(body.info);

  const eventName = (
    pickString(body, 'eventName', 'event') ??
    pickString(raw, 'eventName', 'event') ??
    ''
  ).toUpperCase();

  const isStarted = eventName === 'AM-TREE-LOGIN-STARTED';
  const isCompleted = eventName === 'AM-TREE-LOGIN-COMPLETED';
  const isTreeLifecycle = isStarted || isCompleted;

  const tsRaw = body.timestamp ?? raw.timestamp;
  const { iso: timestamp, ms: timestampMs } = normalizeIsoTimestamp(tsRaw);
  const transactionId =
    pickString(body, 'transactionId', 'txId') ?? pickString(raw, 'transactionId', 'txId') ?? '';
  const principal = extractPrincipal(body, raw, entryInfo);

  const resultRaw =
    pickString(body, 'result', 'status') ??
    pickString(entryInfo, 'result', 'status') ??
    pickString(bodyInfo, 'result', 'status');
  const result = resultRaw ? resultRaw.toUpperCase() : null;

  const treeName =
    pickString(entryInfo, 'treeName') ??
    pickString(bodyInfo, 'treeName') ??
    pickString(body, 'treeName') ??
    (isTreeLifecycle ? pickString(firstEntry, 'moduleId') : null) ??
    'Unknown';

  const rawNodeId =
    pickString(entryInfo, 'nodeId') ??
    pickString(bodyInfo, 'nodeId') ??
    pickString(body, 'nodeId');
  const rawNodeType =
    pickString(entryInfo, 'nodeType') ??
    pickString(bodyInfo, 'nodeType') ??
    pickString(body, 'nodeType') ??
    (!isTreeLifecycle ? pickString(firstEntry, 'moduleId') : null);
  const rawDisplayName =
    pickString(entryInfo, 'displayName') ??
    pickString(bodyInfo, 'displayName') ??
    pickString(body, 'displayName');
  const rawNodeOutcome =
    pickOutcomeString(entryInfo, 'nodeOutcome', 'outcome') ??
    pickOutcomeString(bodyInfo, 'nodeOutcome', 'outcome') ??
    pickOutcomeString(body, 'nodeOutcome', 'outcome');

  const isFailedCompletion = isCompleted && (result === null || FAILURE_RESULTS.has(result));
  const isSucceededCompletion = isCompleted && result !== null && SUCCESS_RESULTS.has(result);

  let nodeId = rawNodeId ?? rawNodeType ?? 'unknown-node';
  let nodeType = rawNodeType ?? 'UnknownNode';
  let displayName = rawDisplayName ?? nodeType;
  let nodeOutcome = rawNodeOutcome;

  if (isCompleted) {
    const isFailed = !isSucceededCompletion && isFailedCompletion;
    nodeId = rawNodeId ?? (isFailed ? AIC_FAILURE_NODE_ID : AIC_SUCCESS_NODE_ID);
    nodeType = rawNodeType ?? (isFailed ? 'Failure' : 'Success');
    displayName = rawDisplayName ?? (isFailed ? 'Failure' : 'Success');
    nodeOutcome = rawNodeOutcome ?? result;
  } else if (isStarted) {
    nodeId = rawNodeId ?? 'startNode';
    nodeType = rawNodeType ?? 'StartNode';
    displayName = rawDisplayName ?? 'Start';
  }

  const failureReason =
    pickString(entryInfo, 'failureReason', 'error') ??
    pickString(bodyInfo, 'failureReason', 'error') ??
    pickString(body, 'failureReason');

  const isFailure =
    nodeId === AIC_FAILURE_NODE_ID ||
    (isCompleted && !isSucceededCompletion && isFailedCompletion) ||
    (result !== null && FAILURE_RESULTS.has(result)) ||
    (nodeOutcome !== null && FAILURE_OUTCOMES.has(nodeOutcome.toLowerCase())) ||
    Boolean(failureReason);

  const eventId = pickString(body, '_id') ?? pickString(raw, '_id');
  const dedupKey = eventId
    ? `id:${eventId}`
    : `${timestamp}|${eventName}|${transactionId}|${nodeId}|${nodeOutcome ?? ''}`;

  const includeAsStep = !isStarted || Boolean(rawNodeId);

  return {
    seq,
    dedupKey,
    trackingIds: trackingIds.length > 0 ? trackingIds : [primaryTrackingId],
    primaryTrackingId,
    transactionId,
    timestamp,
    timestampMs,
    eventName,
    principal,
    treeName,
    nodeId,
    displayName,
    nodeType,
    nodeOutcome,
    result,
    isStarted,
    isCompleted,
    isFailure,
    includeAsStep,
  };
}

function compareAuthEvents(a: NormalizedAuthEvent, b: NormalizedAuthEvent): number {
  if (a.timestampMs !== b.timestampMs) {
    return a.timestampMs - b.timestampMs;
  }
  const rank = (ev: NormalizedAuthEvent) => (ev.isStarted ? -1 : ev.isCompleted ? 1 : 0);
  const rDiff = rank(a) - rank(b);
  if (rDiff !== 0) {
    return rDiff;
  }
  return a.seq - b.seq;
}

function dedupeAndSortAuthEvents(events: NormalizedAuthEvent[]): NormalizedAuthEvent[] {
  const seen = new Set<string>();
  const unique: NormalizedAuthEvent[] = [];
  for (const ev of events) {
    if (!seen.has(ev.dedupKey)) {
      seen.add(ev.dedupKey);
      unique.push(ev);
    }
  }
  return unique.sort(compareAuthEvents);
}

function deriveRunStatus(sortedEvents: NormalizedAuthEvent[]): JourneyRunStatus {
  const completedEvents = sortedEvents.filter((ev) => ev.isCompleted);
  if (completedEvents.length > 0) {
    const lastCompleted = completedEvents[completedEvents.length - 1];
    if (lastCompleted.result && SUCCESS_RESULTS.has(lastCompleted.result)) {
      return 'success';
    }
    if (lastCompleted.result && FAILURE_RESULTS.has(lastCompleted.result)) {
      return 'failure';
    }
    return lastCompleted.isFailure ? 'failure' : 'success';
  }

  if (sortedEvents.some((ev) => ev.nodeId === AIC_FAILURE_NODE_ID)) {
    return 'failure';
  }
  if (sortedEvents.some((ev) => ev.nodeId === AIC_SUCCESS_NODE_ID)) {
    return 'success';
  }

  const nonTreeCompleted = sortedEvents.filter((ev) => ev.eventName === 'AM-LOGIN-COMPLETED');
  if (nonTreeCompleted.length > 0) {
    const lastLoginCompleted = nonTreeCompleted[nonTreeCompleted.length - 1];
    if (lastLoginCompleted.result && SUCCESS_RESULTS.has(lastLoginCompleted.result)) {
      return 'success';
    }
    if (
      (lastLoginCompleted.result && FAILURE_RESULTS.has(lastLoginCompleted.result)) ||
      lastLoginCompleted.isFailure
    ) {
      return 'failure';
    }
  }

  return 'abandoned';
}

function isEmbeddedModuleAuth(ev: NormalizedAuthEvent): boolean {
  return (
    ev.treeName === 'Unknown' &&
    (ev.eventName === 'AM-LOGIN-MODULE-COMPLETED' || ev.eventName === 'AM-LOGIN-COMPLETED')
  );
}

function buildStepsAndSummary(
  trackingId: string,
  sortedEvents: NormalizedAuthEvent[],
): { run: JourneyRunSummary; steps: JourneyTraceStep[]; stepIsCompleted: boolean[] } {
  const treeName =
    sortedEvents.find((ev) => ev.treeName && ev.treeName !== 'Unknown')?.treeName ?? 'Unknown';
  const filtered =
    treeName !== 'Unknown' ? sortedEvents.filter((ev) => !isEmbeddedModuleAuth(ev)) : sortedEvents;
  const effectiveEvents = filtered.length > 0 ? filtered : sortedEvents;

  const startEvent = effectiveEvents[0];
  const endEvent = effectiveEvents[effectiveEvents.length - 1];
  const startTime = startEvent?.timestamp ?? '';
  const endTime = endEvent?.timestamp ?? '';
  const durationMs =
    startEvent && endEvent ? Math.max(0, endEvent.timestampMs - startEvent.timestampMs) : 0;

  const principal =
    effectiveEvents.find((ev) => ev.principal !== null)?.principal ??
    sortedEvents.find((ev) => ev.principal !== null)?.principal ??
    null;
  const status = deriveRunStatus(effectiveEvents);

  const txSeen = new Set<string>();
  const transactionIds: string[] = [];
  for (const ev of sortedEvents) {
    if (ev.transactionId && !txSeen.has(ev.transactionId)) {
      txSeen.add(ev.transactionId);
      transactionIds.push(ev.transactionId);
    }
  }

  const nodeVisitCounts = new Map<string, number>();
  const steps: JourneyTraceStep[] = [];
  const stepIsCompleted: boolean[] = [];
  let prevStepMs: number | null = null;

  for (const ev of effectiveEvents) {
    if (!ev.includeAsStep) {
      continue;
    }

    const loopCount = (nodeVisitCounts.get(ev.nodeId) ?? 0) + 1;
    nodeVisitCounts.set(ev.nodeId, loopCount);

    const durationFromPrevMs =
      prevStepMs === null ? 0 : Math.max(0, ev.timestampMs - prevStepMs);
    prevStepMs = ev.timestampMs;

    steps.push({
      index: steps.length + 1,
      timestamp: ev.timestamp,
      durationFromPrevMs,
      nodeId: ev.nodeId,
      displayName: ev.displayName,
      nodeType: ev.nodeType,
      nodeOutcome: ev.nodeOutcome,
      transactionId: ev.transactionId,
      loopCount,
      isFailure: ev.isFailure,
      debugLogs: [],
    });
    stepIsCompleted.push(ev.isCompleted);
  }

  let lastNodeStep: JourneyTraceStep | undefined;
  if (status === 'failure') {
    const nonTerminalSteps = steps.filter((_, idx) => !stepIsCompleted[idx]);
    const failingNonTerminal = [...nonTerminalSteps].reverse().find((s) => s.isFailure);
    lastNodeStep =
      failingNonTerminal ??
      nonTerminalSteps[nonTerminalSteps.length - 1] ??
      steps[steps.length - 1];
  } else {
    lastNodeStep = steps[steps.length - 1];
  }

  return {
    run: {
      trackingId,
      treeName,
      principal,
      startTime,
      endTime,
      durationMs,
      status,
      lastNodeId: lastNodeStep?.nodeId ?? null,
      lastNodeDisplayName: lastNodeStep?.displayName ?? null,
      transactionIds,
    },
    steps,
    stepIsCompleted,
  };
}

/**
 * Groups `am-authentication` events by overlapping `trackingIds[]` into ordered
 * `JourneyRunSummary` items sorted newest-first. Using connected components prevents
 * mid-journey nodes (e.g., `IncrementLoginCountNode` prepending an `idm-provisioning`
 * trackingId) from splitting a single authentication run into an extra Abandoned entry.
 */
export function summarizeRunsFromAuthEvents(authEvents: RawAicLogEvent[]): JourneyRunSummary[] {
  const normalizedEvents: NormalizedAuthEvent[] = [];
  authEvents.forEach((raw, idx) => {
    const normalized = normalizeAuthEvent(raw, idx);
    if (normalized) {
      normalizedEvents.push(normalized);
    }
  });

  const n = normalizedEvents.length;
  if (n === 0) {
    return [];
  }

  const parent = Array.from({ length: n }, (_, i) => i);

  function find(x: number): number {
    while (parent[x] !== x) {
      parent[x] = parent[parent[x]];
      x = parent[x];
    }
    return x;
  }

  function union(a: number, b: number): void {
    const rA = find(a);
    const rB = find(b);
    if (rA !== rB) {
      parent[rB] = rA;
    }
  }

  const firstIndexByTrackingId = new Map<string, number>();
  for (let i = 0; i < n; i++) {
    for (const tid of normalizedEvents[i].trackingIds) {
      const existing = firstIndexByTrackingId.get(tid);
      if (existing === undefined) {
        firstIndexByTrackingId.set(tid, i);
      } else {
        union(existing, i);
      }
    }
  }

  const components = new Map<number, NormalizedAuthEvent[]>();
  for (let i = 0; i < n; i++) {
    const root = find(i);
    const bucket = components.get(root) ?? [];
    bucket.push(normalizedEvents[i]);
    components.set(root, bucket);
  }

  const summaries: JourneyRunSummary[] = [];
  for (const events of components.values()) {
    const sorted = dedupeAndSortAuthEvents(events);
    const tidCounts = new Map<string, number>();
    const tidFirstOrder = new Map<string, number>();
    let order = 0;
    for (const ev of sorted) {
      for (const tid of ev.trackingIds) {
        tidCounts.set(tid, (tidCounts.get(tid) ?? 0) + 1);
        if (!tidFirstOrder.has(tid)) {
          tidFirstOrder.set(tid, order++);
        }
      }
    }

    let canonicalTrackingId = sorted[0].primaryTrackingId;
    let bestCount = -1;
    let bestOrder = Number.POSITIVE_INFINITY;
    for (const [tid, count] of tidCounts.entries()) {
      const firstOrd = tidFirstOrder.get(tid) ?? Number.POSITIVE_INFINITY;
      if (
        count > bestCount ||
        (count === bestCount && firstOrd < bestOrder) ||
        (count === bestCount && firstOrd === bestOrder && tid < canonicalTrackingId)
      ) {
        canonicalTrackingId = tid;
        bestCount = count;
        bestOrder = firstOrd;
      }
    }

    const { run } = buildStepsAndSummary(canonicalTrackingId, sorted);
    summaries.push(run);
  }

  return summaries.sort((a, b) => {
    const endDiff = (Date.parse(b.endTime) || 0) - (Date.parse(a.endTime) || 0);
    if (endDiff !== 0) {
      return endDiff;
    }
    return (Date.parse(b.startTime) || 0) - (Date.parse(a.startTime) || 0);
  });
}

function extractTxFromPlaintext(text: string): string {
  const bracketTx = /TransactionId\[([^\]]+)\]/i.exec(text);
  if (bracketTx?.[1]) {
    return bracketTx[1].trim();
  }
  const kvTx = /(?:transactionId|txId)\s*[=:]\s*([A-Za-z0-9._/-]+)/i.exec(text);
  if (kvTx?.[1]) {
    return kvTx[1].replace(/[.,;)]+$/, '').trim();
  }
  const bracketId = /\[(tx-[A-Za-z0-9._/-]+|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}(?:-\d+)?(?:\/\d+)*)\]/i.exec(
    text,
  );
  return bracketId?.[1]?.trim() ?? '';
}

function extractLevelFromPlaintext(text: string): string {
  const match = /\b(TRACE|DEBUG|INFO|WARNING|WARN|ERROR|FATAL|SEVERE)\b/i.exec(text);
  if (!match) {
    return 'INFO';
  }
  const upper = match[1].toUpperCase();
  if (upper === 'WARNING') return 'WARN';
  if (upper === 'SEVERE') return 'ERROR';
  return upper;
}

function extractTimestampFromPlaintext(text: string): string {
  const isoMatch =
    /\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})/.exec(text);
  return isoMatch ? isoMatch[0] : '';
}

function matchesStepTransactionId(logTx: string, stepTx: string): boolean {
  if (!logTx || !stepTx) {
    return false;
  }
  return logTx === stepTx || logTx.startsWith(`${stepTx}/`);
}

function parseDebugLogEntry(raw: unknown): CorrelatedDebugLog | null {
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (!trimmed) {
      return null;
    }
    if (trimmed.startsWith('{')) {
      try {
        const parsed = JSON.parse(trimmed) as unknown;
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
          return parseDebugLogEntry({ payload: parsed });
        }
      } catch {
        // Fall through to plaintext parsing
      }
    }
    const ts = extractTimestampFromPlaintext(trimmed);
    return {
      timestamp: ts ? normalizeIsoTimestamp(ts).iso : '',
      level: extractLevelFromPlaintext(trimmed),
      source: 'am-everything',
      transactionId: extractTxFromPlaintext(trimmed),
      message: trimmed,
      rawPayload: raw,
    };
  }

  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return null;
  }

  const record = raw as Record<string, unknown>;
  const outerTimestamp = normalizeIsoTimestamp(record.timestamp).iso;
  const rawOuterSource = pickString(record, 'source');
  const logSource: DebugLogSource | undefined = isDebugLogSource(rawOuterSource)
    ? rawOuterSource
    : undefined;
  const outerSource = rawOuterSource ?? pickString(record, 'logger') ?? 'am-everything';

  if (typeof record.payload === 'string') {
    const trimmedPayload = record.payload.trim();
    if (trimmedPayload.startsWith('{')) {
      try {
        const parsed = JSON.parse(trimmedPayload) as unknown;
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
          const inner = parseDebugLogEntry({
            ...record,
            payload: parsed,
          });
          if (inner) {
            return { ...inner, rawPayload: raw };
          }
        }
      } catch {
        // Treat as plaintext payload
      }
    }

    const innerTs = extractTimestampFromPlaintext(trimmedPayload);
    return {
      timestamp:
        outerTimestamp ||
        (innerTs ? normalizeIsoTimestamp(innerTs).iso : '') ||
        '',
      level: (
        pickString(record, 'level', 'severity') ?? extractLevelFromPlaintext(trimmedPayload)
      ).toUpperCase(),
      source: outerSource,
      ...(logSource ? { logSource } : {}),
      transactionId:
        pickString(record, 'transactionId', 'txId') ?? extractTxFromPlaintext(trimmedPayload),
      message: trimmedPayload,
      rawPayload: raw,
    };
  }

  const payloadObj = asRecord(record.payload);
  const body = Object.keys(payloadObj).length > 0 ? payloadObj : record;
  const contextObj = asRecord(body.context);
  const mdcObj = asRecord(body.mdc);
  const responseObj = asRecord(body.response);
  const responseDetailObj = asRecord(responseObj.detail);
  const bodyDetailObj = asRecord(body.detail);

  const baseMessage =
    pickString(body, 'message', 'msg') ?? pickString(record, 'message', 'msg') ?? '';
  const exceptionText =
    pickString(body, 'exception', 'stackTrace') ??
    pickString(record, 'exception', 'stackTrace') ??
    pickString(responseDetailObj, 'exception') ??
    '';

  const statusCode =
    typeof responseObj.statusCode === 'number'
      ? responseObj.statusCode
      : typeof body.statusCode === 'number'
        ? body.statusCode
        : null;
  const statusText = (
    pickString(responseObj, 'status') ??
    pickString(body, 'status') ??
    ''
  ).toUpperCase();
  const explicitLevel = pickString(body, 'level', 'severity') ?? pickString(record, 'level', 'severity');
  const inferredStatusFailure =
    statusText === 'FAILED' ||
    statusText === 'FAILURE' ||
    statusText === 'ERROR' ||
    (statusCode !== null && statusCode >= 400);

  const level = (
    explicitLevel ??
    (inferredStatusFailure
      ? 'ERROR'
      : baseMessage || exceptionText
        ? extractLevelFromPlaintext(baseMessage || exceptionText)
        : 'INFO')
  ).toUpperCase();

  const payloadSource = pickString(body, 'source');
  const resolvedLogSource: DebugLogSource | undefined =
    logSource ?? (isDebugLogSource(payloadSource) ? payloadSource : undefined);
  const source =
    pickString(body, 'logger', 'source', 'component') ?? outerSource;

  let message = baseMessage;
  if (!message) {
    const idmOperation =
      pickString(body, 'operation', 'action') ?? pickString(asRecord(body.request), 'operation');
    const idmObjectId =
      pickString(body, 'objectId', 'resourceName') ??
      pickString(asRecord(body.request), 'resourceName');
    const idmDetailMessage =
      pickString(responseDetailObj, 'message', 'reason', 'error') ??
      pickString(bodyDetailObj, 'message', 'reason', 'error');
    if (idmOperation || idmObjectId || idmDetailMessage || statusCode !== null) {
      const targetPart = [idmOperation, idmObjectId].filter(Boolean).join(' ');
      const statusPart = [statusCode !== null ? String(statusCode) : null, statusText || null]
        .filter(Boolean)
        .join(' ');
      const prefix = targetPart
        ? `IDM ${targetPart}${statusPart ? ` (${statusPart})` : ''}`
        : `IDM${statusPart ? ` (${statusPart})` : ''}`;
      message = idmDetailMessage ? `${prefix}: ${idmDetailMessage}` : prefix;
    }
  }
  if (exceptionText && !message.includes(exceptionText)) {
    message = message ? `${message}\n${exceptionText}` : exceptionText;
  }
  if (!message) {
    message =
      pickString(body, 'eventName', 'reason', 'error_description', 'error') ??
      `${level} event from ${source}`;
  }

  const transactionId =
    pickString(body, 'transactionId', 'txId') ??
    pickString(contextObj, 'transactionId', 'txId') ??
    pickString(mdcObj, 'transactionId', 'txId') ??
    pickString(record, 'transactionId', 'txId') ??
    extractTxFromPlaintext(message);

  const timestamp =
    normalizeIsoTimestamp(body.timestamp).iso ||
    outerTimestamp ||
    normalizeIsoTimestamp(extractTimestampFromPlaintext(message)).iso;

  return {
    timestamp,
    level,
    source,
    ...(resolvedLogSource ? { logSource: resolvedLogSource } : {}),
    transactionId,
    message,
    rawPayload: raw,
  };
}

function attachDebugLogsToSteps(
  steps: JourneyTraceStep[],
  stepIsCompleted: boolean[],
  debugEvents: RawAicLogEvent[],
): void {
  if (steps.length === 0 || debugEvents.length === 0) {
    return;
  }

  const seenLogKeys = new Set<string>();
  const parsedLogs: CorrelatedDebugLog[] = [];
  for (const raw of debugEvents) {
    const parsed = parseDebugLogEntry(raw);
    if (!parsed || !parsed.transactionId) {
      continue;
    }
    const dedupKey = `${parsed.timestamp}|${parsed.level}|${parsed.logSource ?? parsed.source}|${parsed.transactionId}|${parsed.message}`;
    if (seenLogKeys.has(dedupKey)) {
      continue;
    }
    seenLogKeys.add(dedupKey);
    parsedLogs.push(parsed);
  }

  parsedLogs.sort((a, b) => {
    const msA = a.timestamp ? Date.parse(a.timestamp) || 0 : 0;
    const msB = b.timestamp ? Date.parse(b.timestamp) || 0 : 0;
    return msA - msB;
  });

  for (const log of parsedLogs) {
    const exactIndices: number[] = [];
    const prefixIndices: number[] = [];
    for (let i = 0; i < steps.length; i++) {
      if (steps[i].transactionId === log.transactionId) {
        exactIndices.push(i);
      } else if (matchesStepTransactionId(log.transactionId, steps[i].transactionId)) {
        prefixIndices.push(i);
      }
    }
    const candidateIndices = exactIndices.length > 0 ? exactIndices : prefixIndices;
    if (candidateIndices.length === 0) {
      continue;
    }

    const nonTerminalIndices = candidateIndices.filter((i) => !stepIsCompleted[i]);
    const pool = nonTerminalIndices.length > 0 ? nonTerminalIndices : candidateIndices;

    let targetIndex = pool[pool.length - 1];
    const logMs = log.timestamp ? Date.parse(log.timestamp) : Number.NaN;
    if (Number.isFinite(logMs)) {
      const firstAtOrAfter = pool.find((idx) => {
        const stepMs = Date.parse(steps[idx].timestamp);
        return Number.isFinite(stepMs) && stepMs >= logMs;
      });
      if (firstAtOrAfter !== undefined) {
        targetIndex = firstAtOrAfter;
      }
    }

    steps[targetIndex].debugLogs.push(log);
  }
}

/**
 * Reconstructs an ordered `JourneyTrace` from `am-authentication` and correlated debug log events
 * (`am-everything`, `idm-everything`, etc.) sharing one `trackingId`, stitching multi-`transactionId`
 * steps and pre-username nodes.
 */
export function reconstructRunTrace(
  authEvents: RawAicLogEvent[],
  debugEvents: RawAicLogEvent[] = [],
  options?: { trackingId?: string; role?: UserRole; queriedDebugSources?: DebugLogSource[] },
): JourneyTrace {
  const requestedTrackingId = options?.trackingId?.trim();
  const normalizedAll = authEvents
    .map((raw, idx) => normalizeAuthEvent(raw, idx, requestedTrackingId))
    .filter((ev): ev is NormalizedAuthEvent => ev !== null);

  const targetTrackingId =
    requestedTrackingId || normalizedAll[0]?.primaryTrackingId || '';

  const matchingEvents = normalizedAll.filter(
    (ev) =>
      ev.primaryTrackingId === targetTrackingId ||
      ev.trackingIds.includes(targetTrackingId),
  );

  const sorted = dedupeAndSortAuthEvents(matchingEvents);
  const { run, steps, stepIsCompleted } = buildStepsAndSummary(targetTrackingId, sorted);

  attachDebugLogsToSteps(steps, stepIsCompleted, debugEvents);

  const trace: JourneyTrace = {
    run,
    steps,
    redactedForRole: options?.role ?? 'iam_engineer',
    ...(options?.queriedDebugSources
      ? { queriedDebugSources: [...options.queriedDebugSources] }
      : {}),
  };

  return options?.role ? redactTraceForRole(trace, options.role) : trace;
}

const STACK_TRACE_INDICATORS = [
  /^\s*at\s+/m,
  /^\s*Caused by:\s+/im,
  /^\s*\.\.\.\s*\d+\s+more\s*$/im,
  /\([^\s)]+\.(?:java|js|groovy|kt|scala):\d+(?::\d+)?\)/,
  /\bin\s+<eval>\s+at\s+line\s+number\s+\d+/i,
  /\bfor class:\s*Script\d+/i,
  /(?:javax\.script\.ScriptException|groovy\.lang\.|org\.forgerock\.|com\.sun\.identity\.|jdk\.nashorn\.|com\.oracle\.truffle\.)/,
];

const EMBEDDED_JSON_PAYLOAD_RE =
  /(\{\s*(?:["'{}\[]|[A-Za-z0-9_.$]+\s*[=:]|$)|\[\s*(?:\{|\[|"|'|\]|$|(?:true|false|null|-?\d+(?:\.\d+)?)\s*(?:,|\]|$)))[\s\S]*$/;

function sanitizeDebugMessageForTier2(message: string): string {
  const normalized = message.replace(/\r\n/g, '\n');
  const trimmed = normalized.trim();
  if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
    return 'Structured debug event [Raw payload redacted for Tier-2 support]';
  }

  const withoutEmbeddedJson = normalized.replace(
    EMBEDDED_JSON_PAYLOAD_RE,
    '[redacted raw payload]',
  );
  const hasStackTrace = STACK_TRACE_INDICATORS.some((re) => re.test(withoutEmbeddedJson));

  if (!hasStackTrace) {
    return withoutEmbeddedJson;
  }

  const lines = withoutEmbeddedJson
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean);

  let safeSummary = '';
  for (const line of lines) {
    if (
      /^at\s+/i.test(line) ||
      /^Caused by:/i.test(line) ||
      /^\.\.\.\s*\d+\s+more$/i.test(line) ||
      /^Suppressed:/i.test(line)
    ) {
      continue;
    }

    // Extract clean message after ForgeRock plaintext log prefix if present
    const amPrefixMatch =
      /TransactionId\[[^\]]+\]\s+(?:TRACE|DEBUG|INFO|WARNING|WARN|ERROR|FATAL|SEVERE):\s*(.+)$/i.exec(
        line,
      );
    let candidate = amPrefixMatch ? amPrefixMatch[1] : line;

    // Strip internal package paths and <eval> line numbers
    candidate = candidate
      .replace(/(?:org\.forgerock|com\.sun\.identity|javax\.script|groovy\.lang|java\.lang|java\.io|java\.net|jdk\.nashorn|com\.oracle\.truffle)\.[A-Za-z0-9_.$]+(?:Exception|Error)?:\s*/g, '')
      .replace(/(?:org\.forgerock|com\.sun\.identity|javax\.script|groovy\.lang|java\.lang|java\.io|java\.net|jdk\.nashorn|com\.oracle\.truffle)\.[A-Za-z0-9_.$]+/g, '')
      .replace(/\s+in\s+<eval>\s+at\s+line\s+number\s+\d+/gi, '')
      .replace(/\s+for class:\s*Script\d+/gi, '')
      .replace(/\([^\s)]+\.(?:java|js|groovy|kt|scala):\d+(?::\d+)?\)/g, '')
      .trim();

    if (candidate) {
      safeSummary = candidate.slice(0, 200);
      break;
    }
  }

  if (safeSummary) {
    return `${safeSummary} [Internal stack trace redacted for Tier-2 support]`;
  }
  return 'Internal execution error [Stack trace redacted for Tier-2 support]';
}

/**
 * Enforces RBAC trace redaction: strips `rawPayload` from every `debugLogs` entry and
 * replaces internal stack traces with safe summaries when `role === 'tier2_support'`.
 */
export function redactTraceForRole(trace: JourneyTrace, role: UserRole): JourneyTrace {
  if (canViewSensitiveDetails(role)) {
    return {
      ...trace,
      redactedForRole: role,
    };
  }

  return {
    run: {
      ...trace.run,
      transactionIds: [...trace.run.transactionIds],
    },
    steps: trace.steps.map((step) => ({
      ...step,
      debugLogs: step.debugLogs.map((log) => ({
        timestamp: log.timestamp,
        level: log.level,
        source: log.source,
        ...(log.logSource ? { logSource: log.logSource } : {}),
        transactionId: log.transactionId,
        message: sanitizeDebugMessageForTier2(log.message),
      })),
    })),
    redactedForRole: role,
    ...(trace.queriedDebugSources
      ? { queriedDebugSources: [...trace.queriedDebugSources] }
      : {}),
  };
}
