export type ActivityStatus = 'running' | 'success' | 'warning' | 'error';

export interface ActivityStepItem {
  id: string;
  label: string;
  detail?: string;
  status: ActivityStatus;
  durationMs?: number;
  httpStatus?: number | null;
}

export interface ActivityLogEntry {
  id: string;
  startedAtMs: number;
  timestamp: string;
  tenantName: string;
  title: string;
  detail?: string;
  status: ActivityStatus;
  durationMs?: number;
  httpStatus?: number | null;
  code?: string;
  steps: ActivityStepItem[];
}

export interface ApiFailureSummary {
  status: 'warning' | 'error';
  isAsleep: boolean;
  headline: string;
  detail: string;
  displayHttpStatus: number | null;
}

const ASLEEP_HTTP_STATUSES = new Set([502, 503, 504]);

/**
 * Distinguishes sleeping/unreachable tenant gateway failures (`TENANT_ASLEEP`, or uncoded
 * 502/503/504 responses) from authenticated PingOne AIC errors (`AIC_AUTH_ERROR`,
 * `AIC_API_ERROR`, `TENANT_PAUSED`) so engineers see accurate diagnostics.
 */
export function isAsleepApiFailure(httpStatus: number, code?: string): boolean {
  if (code === 'TENANT_ASLEEP') {
    return true;
  }
  if (!code && ASLEEP_HTTP_STATUSES.has(httpStatus)) {
    return true;
  }
  return false;
}

/**
 * Maps an API error payload + HTTP status into an actionable engineer-facing failure summary.
 */
export function describeApiFailure(params: {
  httpStatus: number;
  error?: string;
  code?: string;
  upstreamStatus?: number | null;
  fqdn?: string;
}): ApiFailureSummary {
  const { httpStatus, error, code, upstreamStatus, fqdn } = params;
  const displayHttpStatus = upstreamStatus ?? httpStatus;

  if (isAsleepApiFailure(httpStatus, code)) {
    const targetHost = fqdn ? ` (${fqdn})` : '';
    const detailText =
      error?.trim() ||
      `Tenant${targetHost} returned HTTP ${displayHttpStatus} and appears asleep, unreachable, or warming up (~20 min after spin-up).`;
    return {
      status: 'warning',
      isAsleep: true,
      headline: `Tenant appears asleep, unreachable, or warming up (~20m)`,
      detail: detailText,
      displayHttpStatus,
    };
  }

  if (code === 'TENANT_PAUSED' || httpStatus === 409) {
    return {
      status: 'error',
      isAsleep: false,
      headline: 'Tenant is paused',
      detail:
        error?.trim() ||
        'Enable "Tenant Active" in Settings to run live PingOne AIC queries.',
      displayHttpStatus: httpStatus,
    };
  }

  if (code === 'AIC_AUTH_ERROR') {
    const upstreamLabel = upstreamStatus ?? httpStatus;
    return {
      status: 'error',
      isAsleep: false,
      headline: `PingOne AIC rejected credentials (HTTP ${upstreamLabel})`,
      detail: `${error?.trim() || 'Authentication failed.'} Verify Log API key/secret or Service Account JWK in Tenant Settings.`,
      displayHttpStatus: upstreamLabel,
    };
  }

  if (code === 'MISSING_LOG_CREDENTIALS') {
    return {
      status: 'error',
      isAsleep: false,
      headline: 'Log API credentials missing',
      detail:
        error?.trim() ||
        'Configure Log API Key and Log API Secret for this tenant in Settings.',
      displayHttpStatus: httpStatus,
    };
  }

  return {
    status: 'error',
    isAsleep: false,
    headline: error?.trim() || `PingOne AIC request failed (HTTP ${displayHttpStatus})`,
    detail: error?.trim() || `Request failed with HTTP ${displayHttpStatus}.`,
    displayHttpStatus,
  };
}

/** Formats millisecond durations cleanly for telemetry badges (`420ms` or `1.8s`). */
export function formatElapsedMs(ms: number): string {
  if (!Number.isFinite(ms) || ms < 0) {
    return '0ms';
  }
  if (ms < 1000) {
    return `${Math.round(ms)}ms`;
  }
  return `${(ms / 1000).toFixed(1)}s`;
}

export function prependActivityEntry(
  entries: ActivityLogEntry[],
  next: ActivityLogEntry,
  max = 12,
): ActivityLogEntry[] {
  return [next, ...entries].slice(0, max);
}

export function updateActivityEntry(
  entries: ActivityLogEntry[],
  id: string,
  updater: (entry: ActivityLogEntry) => ActivityLogEntry,
): ActivityLogEntry[] {
  return entries.map((entry) => (entry.id === id ? updater(entry) : entry));
}
