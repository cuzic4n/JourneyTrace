'use client';

import { useState, type FormEvent } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  ChevronDown,
  Clock,
  Eye,
  FlaskConical,
  Loader2,
  PanelLeftClose,
  Search,
  Sparkles,
  UserCheck,
  XCircle,
} from 'lucide-react';
import { isHiddenAicInternalTree } from '@/lib/aic/constants';
import {
  MAX_LOG_WINDOW_MS,
  TIME_WINDOW_PRESET_LABELS,
  TIME_WINDOW_PRESETS,
  type TimeWindowPreset,
} from '@/lib/logs/time-window';
import { splitTrackingId } from '@/lib/replay/tracking-id';
import type { JourneyRunSummary, SearchQueryType } from '@/lib/logs/provider';

export interface RunSearchCriteria {
  query: string;
  queryType: SearchQueryType;
  preset?: TimeWindowPreset;
  beginTime?: string;
  endTime?: string;
  treeName?: string;
}

interface RunSearchPanelProps {
  tenantName: string;
  tenantFqdn?: string;
  isDemo: boolean;
  initialPreset?: TimeWindowPreset;
  runs: JourneyRunSummary[];
  selectedTrackingId: string | null;
  loadedTrackingId?: string | null;
  loadingRun?: boolean;
  searching: boolean;
  searchError: string | null;
  hasSearched: boolean;
  onSearch: (criteria: RunSearchCriteria) => void;
  onPresetChange?: (preset: TimeWindowPreset) => void;
  onSelectRun: (run: JourneyRunSummary) => void;
  onInspectUser?: (principal: string) => void;
  onCollapse?: () => void;
}

const PRESET_OPTIONS: ReadonlyArray<{ value: TimeWindowPreset; label: string }> =
  TIME_WINDOW_PRESETS.map((value) => ({
    value,
    label: TIME_WINDOW_PRESET_LABELS[value],
  }));

function formatDurationMs(ms: number): string {
  if (!Number.isFinite(ms) || ms < 0) return '0ms';
  if (ms < 1000) return `${Math.round(ms)}ms`;
  return `${(ms / 1000).toFixed(2)}s`;
}

function formatRunTimestamp(isoString: string): string {
  const ms = Date.parse(isoString);
  if (!Number.isFinite(ms)) return isoString || 'Unknown time';
  return new Date(ms).toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}

function isNonJourneyRun(run: JourneyRunSummary): boolean {
  return !run.treeName || run.treeName === 'Unknown';
}

function RunStatusBadge({ status }: { status: JourneyRunSummary['status'] }) {
  if (status === 'success') {
    return (
      <span className="inline-flex items-center gap-1 rounded-full border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[11px] font-semibold text-emerald-800 dark:border-emerald-900/70 dark:bg-emerald-950/60 dark:text-emerald-300">
        <CheckCircle2 className="h-3 w-3 shrink-0" aria-hidden="true" />
        <span>Success</span>
      </span>
    );
  }
  if (status === 'failure') {
    return (
      <span className="inline-flex items-center gap-1 rounded-full border border-rose-200 bg-rose-50 px-2 py-0.5 text-[11px] font-semibold text-rose-800 dark:border-rose-900/70 dark:bg-rose-950/60 dark:text-rose-300">
        <XCircle className="h-3 w-3 shrink-0" aria-hidden="true" />
        <span>Failure</span>
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 rounded-full border border-amber-200 bg-amber-50 px-2 py-0.5 text-[11px] font-semibold text-amber-800 dark:border-amber-900/70 dark:bg-amber-950/60 dark:text-amber-300">
      <Clock className="h-3 w-3 shrink-0" aria-hidden="true" />
      <span>Abandoned</span>
    </span>
  );
}

export function RunSearchPanel({
  tenantName,
  tenantFqdn,
  isDemo,
  initialPreset,
  runs,
  selectedTrackingId,
  loadedTrackingId,
  loadingRun = false,
  searching,
  searchError,
  hasSearched,
  onSearch,
  onPresetChange,
  onSelectRun,
  onInspectUser,
  onCollapse,
}: RunSearchPanelProps) {
  const [query, setQuery] = useState(isDemo ? 'alice' : '');
  const [queryType, setQueryType] = useState<SearchQueryType>('auto');
  const [windowMode, setWindowMode] = useState<TimeWindowPreset | 'custom'>(
    initialPreset ?? (isDemo ? '1h' : '15m'),
  );
  const [beginLocal, setBeginLocal] = useState('');
  const [endLocal, setEndLocal] = useState('');
  const [treeFilter, setTreeFilter] = useState('');
  const [validationError, setValidationError] = useState<string | null>(null);
  const [showSystemRuns, setShowSystemRuns] = useState(false);

  const displayableRuns = runs.filter((r) => !isHiddenAicInternalTree(r.treeName));
  const journeyRuns = displayableRuns.filter((r) => !isNonJourneyRun(r));
  const systemRuns = displayableRuns.filter(isNonJourneyRun);
  const hasMixedRuns = journeyRuns.length > 0 && systemRuns.length > 0;
  const visibleRuns =
    showSystemRuns || journeyRuns.length === 0 ? displayableRuns : journeyRuns;

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setValidationError(null);

    const trimmedQuery = query.trim();

    if (windowMode === 'custom') {
      const beginMs = Date.parse(beginLocal);
      const endMs = Date.parse(endLocal);
      if (!Number.isFinite(beginMs) || !Number.isFinite(endMs)) {
        setValidationError('Provide both start and end date/time for a custom window.');
        return;
      }
      if (endMs <= beginMs) {
        setValidationError('End time must be after start time.');
        return;
      }
      if (endMs - beginMs > MAX_LOG_WINDOW_MS) {
        setValidationError('Custom log search window cannot exceed 24 hours.');
        return;
      }
      onSearch({
        query: trimmedQuery,
        queryType,
        beginTime: new Date(beginMs).toISOString(),
        endTime: new Date(endMs).toISOString(),
        ...(treeFilter.trim() ? { treeName: treeFilter.trim() } : {}),
      });
      return;
    }

    onSearch({
      query: trimmedQuery,
      queryType,
      preset: windowMode,
      ...(treeFilter.trim() ? { treeName: treeFilter.trim() } : {}),
    });
  }

  function handleQuickDemoSearch() {
    setValidationError(null);
    setQuery('alice');
    setQueryType('auto');
    setWindowMode('1h');
    onPresetChange?.('1h');
    setTreeFilter('');
    onSearch({
      query: 'alice',
      queryType: 'auto',
      preset: '1h',
    });
  }

  const displayedError = validationError ?? searchError;

  return (
    <section
      aria-label="Journey run search"
      className="flex h-full flex-col rounded-xl border border-slate-200 bg-white shadow-xs dark:border-slate-800 dark:bg-slate-900"
    >
      <div className="border-b border-slate-200 px-4 py-3 dark:border-slate-800">
        <div className="flex items-center justify-between gap-2">
          <div className="min-w-0">
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Authentication Runs
            </h2>
            <p className="truncate text-[11px] font-medium text-slate-500 dark:text-slate-400">
              {tenantName}
            </p>
          </div>
          {onCollapse ? (
            <button
              type="button"
              onClick={onCollapse}
              aria-label="Collapse Authentication Runs panel"
              title="Collapse panel to widen canvas"
              className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-slate-200 bg-slate-50 text-slate-600 transition-colors hover:bg-slate-100 hover:text-slate-900 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300 dark:hover:bg-slate-700 dark:hover:text-slate-100"
            >
              <PanelLeftClose className="h-4 w-4" aria-hidden="true" />
            </button>
          ) : null}
        </div>

        <form onSubmit={handleSubmit} className="mt-3 space-y-2.5" noValidate>
          <div>
            <label
              htmlFor="run-search-query"
              className="flex items-center justify-between text-xs font-medium text-slate-700 dark:text-slate-300"
            >
              <span>User, Email, or Transaction ID</span>
              <span className="text-[11px] font-normal text-slate-400">optional</span>
            </label>
            <div className="relative mt-1">
              <Search
                className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400"
                aria-hidden="true"
              />
              <input
                id="run-search-query"
                type="search"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder={
                  isDemo
                    ? 'Leave blank for all runs, or type alice'
                    : 'Leave blank for recent runs, or enter user / ID'
                }
                className="min-h-9 w-full rounded-lg border border-slate-300 bg-slate-50 py-1.5 pl-8 pr-3 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/30 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100 dark:placeholder:text-slate-500"
              />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-2">
            <div>
              <label
                htmlFor="run-search-type"
                className="block text-[11px] font-medium text-slate-600 dark:text-slate-400"
              >
                Lookup Mode
              </label>
              <div className="relative mt-1">
                <select
                  id="run-search-type"
                  value={queryType}
                  onChange={(e) => setQueryType(e.target.value as SearchQueryType)}
                  className="min-h-8 w-full appearance-none rounded-lg border border-slate-300 bg-slate-50 py-1 pl-2.5 pr-7 text-xs text-slate-900 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/30 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                >
                  <option value="auto">Auto-detect</option>
                  <option value="user">User / Email</option>
                  <option value="transactionId">Transaction ID</option>
                </select>
                <ChevronDown
                  className="pointer-events-none absolute right-2 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-500 dark:text-slate-400"
                  aria-hidden="true"
                />
              </div>
            </div>

            <div>
              <label
                htmlFor="run-search-window"
                className="block text-[11px] font-medium text-slate-600 dark:text-slate-400"
              >
                Time Window
              </label>
              <div className="relative mt-1">
                <select
                  id="run-search-window"
                  value={windowMode}
                  onChange={(e) => {
                    const nextValue = e.target.value as TimeWindowPreset | 'custom';
                    setWindowMode(nextValue);
                    if (nextValue !== 'custom') {
                      onPresetChange?.(nextValue);
                    }
                  }}
                  className="min-h-8 w-full appearance-none rounded-lg border border-slate-300 bg-slate-50 py-1 pl-2.5 pr-7 text-xs text-slate-900 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/30 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                >
                  {PRESET_OPTIONS.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                  <option value="custom">Custom (max 24h)</option>
                </select>
                <ChevronDown
                  className="pointer-events-none absolute right-2 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-500 dark:text-slate-400"
                  aria-hidden="true"
                />
              </div>
            </div>
          </div>

          {windowMode === 'custom' ? (
            <div className="grid grid-cols-1 gap-2 rounded-lg border border-slate-200 bg-slate-50 p-2.5 dark:border-slate-800 dark:bg-slate-950/60">
              <div>
                <label
                  htmlFor="run-search-begin"
                  className="block text-[11px] font-medium text-slate-600 dark:text-slate-400"
                >
                  Start Time (local)
                </label>
                <input
                  id="run-search-begin"
                  type="datetime-local"
                  value={beginLocal}
                  onChange={(e) => setBeginLocal(e.target.value)}
                  className="mt-1 min-h-8 w-full rounded-md border border-slate-300 bg-white px-2 py-1 text-xs text-slate-900 focus:border-blue-500 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                />
              </div>
              <div>
                <label
                  htmlFor="run-search-end"
                  className="block text-[11px] font-medium text-slate-600 dark:text-slate-400"
                >
                  End Time (local)
                </label>
                <input
                  id="run-search-end"
                  type="datetime-local"
                  value={endLocal}
                  onChange={(e) => setEndLocal(e.target.value)}
                  className="mt-1 min-h-8 w-full rounded-md border border-slate-300 bg-white px-2 py-1 text-xs text-slate-900 focus:border-blue-500 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                />
              </div>
            </div>
          ) : null}

          <div>
            <label
              htmlFor="run-search-tree"
              className="block text-[11px] font-medium text-slate-600 dark:text-slate-400"
            >
              Journey Filter (optional)
            </label>
            <input
              id="run-search-tree"
              type="text"
              value={treeFilter}
              onChange={(e) => setTreeFilter(e.target.value)}
              placeholder={isDemo ? 'e.g. ComplexLoginJourney' : 'e.g. Login, Registration, ResetPassword'}
              className="mt-1 min-h-8 w-full rounded-lg border border-slate-300 bg-slate-50 px-2.5 py-1 text-xs text-slate-900 placeholder:text-slate-400 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/30 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100 dark:placeholder:text-slate-500"
            />
          </div>

          {displayedError ? (
            <div
              role="alert"
              className="flex items-start gap-2 rounded-lg border border-rose-200 bg-rose-50 px-2.5 py-2 text-xs text-rose-800 dark:border-rose-900/70 dark:bg-rose-950/50 dark:text-rose-200"
            >
              <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>{displayedError}</span>
            </div>
          ) : null}

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="submit"
              disabled={searching}
              className="inline-flex min-h-9 flex-1 items-center justify-center gap-1.5 rounded-lg bg-blue-600 px-3 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-blue-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 disabled:opacity-60"
            >
              {searching ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
              ) : (
                <Search className="h-3.5 w-3.5" aria-hidden="true" />
              )}
              <span>
                {searching
                  ? 'Contacting AIC…'
                  : query.trim()
                    ? 'Search Runs'
                    : 'Load Recent Runs'}
              </span>
            </button>

            {isDemo ? (
              <button
                type="button"
                onClick={handleQuickDemoSearch}
                disabled={searching}
                className="inline-flex min-h-9 items-center gap-1 rounded-lg border border-violet-300 bg-violet-50 px-2.5 py-1.5 text-xs font-semibold text-violet-800 transition-colors hover:bg-violet-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-violet-600 disabled:opacity-60 dark:border-violet-800 dark:bg-violet-950/60 dark:text-violet-200 dark:hover:bg-violet-900/60"
              >
                <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Try alice</span>
              </button>
            ) : null}
          </div>
        </form>
      </div>

      <div className="flex-1 overflow-y-auto p-3">
        {displayableRuns.length === 0 ? (
          <div className="rounded-lg border border-dashed border-slate-300 bg-slate-50/70 p-4 text-center text-xs text-slate-600 dark:border-slate-800 dark:bg-slate-950/40 dark:text-slate-400">
            {searching ? (
              <div className="flex items-center justify-center gap-2 text-blue-700 dark:text-blue-300">
                <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                <span>
                  Contacting{' '}
                  <code className="font-mono">{tenantFqdn || tenantName}</code>{' '}
                  (<code className="font-mono">/monitoring/logs</code>)…
                </span>
              </div>
            ) : hasSearched ? (
              <p>No journey runs matched your query and time window.</p>
            ) : isDemo ? (
              <div className="space-y-2">
                <div className="inline-flex items-center gap-1.5 font-semibold text-violet-700 dark:text-violet-300">
                  <FlaskConical className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Demo Sandbox Ready</span>
                </div>
                <p>
                  Click <strong>Search Runs</strong> or <strong>Try alice</strong> to load 3 synthetic
                  authentication runs (script failure, push timeout, and passkey success).
                </p>
              </div>
            ) : (
              <div className="space-y-1.5">
                <p className="font-semibold text-slate-700 dark:text-slate-200">
                  No automatic polling
                </p>
                <p>
                  Click <strong>Load Recent Runs</strong> above (or enter a user, email, or{' '}
                  <code className="font-mono">transactionId</code> and click{' '}
                  <strong>Search Runs</strong>) to query{' '}
                  <code className="font-mono">{tenantFqdn || tenantName}</code>.
                </p>
              </div>
            )}
          </div>
        ) : (
          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2 px-1 text-[11px] font-medium text-slate-500 dark:text-slate-400">
              <span>
                {visibleRuns.length === displayableRuns.length
                  ? `${displayableRuns.length} run${displayableRuns.length === 1 ? '' : 's'} found`
                  : `${journeyRuns.length} journey${journeyRuns.length === 1 ? '' : 's'}`}
              </span>
              <div className="flex items-center gap-2">
                {hasMixedRuns ? (
                  <button
                    type="button"
                    onClick={() => setShowSystemRuns((prev) => !prev)}
                    className="rounded-md border border-slate-200 bg-slate-50 px-1.5 py-0.5 text-[10px] font-medium text-slate-600 transition-colors hover:bg-slate-100 hover:text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300 dark:hover:bg-slate-700"
                    title="Toggle system / non-journey Application authentications"
                  >
                    {showSystemRuns ? 'Journeys only' : `+${systemRuns.length} system`}
                  </button>
                ) : null}
                <span>Newest first</span>
              </div>
            </div>

            <ul className="space-y-2">
              {visibleRuns.map((run) => {
                const isSelected = run.trackingId === selectedTrackingId;
                const isLoadedOnCanvas = Boolean(
                  loadedTrackingId && run.trackingId === loadedTrackingId,
                );
                const isLoadingThisRun = Boolean(isSelected && loadingRun && !isLoadedOnCanvas);
                const { prefix, suffix } = splitTrackingId(run.trackingId);
                return (
                  <li key={run.trackingId}>
                    <div
                      className={`rounded-xl border transition-colors ${
                        isSelected
                          ? 'border-blue-500 bg-blue-50/70 ring-1 ring-blue-500/30 dark:border-blue-500 dark:bg-blue-950/40'
                          : isLoadedOnCanvas
                            ? 'border-emerald-400 bg-emerald-50/40 ring-1 ring-emerald-500/20 dark:border-emerald-700 dark:bg-emerald-950/30'
                            : 'border-slate-200 bg-slate-50/60 hover:border-slate-300 hover:bg-slate-100/70 dark:border-slate-800 dark:bg-slate-950/50 dark:hover:border-slate-700 dark:hover:bg-slate-800/60'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => onSelectRun(run)}
                        aria-current={isSelected ? 'true' : undefined}
                        className="w-full rounded-xl p-3 text-left focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <span className="truncate text-xs font-semibold text-slate-900 dark:text-slate-100">
                            {run.treeName}
                          </span>
                          <RunStatusBadge status={run.status} />
                        </div>

                        <div className="mt-1.5 flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-[11px] text-slate-600 dark:text-slate-300">
                          <div className="flex min-w-0 items-center gap-2">
                            <span className="truncate font-medium">
                              {run.principal ? run.principal : 'Anonymous / pre-auth'}
                            </span>
                            <span className="shrink-0">{formatDurationMs(run.durationMs)}</span>
                          </div>
                          <span className="shrink-0 text-[10px] text-slate-500 dark:text-slate-400">
                            {formatRunTimestamp(run.startTime)}
                          </span>
                        </div>

                        {run.lastNodeDisplayName ? (
                          <div className="mt-1 truncate text-[11px] text-slate-500 dark:text-slate-400">
                            Last node: <span className="font-medium">{run.lastNodeDisplayName}</span>
                          </div>
                        ) : null}

                        <div className="mt-1.5 flex items-start justify-between gap-2 text-[10px] text-slate-500 dark:text-slate-400">
                          <span
                            className="break-all font-mono leading-snug"
                            title={run.trackingId}
                          >
                            {prefix}
                            <strong
                              className={
                                isSelected || isLoadedOnCanvas
                                  ? 'font-bold text-blue-700 dark:text-blue-300'
                                  : 'font-bold text-slate-800 dark:text-slate-100'
                              }
                            >
                              {suffix}
                            </strong>
                          </span>
                          {isLoadingThisRun ? (
                            <span
                              data-testid="run-loading-badge"
                              className="inline-flex shrink-0 items-center gap-1 rounded-full bg-blue-100 px-2 py-0.5 text-[10px] font-semibold text-blue-800 dark:bg-blue-900/70 dark:text-blue-200"
                            >
                              <Loader2 className="h-2.5 w-2.5 animate-spin" aria-hidden="true" />
                              <span>Loading…</span>
                            </span>
                          ) : isLoadedOnCanvas ? (
                            <span
                              data-testid="run-viewing-badge"
                              className="inline-flex shrink-0 items-center gap-1 rounded-full bg-blue-600 px-2 py-0.5 text-[10px] font-semibold text-white"
                            >
                              <Eye className="h-2.5 w-2.5" aria-hidden="true" />
                              <span>Viewing</span>
                            </span>
                          ) : null}
                        </div>
                      </button>

                      {run.principal &&
                      !isNonJourneyRun(run) &&
                      !run.principal.endsWith('-resource-server') &&
                      onInspectUser ? (
                        <div className="border-t border-slate-200/80 px-3 py-1.5 dark:border-slate-800/80">
                          <button
                            type="button"
                            onClick={() => onInspectUser(run.principal!)}
                            className="inline-flex items-center gap-1 text-[11px] font-medium text-blue-700 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 dark:text-blue-300"
                          >
                            <UserCheck className="h-3 w-3" aria-hidden="true" />
                            <span>Inspect {run.principal} MFA devices</span>
                          </button>
                        </div>
                      ) : null}
                    </div>
                  </li>
                );
              })}
            </ul>
          </div>
        )}
      </div>
    </section>
  );
}
