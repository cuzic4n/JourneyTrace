import type { MfaFactorType, SafeMfaDevice, UserSnapshot } from '@/lib/aic/users';
import type { JourneyRunStatus, JourneyTrace, JourneyTraceStep } from '@/lib/logs/provider';

export const MFA_FACTOR_LABELS: Record<MfaFactorType, string> = {
  webauthn: 'WebAuthn / Passkey',
  oath: 'OATH TOTP',
  push: 'PingOne Push',
  bound: 'Bound Device',
};

export type MfaNodeKind = 'auth' | 'registration';
export type MfaStepStatus = 'succeeded' | 'failed' | 'neutral';
export type DeviceMatchConfidence = 'exact_log' | 'timestamp_factor' | 'factor_only';
export type DeviceMatchAction = 'used' | 'registered' | 'failed';

export interface RunMfaActivityItem {
  factor: MfaFactorType;
  kind: MfaNodeKind;
  status: MfaStepStatus;
  stepArrayIndex: number;
  stepNumber: number;
  displayName: string;
  nodeType: string;
  nodeOutcome: string | null;
  enrolledDeviceCount: number;
  missingEnrollment: boolean;
}

export interface MissingMfaFactorWarning {
  factor: MfaFactorType;
  stepArrayIndex: number;
  stepNumber: number;
  displayName: string;
  nodeOutcome: string | null;
}

export interface DeviceRunMatch {
  confidence: DeviceMatchConfidence;
  action: DeviceMatchAction;
  badgeLabel: string;
  detail: string;
  stepArrayIndex: number;
  stepNumber: number;
  stepDisplayName: string;
  ambiguousMultipleDevices: boolean;
}

export interface MfaTraceCorrelation {
  appliesToSnapshot: boolean;
  mismatchReason: 'no_trace' | 'different_user' | null;
  runTreeName: string | null;
  runTrackingId: string | null;
  runPrincipal: string | null;
  runStatus: JourneyRunStatus | null;
  mfaSteps: RunMfaActivityItem[];
  missingFactors: MissingMfaFactorWarning[];
  deviceMatches: Record<string, DeviceRunMatch>;
}

const TIMESTAMP_SKEW_MS = 10_000;

const FAILED_OUTCOMES = new Set([
  'false',
  'failure',
  'failed',
  'error',
  'denied',
  'rejected',
  'timeout',
  'timedout',
  'timed_out',
  'expired',
  'cancelled',
  'canceled',
  'unsupported',
  'not_registered',
  'not registered',
  'no_devices',
  'no devices',
  'locked',
  'aborted',
  'abort',
  'exceeded',
  'invalid',
]);

const SUCCEEDED_OUTCOMES = new Set([
  'true',
  'success',
  'succeeded',
  'outcome',
  'sent',
  'registered',
  'verified',
  'approved',
  'done',
  'ok',
]);

export function deviceMatchKey(device: Pick<SafeMfaDevice, 'factor' | 'id'>): string {
  return `${device.factor}:${device.id}`;
}

export function classifyMfaNodeType(
  nodeType: string,
): { factor: MfaFactorType; kind: MfaNodeKind } | null {
  const t = nodeType.trim();
  if (!t) return null;

  if (/webauthn/i.test(t)) {
    return {
      factor: 'webauthn',
      kind: /registration|storage/i.test(t) ? 'registration' : 'auth',
    };
  }

  if (/^push(registration|authentication|sender|wait|result|notification|device)/i.test(t)) {
    return {
      factor: 'push',
      kind: /registration/i.test(t) ? 'registration' : 'auth',
    };
  }

  if (/^oath/i.test(t)) {
    return {
      factor: 'oath',
      kind: /registration/i.test(t) ? 'registration' : 'auth',
    };
  }

  if (/^device(binding|signing|tampering)/i.test(t)) {
    return {
      factor: 'bound',
      kind: /binding/i.test(t) ? 'registration' : 'auth',
    };
  }

  return null;
}

export function classifyMfaStepStatus(step: JourneyTraceStep): MfaStepStatus {
  if (step.isFailure) return 'failed';
  const normalized = step.nodeOutcome?.trim().toLowerCase() ?? '';
  if (!normalized) return 'neutral';
  if (FAILED_OUTCOMES.has(normalized)) return 'failed';
  if (SUCCEEDED_OUTCOMES.has(normalized)) return 'succeeded';
  return 'neutral';
}

export function doesSnapshotMatchTracePrincipal(
  snapshot: UserSnapshot,
  principal: string | null,
): boolean {
  const cleanPrincipal = principal?.trim().toLowerCase();
  if (!cleanPrincipal) return false;

  const candidates = [snapshot.userName, snapshot.mail, snapshot.id]
    .map((val) => val?.trim().toLowerCase())
    .filter((val): val is string => Boolean(val && val.length > 0));

  return candidates.includes(cleanPrincipal);
}

interface DeviceLogMention {
  stepArrayIndex: number;
  stepNumber: number;
  displayName: string;
}

function safePayloadIncludes(rawPayload: unknown, needleLower: string): boolean {
  if (rawPayload === undefined || rawPayload === null) return false;
  if (typeof rawPayload === 'string') {
    return rawPayload.toLowerCase().includes(needleLower);
  }
  try {
    return JSON.stringify(rawPayload).toLowerCase().includes(needleLower);
  } catch {
    return false;
  }
}

export function findDeviceIdMentionInTrace(
  steps: JourneyTraceStep[],
  deviceId: string,
): DeviceLogMention | null {
  const trimmed = deviceId.trim();
  if (trimmed.length < 6 || /-unknown$/i.test(trimmed)) {
    return null;
  }
  const needle = trimmed.toLowerCase();

  let fallbackMatch: DeviceLogMention | null = null;

  for (let i = 0; i < steps.length; i += 1) {
    const step = steps[i]!;
    const matched = step.debugLogs.some(
      (log) =>
        log.message.toLowerCase().includes(needle) ||
        safePayloadIncludes(log.rawPayload, needle),
    );
    if (!matched) continue;

    const mention: DeviceLogMention = {
      stepArrayIndex: i,
      stepNumber: step.index,
      displayName: step.displayName,
    };

    if (classifyMfaNodeType(step.nodeType) !== null) {
      return mention;
    }

    if (!fallbackMatch) {
      fallbackMatch = mention;
    }
  }

  return fallbackMatch;
}

function resolveRunTimeWindow(trace: JourneyTrace): { startMs: number; endMs: number } | null {
  let startMs = Date.parse(trace.run.startTime);
  let endMs = Date.parse(trace.run.endTime);

  if (!Number.isFinite(startMs) || !Number.isFinite(endMs)) {
    const stepTimes = trace.steps
      .map((s) => Date.parse(s.timestamp))
      .filter((ms) => Number.isFinite(ms));
    if (stepTimes.length === 0) return null;
    startMs = Math.min(...stepTimes);
    endMs = Math.max(...stepTimes);
  }

  if (endMs < startMs) {
    const tmp = startMs;
    startMs = endMs;
    endMs = tmp;
  }

  return { startMs, endMs };
}

function isWithinRunWindow(
  isoTs: string | null,
  window: { startMs: number; endMs: number } | null,
): boolean {
  if (!isoTs || !window) return false;
  const parsed = Date.parse(isoTs);
  return (
    Number.isFinite(parsed) &&
    parsed >= window.startMs - TIMESTAMP_SKEW_MS &&
    parsed <= window.endMs + TIMESTAMP_SKEW_MS
  );
}

function pickFactorSummary(items: RunMfaActivityItem[]): {
  representative: RunMfaActivityItem;
  hasRegistration: boolean;
  hasAuth: boolean;
} {
  let lastFailed: RunMfaActivityItem | null = null;
  let hasRegistration = false;
  let hasAuth = false;

  for (const item of items) {
    if (item.kind === 'registration') hasRegistration = true;
    else hasAuth = true;
    if (item.status === 'failed') {
      lastFailed = item;
    }
  }

  return {
    representative: lastFailed ?? items[items.length - 1]!,
    hasRegistration,
    hasAuth,
  };
}

export function correlateUserMfaWithTrace(
  trace: JourneyTrace | null,
  snapshot: UserSnapshot,
): MfaTraceCorrelation {
  if (!trace) {
    return {
      appliesToSnapshot: false,
      mismatchReason: 'no_trace',
      runTreeName: null,
      runTrackingId: null,
      runPrincipal: null,
      runStatus: null,
      mfaSteps: [],
      missingFactors: [],
      deviceMatches: {},
    };
  }

  if (!doesSnapshotMatchTracePrincipal(snapshot, trace.run.principal)) {
    return {
      appliesToSnapshot: false,
      mismatchReason: 'different_user',
      runTreeName: trace.run.treeName,
      runTrackingId: trace.run.trackingId,
      runPrincipal: trace.run.principal,
      runStatus: trace.run.status,
      mfaSteps: [],
      missingFactors: [],
      deviceMatches: {},
    };
  }

  const countByFactor: Record<MfaFactorType, number> = {
    webauthn: 0,
    oath: 0,
    push: 0,
    bound: 0,
  };
  for (const device of snapshot.devices) {
    countByFactor[device.factor] += 1;
  }

  const mfaSteps: RunMfaActivityItem[] = [];
  const itemsByFactor = new Map<MfaFactorType, RunMfaActivityItem[]>();

  for (let i = 0; i < trace.steps.length; i += 1) {
    const step = trace.steps[i]!;
    const classified = classifyMfaNodeType(step.nodeType);
    if (!classified) continue;

    const enrolledDeviceCount = countByFactor[classified.factor];
    const item: RunMfaActivityItem = {
      factor: classified.factor,
      kind: classified.kind,
      status: classifyMfaStepStatus(step),
      stepArrayIndex: i,
      stepNumber: step.index,
      displayName: step.displayName,
      nodeType: step.nodeType,
      nodeOutcome: step.nodeOutcome,
      enrolledDeviceCount,
      missingEnrollment: enrolledDeviceCount === 0,
    };
    mfaSteps.push(item);

    const list = itemsByFactor.get(classified.factor);
    if (list) {
      list.push(item);
    } else {
      itemsByFactor.set(classified.factor, [item]);
    }
  }

  const missingFactors: MissingMfaFactorWarning[] = [];
  for (const [factor, items] of itemsByFactor.entries()) {
    if (countByFactor[factor] > 0) continue;
    const chosen = items.find((it) => it.status === 'failed') ?? items[0]!;
    missingFactors.push({
      factor,
      stepArrayIndex: chosen.stepArrayIndex,
      stepNumber: chosen.stepNumber,
      displayName: chosen.displayName,
      nodeOutcome: chosen.nodeOutcome,
    });
  }

  const runWindow = resolveRunTimeWindow(trace);
  const deviceMatches: Record<string, DeviceRunMatch> = {};
  const resolvedFactors = new Set<MfaFactorType>();

  // Pass 1: Conclusive matches (Tier 1 exact log UUID, Tier 2 timestamp + factor)
  for (const device of snapshot.devices) {
    const key = deviceMatchKey(device);
    const factorItems = itemsByFactor.get(device.factor);
    const factorSummary = factorItems ? pickFactorSummary(factorItems) : null;
    const ambiguousMultipleDevices = countByFactor[device.factor] > 1;

    const logMention = findDeviceIdMentionInTrace(trace.steps, device.id);
    if (logMention) {
      let action: DeviceMatchAction = 'used';
      if (factorSummary?.representative.status === 'failed') {
        action = 'failed';
      } else if (
        factorSummary &&
        factorSummary.hasRegistration &&
        (!factorSummary.hasAuth || isWithinRunWindow(device.createdAt, runWindow))
      ) {
        action = 'registered';
      }

      const badgeLabel =
        action === 'failed'
          ? 'Failed in this run'
          : action === 'registered'
            ? 'Registered in this run'
            : 'Used in this run';

      const rep = factorSummary?.representative;
      const failedAtDifferentStep =
        action === 'failed' && rep && rep.stepArrayIndex !== logMention.stepArrayIndex;

      const detail = failedAtDifferentStep
        ? `Device ID in Step #${logMention.stepNumber} · failed at Step #${rep.stepNumber}`
        : `Device ID matched in logs (Step #${logMention.stepNumber})`;

      const targetStep = failedAtDifferentStep && rep ? rep : null;
      deviceMatches[key] = {
        confidence: 'exact_log',
        action,
        badgeLabel,
        detail,
        stepArrayIndex: targetStep ? targetStep.stepArrayIndex : logMention.stepArrayIndex,
        stepNumber: targetStep ? targetStep.stepNumber : logMention.stepNumber,
        stepDisplayName: targetStep ? targetStep.displayName : logMention.displayName,
        ambiguousMultipleDevices,
      };
      resolvedFactors.add(device.factor);
      continue;
    }

    if (!factorSummary) continue;

    const { representative, hasRegistration } = factorSummary;
    if (hasRegistration && isWithinRunWindow(device.createdAt, runWindow)) {
      deviceMatches[key] = {
        confidence: 'timestamp_factor',
        action: 'registered',
        badgeLabel: 'Registered in this run',
        detail: `Created during run window · Step #${representative.stepNumber}`,
        stepArrayIndex: representative.stepArrayIndex,
        stepNumber: representative.stepNumber,
        stepDisplayName: representative.displayName,
        ambiguousMultipleDevices,
      };
      resolvedFactors.add(device.factor);
      continue;
    }

    if (isWithinRunWindow(device.lastUsedAt, runWindow)) {
      const action: DeviceMatchAction =
        representative.status === 'failed' ? 'failed' : 'used';
      deviceMatches[key] = {
        confidence: 'timestamp_factor',
        action,
        badgeLabel: action === 'failed' ? 'Failed in this run' : 'Used in this run',
        detail: `Last-used timestamp matches run · Step #${representative.stepNumber}`,
        stepArrayIndex: representative.stepArrayIndex,
        stepNumber: representative.stepNumber,
        stepDisplayName: representative.displayName,
        ambiguousMultipleDevices,
      };
      resolvedFactors.add(device.factor);
    }
  }

  // Pass 2: Tier 3 factor-only fallback for unresolved factors
  for (const device of snapshot.devices) {
    const key = deviceMatchKey(device);
    if (deviceMatches[key]) continue;
    if (resolvedFactors.has(device.factor)) continue;

    const factorItems = itemsByFactor.get(device.factor);
    if (!factorItems || factorItems.length === 0) continue;

    const { representative, hasRegistration, hasAuth } = pickFactorSummary(factorItems);
    const ambiguousMultipleDevices = countByFactor[device.factor] > 1;
    const action: DeviceMatchAction =
      representative.status === 'failed'
        ? 'failed'
        : hasRegistration && !hasAuth
          ? 'registered'
          : 'used';

    const badgeLabel =
      action === 'failed'
        ? 'Factor failed in run'
        : action === 'registered'
          ? 'Factor registered in run'
          : 'Factor used in run';

    const detail = ambiguousMultipleDevices
      ? 'Factor matched (multiple devices — device ID not in logs)'
      : `Only enrolled device for this factor · Step #${representative.stepNumber}`;

    deviceMatches[key] = {
      confidence: 'factor_only',
      action,
      badgeLabel,
      detail,
      stepArrayIndex: representative.stepArrayIndex,
      stepNumber: representative.stepNumber,
      stepDisplayName: representative.displayName,
      ambiguousMultipleDevices,
    };
  }

  return {
    appliesToSnapshot: true,
    mismatchReason: null,
    runTreeName: trace.run.treeName,
    runTrackingId: trace.run.trackingId,
    runPrincipal: trace.run.principal,
    runStatus: trace.run.status,
    mfaSteps,
    missingFactors,
    deviceMatches,
  };
}
