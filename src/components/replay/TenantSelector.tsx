'use client';

import { useState } from 'react';
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  Clock,
  FlaskConical,
  Info,
  Lock,
  Moon,
  PauseCircle,
  RefreshCw,
  SlidersHorizontal,
} from 'lucide-react';
import { DEMO_SCHEDULE_STATUS, DEMO_TENANT_ID } from '@/lib/aic/constants';
import {
  ALLOWED_DEBUG_LOG_SOURCES,
  DEBUG_LOG_SOURCE_CATEGORY_LABELS,
  DEBUG_LOG_SOURCE_OPTIONS,
  DEFAULT_DEBUG_LOG_SOURCES,
  getLogSourceCategory,
  resolveTenantLogSources,
  type DebugLogSource,
  type DebugLogSourceCategory,
} from '@/lib/logs/sources';
import type { SerializedTenant } from '@/lib/tenants/client-actions';
import {
  evaluateTenantSchedule,
  type TenantScheduleEvaluation,
} from '@/lib/tenants/schedule';

export interface TenantAsleepBannerState {
  message: string;
  httpStatus?: number | null;
  retryLabel?: string;
  onRetry?: () => void;
}

export interface TenantTestActivityEvent {
  phase: 'start' | 'done';
  status?: 'success' | 'warning' | 'error';
  message: string;
  httpStatus?: number | null;
  latencyMs?: number;
}

interface TenantSelectorProps {
  tenants: SerializedTenant[];
  selectedTenantId: string;
  onSelectTenant: (tenantId: string) => void;
  activeRealm?: string;
  onSelectRealm?: (realm: string) => void;
  activeDebugSources?: DebugLogSource[];
  onToggleDebugSource?: (source: DebugLogSource) => void;
  onTestActivity?: (event: TenantTestActivityEvent) => void;
  asleepError: TenantAsleepBannerState | null;
  onDismissAsleepError?: () => void;
  onSwitchToDemo?: () => void;
}

interface TestFeedback {
  status: 'reachable' | 'asleep_or_warming' | 'error';
  message: string;
  latencyMs?: number;
  httpStatus?: number | null;
}

export function ScheduleStatusBadge({ evaluation }: { evaluation: TenantScheduleEvaluation }) {
  const styles: Record<TenantScheduleEvaluation['status'], string> = {
    active:
      'border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-900/70 dark:bg-emerald-950/60 dark:text-emerald-300',
    warming_up:
      'border-amber-200 bg-amber-50 text-amber-800 dark:border-amber-900/70 dark:bg-amber-950/60 dark:text-amber-300',
    scheduled_asleep:
      'border-slate-300 bg-slate-100 text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300',
    paused:
      'border-rose-200 bg-rose-50 text-rose-800 dark:border-rose-900/70 dark:bg-rose-950/60 dark:text-rose-300',
    unscheduled:
      'border-slate-200 bg-slate-50 text-slate-700 dark:border-slate-700 dark:bg-slate-800/80 dark:text-slate-200',
  };

  if (evaluation.status === 'unscheduled') {
    return (
      <span
        className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-medium ${styles.unscheduled}`}
        title={evaluation.detail}
      >
        <span className="h-2 w-2 shrink-0 rounded-full bg-emerald-500" aria-hidden="true" />
        <span>{evaluation.label}</span>
      </span>
    );
  }

  const Icon =
    evaluation.status === 'active'
      ? CheckCircle2
      : evaluation.status === 'warming_up'
        ? Clock
        : evaluation.status === 'scheduled_asleep'
          ? Moon
          : PauseCircle;

  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-medium ${styles[evaluation.status]}`}
      title={evaluation.detail}
    >
      <Icon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
      <span>{evaluation.label}</span>
    </span>
  );
}

export function TenantSelector({
  tenants,
  selectedTenantId,
  onSelectTenant,
  activeRealm,
  onSelectRealm,
  activeDebugSources,
  onToggleDebugSource,
  onTestActivity,
  asleepError,
  onDismissAsleepError,
  onSwitchToDemo,
}: TenantSelectorProps) {
  const [testing, setTesting] = useState(false);
  const [testFeedback, setTestFeedback] = useState<TestFeedback | null>(null);
  const [sourcesPickerOpen, setSourcesPickerOpen] = useState(false);

  const selectedTenant = tenants.find((t) => t.id === selectedTenantId) ?? tenants[0] ?? null;
  const isDemo = Boolean(selectedTenant?.isDemo || selectedTenant?.id === DEMO_TENANT_ID);

  const scheduleEvaluation: TenantScheduleEvaluation | null = selectedTenant
    ? isDemo
      ? selectedTenant.scheduleStatus ?? DEMO_SCHEDULE_STATUS
      : evaluateTenantSchedule(selectedTenant.schedule, selectedTenant.isActive)
    : null;

  async function handleTestConnection() {
    if (!selectedTenant || isDemo) {
      return;
    }
    setTesting(true);
    setTestFeedback(null);
    onTestActivity?.({
      phase: 'start',
      message: `Testing connectivity to ${selectedTenant.fqdn}`,
    });
    try {
      const res = await fetch(`/api/tenants/${encodeURIComponent(selectedTenant.id)}/test`, {
        method: 'POST',
      });
      const data = (await res.json().catch(() => ({}))) as {
        reachable?: boolean;
        status?: 'reachable' | 'asleep_or_warming' | 'error';
        httpStatus?: number | null;
        latencyMs?: number;
        message?: string;
        error?: string;
      };

      if (res.status === 502 || res.status === 503 || data.status === 'asleep_or_warming') {
        const msg =
          data.message ??
          data.error ??
          'Tenant appears asleep or warming up (~20 min after spin-up).';
        const httpStatus = data.httpStatus ?? res.status;
        setTestFeedback({
          status: 'asleep_or_warming',
          httpStatus,
          message: msg,
        });
        onTestActivity?.({
          phase: 'done',
          status: 'warning',
          message: msg,
          httpStatus,
          latencyMs: data.latencyMs,
        });
        return;
      }

      if (!res.ok) {
        const msg = data.error ?? `Connectivity test failed (HTTP ${res.status}).`;
        setTestFeedback({
          status: 'error',
          httpStatus: res.status,
          message: msg,
        });
        onTestActivity?.({
          phase: 'done',
          status: 'error',
          message: msg,
          httpStatus: res.status,
        });
        return;
      }

      const resolvedStatus = data.status ?? (data.reachable ? 'reachable' : 'error');
      const msg = data.message ?? 'Connectivity check completed.';
      setTestFeedback({
        status: resolvedStatus,
        httpStatus: data.httpStatus ?? null,
        latencyMs: data.latencyMs,
        message: msg,
      });
      onTestActivity?.({
        phase: 'done',
        status: resolvedStatus === 'reachable' ? 'success' : 'error',
        message: msg,
        httpStatus: data.httpStatus ?? 200,
        latencyMs: data.latencyMs,
      });
    } catch {
      const msg = 'Network error contacting tenant; it may be asleep or warming up (~20m).';
      setTestFeedback({
        status: 'asleep_or_warming',
        message: msg,
      });
      onTestActivity?.({
        phase: 'done',
        status: 'warning',
        message: msg,
        httpStatus: null,
      });
    } finally {
      setTesting(false);
    }
  }

  function handleSelectChange(nextId: string) {
    setTestFeedback(null);
    onSelectTenant(nextId);
  }

  const showAsleepBanner =
    asleepError !== null ||
    testFeedback?.status === 'asleep_or_warming' ||
    (!isDemo &&
      (scheduleEvaluation?.status === 'scheduled_asleep' ||
        scheduleEvaluation?.status === 'warming_up'));

  const bannerMessage =
    asleepError?.message ??
    (testFeedback?.status === 'asleep_or_warming' ? testFeedback.message : null) ??
    (scheduleEvaluation?.status === 'warming_up'
      ? `Tenant is warming up (~20 min window). ${scheduleEvaluation.detail ?? ''}`
      : scheduleEvaluation?.status === 'scheduled_asleep'
        ? `Tenant is outside its active schedule (${scheduleEvaluation.detail ?? 'scheduled asleep'}). Requests may return 502/503 until spun up (~20m).`
        : 'Tenant appears asleep or warming up (~20m).');

  const hasDemoFallback =
    !isDemo && tenants.some((t) => t.id === DEMO_TENANT_ID || t.isDemo) && onSwitchToDemo;

  const tenantDefaultSources = selectedTenant
    ? resolveTenantLogSources(selectedTenant.logSources)
    : [...DEFAULT_DEBUG_LOG_SOURCES];
  const effectiveActiveSources = activeDebugSources ?? tenantDefaultSources;
  const displayedSources = ALLOWED_DEBUG_LOG_SOURCES.filter(
    (src) => src === 'am-everything' || effectiveActiveSources.includes(src),
  );

  return (
    <div className="space-y-2.5">
      <div className="rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 shadow-xs dark:border-slate-800 dark:bg-slate-900">
        <div className="flex flex-wrap items-center gap-3">
        <div className="flex min-w-[220px] flex-1 flex-wrap items-center gap-2.5 sm:flex-initial">
          <label
            htmlFor="workbench-tenant-select"
            className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400"
          >
            AIC Tenant
          </label>
          <div className="relative">
            <select
              id="workbench-tenant-select"
              value={selectedTenant?.id ?? ''}
              onChange={(e) => handleSelectChange(e.target.value)}
              className="min-h-9 min-w-[220px] appearance-none rounded-lg border border-slate-300 bg-slate-50 py-1.5 pl-3 pr-8 text-sm font-medium text-slate-900 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/30 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
            >
              {tenants.map((tenant) => (
                <option key={tenant.id} value={tenant.id}>
                  {tenant.name} ({tenant.realm})
                </option>
              ))}
            </select>
            <ChevronDown
              className="pointer-events-none absolute right-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-500 dark:text-slate-400"
              aria-hidden="true"
            />
          </div>

          {selectedTenant &&
          !isDemo &&
          selectedTenant.additionalRealms &&
          selectedTenant.additionalRealms.length > 0 &&
          onSelectRealm ? (() => {
            const realmOptions = [
              selectedTenant.realm,
              ...selectedTenant.additionalRealms.filter((r) => r !== selectedTenant.realm),
            ];
            return (
              <div className="flex items-center gap-1.5">
                <label
                  htmlFor="workbench-realm-select"
                  className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400"
                >
                  Realm
                </label>
                <div className="relative">
                  <select
                    id="workbench-realm-select"
                    value={activeRealm || selectedTenant.realm}
                    onChange={(e) => onSelectRealm(e.target.value)}
                    className="min-h-9 appearance-none rounded-lg border border-slate-300 bg-slate-50 py-1.5 pl-2.5 pr-7 font-mono text-xs font-medium text-slate-900 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/30 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                  >
                    {realmOptions.map((realmName) => (
                      <option key={realmName} value={realmName}>
                        {realmName}
                      </option>
                    ))}
                  </select>
                  <ChevronDown
                    className="pointer-events-none absolute right-2 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-500 dark:text-slate-400"
                    aria-hidden="true"
                  />
                </div>
              </div>
            );
          })() : null}
        </div>

        {selectedTenant ? (
          <div className="flex flex-wrap items-center gap-2">
            {isDemo ? (
              <span className="inline-flex items-center gap-1.5 rounded-full border border-violet-200 bg-violet-50 px-2.5 py-0.5 text-xs font-medium text-violet-800 dark:border-violet-900/70 dark:bg-violet-950/60 dark:text-violet-300">
                <FlaskConical className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span>Demo Sandbox (Synthetic)</span>
              </span>
            ) : scheduleEvaluation ? (
              <ScheduleStatusBadge evaluation={scheduleEvaluation} />
            ) : null}

            <span
              className="hidden font-mono text-xs text-slate-500 dark:text-slate-400 md:inline"
              title={selectedTenant.fqdn}
            >
              {selectedTenant.fqdn}
            </span>
          </div>
        ) : null}

        <div className="ml-auto flex flex-wrap items-center gap-2">
          {!isDemo && selectedTenant ? (
            <button
              type="button"
              onClick={handleTestConnection}
              disabled={testing}
              className="inline-flex min-h-9 items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 disabled:opacity-60 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
            >
              <Activity className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{testing ? 'Testing…' : 'Test Connection'}</span>
            </button>
          ) : null}

          {testFeedback && testFeedback.status !== 'asleep_or_warming' ? (
            <span
              aria-live="polite"
              className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-xs font-medium ${
                testFeedback.status === 'reachable'
                  ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300'
                  : 'bg-rose-50 text-rose-700 dark:bg-rose-950/60 dark:text-rose-300'
              }`}
            >
              <span>
                {testFeedback.message}
                {typeof testFeedback.latencyMs === 'number' && testFeedback.status === 'reachable'
                  ? ` (${testFeedback.latencyMs}ms)`
                  : ''}
              </span>
            </span>
          ) : null}
        </div>
        </div>

        {onToggleDebugSource ? (
          <div className="mt-2.5 border-t border-slate-100 pt-2 dark:border-slate-800">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                Log Sources
              </span>
              <div className="group relative inline-flex">
                <span
                  tabIndex={0}
                  aria-describedby="am-auth-source-tooltip"
                  className="inline-flex min-h-7 cursor-help items-center gap-1.5 rounded-md border border-emerald-200 bg-emerald-50/80 px-2 py-0.5 font-mono text-[11px] font-medium text-emerald-900 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 dark:border-emerald-800/80 dark:bg-emerald-950/50 dark:text-emerald-200"
                >
                  <Lock className="h-3 w-3 shrink-0 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
                  <span>am-authentication</span>
                  <span className="rounded bg-emerald-100/90 px-1 py-0.2 font-sans text-[10px] font-semibold text-emerald-800 dark:bg-emerald-900/70 dark:text-emerald-200">
                    always on
                  </span>
                  <Info className="h-3 w-3 shrink-0 text-emerald-700/80 dark:text-emerald-300/80" aria-hidden="true" />
                </span>

                <div
                  id="am-auth-source-tooltip"
                  role="tooltip"
                  className="pointer-events-none invisible absolute left-0 top-full z-50 mt-1.5 w-72 rounded-lg border border-slate-200 bg-slate-900 p-3 text-left text-[11px] leading-relaxed text-slate-100 opacity-0 shadow-lg transition-all group-hover:visible group-hover:opacity-100 group-focus-within:visible group-focus-within:opacity-100 dark:border-slate-700 dark:bg-slate-800"
                >
                  <div className="font-semibold text-white">
                    Required Base Log Source (Always On)
                  </div>
                  <p className="mt-1 text-slate-300">
                    JourneyTrace always queries <code className="font-mono text-emerald-300">am-authentication</code>{' '}
                    from <code className="font-mono">/monitoring/logs</code> to discover runs and
                    reconstruct the node-by-node journey path, outcomes, and timing. Toggle{' '}
                    <code className="font-mono text-blue-300">am-everything</code> or other sources
                    beside it to attach script errors and extra debug logs to each step.
                  </p>
                </div>
              </div>
              {displayedSources.map((src) => {
                const active = effectiveActiveSources.includes(src);
                const cat = getLogSourceCategory(src);
                const activeStyles =
                  cat === 'idm'
                    ? 'border-teal-300 bg-teal-50 text-teal-800 dark:border-teal-700 dark:bg-teal-950/60 dark:text-teal-200'
                    : cat === 'platform'
                      ? 'border-amber-300 bg-amber-50 text-amber-800 dark:border-amber-700 dark:bg-amber-950/60 dark:text-amber-200'
                      : cat === 'ws'
                        ? 'border-violet-300 bg-violet-50 text-violet-800 dark:border-violet-700 dark:bg-violet-950/60 dark:text-violet-200'
                        : 'border-blue-300 bg-blue-50 text-blue-800 dark:border-blue-700 dark:bg-blue-950/60 dark:text-blue-200';
                const dotColor =
                  cat === 'idm'
                    ? 'bg-teal-500'
                    : cat === 'platform'
                      ? 'bg-amber-500'
                      : cat === 'ws'
                        ? 'bg-violet-500'
                        : 'bg-blue-500';
                return (
                  <button
                    key={src}
                    type="button"
                    aria-pressed={active}
                    onClick={() => onToggleDebugSource(src)}
                    className={`inline-flex min-h-7 items-center gap-1.5 rounded-md border px-2 py-0.5 font-mono text-[11px] font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 ${
                      active
                        ? activeStyles
                        : 'border-slate-200 bg-white text-slate-500 hover:border-slate-300 hover:text-slate-700 dark:border-slate-800 dark:bg-slate-950 dark:text-slate-400 dark:hover:text-slate-200'
                    }`}
                  >
                    <span
                      className={`h-1.5 w-1.5 rounded-full ${
                        active ? dotColor : 'bg-slate-300 dark:bg-slate-700'
                      }`}
                      aria-hidden="true"
                    />
                    <span>{src}</span>
                  </button>
                );
              })}

              <button
                type="button"
                onClick={() => setSourcesPickerOpen((prev) => !prev)}
                aria-expanded={sourcesPickerOpen}
                className="inline-flex min-h-7 items-center gap-1 rounded-md border border-slate-200 bg-slate-50 px-2 py-0.5 text-[11px] font-medium text-slate-700 transition-colors hover:bg-slate-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
              >
                <SlidersHorizontal className="h-3 w-3" aria-hidden="true" />
                <span>All {ALLOWED_DEBUG_LOG_SOURCES.length} Sources</span>
                <ChevronDown
                  className={`h-3 w-3 transition-transform ${sourcesPickerOpen ? 'rotate-180' : ''}`}
                  aria-hidden="true"
                />
              </button>
            </div>

            {sourcesPickerOpen ? (
              <div className="mt-2.5 rounded-lg border border-slate-200 bg-slate-50/80 p-3 dark:border-slate-800 dark:bg-slate-950/60">
                <div className="mb-2 flex flex-wrap items-center justify-between gap-2 text-[11px]">
                  <span className="text-slate-600 dark:text-slate-400">
                    Defaults to <code className="font-mono">am-everything</code> +{' '}
                    <code className="font-mono">idm-everything</code> so mislabeled logs aren&apos;t
                    missed. Toggle any specific AIC source for this run:
                  </span>
                  <button
                    type="button"
                    onClick={() => setSourcesPickerOpen(false)}
                    className="font-medium text-blue-700 hover:underline dark:text-blue-300"
                  >
                    Done
                  </button>
                </div>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
                  {(['am', 'idm', 'platform', 'ws'] as DebugLogSourceCategory[]).map((category) => {
                    const opts = DEBUG_LOG_SOURCE_OPTIONS.filter((o) => o.category === category);
                    return (
                      <div key={category} className="space-y-1.5">
                        <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                          {DEBUG_LOG_SOURCE_CATEGORY_LABELS[category]}
                        </div>
                        <div className="space-y-1">
                          {opts.map((opt) => {
                            const checked = effectiveActiveSources.includes(opt.id);
                            return (
                              <label
                                key={opt.id}
                                title={opt.description}
                                className="flex cursor-pointer items-center gap-2 rounded px-1.5 py-0.5 text-[11px] hover:bg-white dark:hover:bg-slate-900"
                              >
                                <input
                                  type="checkbox"
                                  checked={checked}
                                  onChange={() => onToggleDebugSource(opt.id)}
                                  className="h-3.5 w-3.5 rounded border-slate-300 accent-blue-600"
                                />
                                <span className="font-mono text-slate-800 dark:text-slate-200">
                                  {opt.shortLabel}
                                </span>
                              </label>
                            );
                          })}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            ) : null}
          </div>
        ) : null}
      </div>

      {showAsleepBanner ? (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-300 bg-amber-50 px-4 py-2.5 text-xs text-amber-950 dark:border-amber-800/80 dark:bg-amber-950/50 dark:text-amber-100"
        >
          <div className="flex items-start gap-2.5">
            <AlertTriangle
              className="mt-0.5 h-4 w-4 shrink-0 text-amber-700 dark:text-amber-300"
              aria-hidden="true"
            />
            <div>
              <span className="font-semibold">
                Tenant asleep or warming up (~20m)
                {asleepError?.httpStatus ? ` (HTTP ${asleepError.httpStatus})` : ''}
              </span>
              <p className="mt-0.5 text-amber-900/90 dark:text-amber-200/90">{bannerMessage}</p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => {
                if (asleepError?.onRetry) {
                  asleepError.onRetry();
                } else {
                  void handleTestConnection();
                }
              }}
              disabled={testing}
              className="inline-flex min-h-8 items-center gap-1.5 rounded-lg border border-amber-400 bg-white px-2.5 py-1 text-xs font-semibold text-amber-900 transition-colors hover:bg-amber-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-600 disabled:opacity-60 dark:border-amber-700 dark:bg-amber-900/60 dark:text-amber-100 dark:hover:bg-amber-900"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${testing ? 'animate-spin' : ''}`} aria-hidden="true" />
              <span>{asleepError?.retryLabel ?? 'Retry'}</span>
            </button>

            {hasDemoFallback ? (
              <button
                type="button"
                onClick={onSwitchToDemo}
                className="inline-flex min-h-8 items-center gap-1.5 rounded-lg bg-amber-900 px-2.5 py-1 text-xs font-semibold text-white transition-colors hover:bg-amber-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-600 dark:bg-amber-200 dark:text-amber-950 dark:hover:bg-amber-300"
              >
                <FlaskConical className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Use Demo Sandbox</span>
              </button>
            ) : null}

            {asleepError && onDismissAsleepError ? (
              <button
                type="button"
                onClick={onDismissAsleepError}
                className="rounded-md px-2 py-1 text-xs font-medium text-amber-800 hover:bg-amber-200/60 dark:text-amber-200 dark:hover:bg-amber-900/60"
              >
                Dismiss
              </button>
            ) : null}
          </div>
        </div>
      ) : null}
    </div>
  );
}
