'use client';

import { useEffect, useRef, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Copy,
  Loader2,
  Trash2,
  XCircle,
} from 'lucide-react';
import {
  formatElapsedMs,
  type ActivityLogEntry,
  type ActivityStatus,
} from '@/lib/replay/activity';

interface ActivityStatusBarProps {
  entries: ActivityLogEntry[];
  tenantName: string;
  tenantFqdn?: string;
  isDemo: boolean;
  onClear?: () => void;
  onCopyDebugSnapshot?: () => Promise<boolean> | boolean;
}

function StatusIcon({
  status,
  size = 'md',
}: {
  status: ActivityStatus;
  size?: 'sm' | 'md';
}) {
  const cls = size === 'sm' ? 'h-3 w-3 shrink-0' : 'h-4 w-4 shrink-0';
  if (status === 'running') {
    return <Loader2 className={`${cls} animate-spin text-blue-600 dark:text-blue-400`} aria-hidden="true" />;
  }
  if (status === 'success') {
    return <CheckCircle2 className={`${cls} text-emerald-600 dark:text-emerald-400`} aria-hidden="true" />;
  }
  if (status === 'warning') {
    return <AlertTriangle className={`${cls} text-amber-600 dark:text-amber-400`} aria-hidden="true" />;
  }
  return <XCircle className={`${cls} text-rose-600 dark:text-rose-400`} aria-hidden="true" />;
}

function statusContainerStyle(status: ActivityStatus): string {
  switch (status) {
    case 'running':
      return 'border-blue-200 bg-blue-50/70 text-blue-950 dark:border-blue-900/70 dark:bg-blue-950/30 dark:text-blue-100';
    case 'warning':
      return 'border-amber-200 bg-amber-50/70 text-amber-950 dark:border-amber-900/70 dark:bg-amber-950/30 dark:text-amber-100';
    case 'error':
      return 'border-rose-200 bg-rose-50/70 text-rose-950 dark:border-rose-900/70 dark:bg-rose-950/30 dark:text-rose-100';
    default:
      return 'border-slate-200 bg-white text-slate-900 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-100';
  }
}

export function ActivityStatusBar({
  entries,
  tenantName,
  tenantFqdn,
  isDemo,
  onClear,
  onCopyDebugSnapshot,
}: ActivityStatusBarProps) {
  const [expanded, setExpanded] = useState(false);
  const [nowMs, setNowMs] = useState(0);
  const [copyState, setCopyState] = useState<'idle' | 'copied' | 'failed'>('idle');
  const copyTimerRef = useRef<number | null>(null);

  const latest = entries[0] ?? null;
  const isRunning = latest?.status === 'running';

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
    };
  }, []);

  async function handleCopyClick() {
    if (!onCopyDebugSnapshot) return;
    if (copyTimerRef.current !== null) {
      window.clearTimeout(copyTimerRef.current);
    }
    try {
      const ok = await onCopyDebugSnapshot();
      setCopyState(ok ? 'copied' : 'failed');
    } catch {
      setCopyState('failed');
    }
    copyTimerRef.current = window.setTimeout(() => {
      setCopyState('idle');
    }, 2200);
  }

  const copyDebugButton = onCopyDebugSnapshot ? (
    <button
      type="button"
      onClick={() => void handleCopyClick()}
      title="Copy a secret-free JSON debug snapshot (tenant, runs, steps, logs, activity) to paste into chat"
      className={`inline-flex min-h-7 items-center gap-1 rounded-md border px-2 py-0.5 text-[11px] font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 ${
        copyState === 'copied'
          ? 'border-emerald-300 bg-emerald-50 text-emerald-800 dark:border-emerald-800 dark:bg-emerald-950/70 dark:text-emerald-200'
          : copyState === 'failed'
            ? 'border-rose-300 bg-rose-50 text-rose-800 dark:border-rose-800 dark:bg-rose-950/70 dark:text-rose-200'
            : 'border-black/10 bg-white/80 text-slate-700 hover:bg-white dark:border-white/10 dark:bg-slate-950/60 dark:text-slate-200 dark:hover:bg-slate-900'
      }`}
    >
      {copyState === 'copied' ? (
        <Check className="h-3 w-3" aria-hidden="true" />
      ) : (
        <Copy className="h-3 w-3" aria-hidden="true" />
      )}
      <span>
        {copyState === 'copied'
          ? 'Copied!'
          : copyState === 'failed'
            ? 'Copy failed'
            : 'Copy Debug'}
      </span>
    </button>
  ) : null;

  useEffect(() => {
    if (!isRunning) {
      return;
    }
    const timer = window.setInterval(() => {
      setNowMs(Date.now());
    }, 200);
    return () => {
      window.clearInterval(timer);
    };
  }, [isRunning]);

  if (!latest) {
    return (
      <div
        role="status"
        aria-live="polite"
        className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 bg-white/90 px-3.5 py-2 text-xs text-slate-600 shadow-2xs dark:border-slate-800 dark:bg-slate-900/90 dark:text-slate-400"
      >
        <div className="flex min-w-0 items-center gap-2">
          <Activity className="h-3.5 w-3.5 shrink-0 text-slate-400 dark:text-slate-500" aria-hidden="true" />
          <span className="truncate">
            {isDemo ? (
              <>
                <strong className="font-medium text-slate-700 dark:text-slate-200">
                  Demo Sandbox:
                </strong>{' '}
                Offline synthetic fixture mode (zero outbound network calls).
              </>
            ) : (
              <>
                <strong className="font-medium text-slate-700 dark:text-slate-200">Idle:</strong>{' '}
                Zero background polling — click <strong>Load Recent Runs</strong> or{' '}
                <strong>Search Runs</strong> to contact{' '}
                <code className="font-mono">{tenantFqdn || tenantName}</code>.
              </>
            )}
          </span>
        </div>
        {copyDebugButton}
      </div>
    );
  }

  const liveElapsedMs =
    isRunning && nowMs > latest.startedAtMs ? nowMs - latest.startedAtMs : 0;
  const displayDurationMs =
    latest.status === 'running' ? liveElapsedMs : latest.durationMs ?? null;

  return (
    <div
      role="status"
      aria-live="polite"
      className={`rounded-xl border shadow-2xs transition-colors ${statusContainerStyle(latest.status)}`}
    >
      <div className="flex flex-wrap items-center justify-between gap-2.5 px-3.5 py-2 text-xs">
        <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
          <StatusIcon status={latest.status} />
          <span className="font-semibold">{latest.title}</span>
          {latest.detail ? (
            <span className="truncate text-[11px] opacity-85">{latest.detail}</span>
          ) : null}

          {latest.steps.length > 0 ? (
            <div className="flex flex-wrap items-center gap-1.5">
              {latest.steps.map((step) => (
                <span
                  key={step.id}
                  className="inline-flex items-center gap-1 rounded-md border border-black/10 bg-white/80 px-2 py-0.5 text-[11px] text-slate-700 dark:border-white/10 dark:bg-slate-950/60 dark:text-slate-200"
                  title={step.detail || step.label}
                >
                  <StatusIcon status={step.status} size="sm" />
                  <span className="max-w-[260px] truncate">{step.label}</span>
                  {step.detail ? (
                    <span className="hidden font-mono text-[10px] text-slate-500 dark:text-slate-400 xl:inline">
                      ({step.detail})
                    </span>
                  ) : null}
                  {typeof step.durationMs === 'number' ? (
                    <span className="font-mono text-[10px] opacity-70">
                      {formatElapsedMs(step.durationMs)}
                    </span>
                  ) : null}
                </span>
              ))}
            </div>
          ) : null}
        </div>

        <div className="flex shrink-0 items-center gap-2">
          {typeof latest.httpStatus === 'number' ? (
            <span className="rounded bg-black/5 px-1.5 py-0.5 font-mono text-[10px] font-medium dark:bg-white/10">
              HTTP {latest.httpStatus}
            </span>
          ) : null}
          {latest.code ? (
            <span className="rounded bg-black/5 px-1.5 py-0.5 font-mono text-[10px] font-medium dark:bg-white/10">
              {latest.code}
            </span>
          ) : null}
          {displayDurationMs !== null ? (
            <span className="font-mono text-[11px] font-medium opacity-80">
              {formatElapsedMs(displayDurationMs)}
            </span>
          ) : null}

          <button
            type="button"
            onClick={() => setExpanded((prev) => !prev)}
            aria-expanded={expanded}
            className="inline-flex min-h-7 items-center gap-1 rounded-md border border-black/10 bg-white/80 px-2 py-0.5 text-[11px] font-medium text-slate-700 transition-colors hover:bg-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 dark:border-white/10 dark:bg-slate-950/60 dark:text-slate-200 dark:hover:bg-slate-900"
          >
            <span>Activity ({entries.length})</span>
            {expanded ? (
              <ChevronUp className="h-3 w-3" aria-hidden="true" />
            ) : (
              <ChevronDown className="h-3 w-3" aria-hidden="true" />
            )}
          </button>
          {copyDebugButton}
        </div>
      </div>

      {expanded ? (
        <div className="border-t border-black/10 bg-white/75 px-3.5 py-2.5 text-[11px] text-slate-700 dark:border-white/10 dark:bg-slate-950/60 dark:text-slate-300">
          <div className="mb-2 flex items-center justify-between gap-2">
            <span className="text-[10px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
              Recent Operations ({entries.length})
            </span>
            {onClear ? (
              <button
                type="button"
                onClick={() => {
                  setExpanded(false);
                  onClear();
                }}
                className="inline-flex items-center gap-1 rounded px-2 py-0.5 text-[11px] font-medium text-slate-500 hover:bg-slate-200/70 hover:text-slate-800 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-slate-200"
              >
                <Trash2 className="h-3 w-3" aria-hidden="true" />
                <span>Clear</span>
              </button>
            ) : null}
          </div>

          <ul className="max-h-48 space-y-1.5 overflow-y-auto font-mono text-[11px]">
            {entries.map((entry) => (
              <li
                key={entry.id}
                className="flex flex-wrap items-start justify-between gap-2 rounded-md border border-slate-200/80 bg-white px-2.5 py-1.5 dark:border-slate-800 dark:bg-slate-900"
              >
                <div className="flex min-w-0 flex-1 items-start gap-2">
                  <div className="mt-0.5">
                    <StatusIcon status={entry.status} size="sm" />
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                      <span className="text-[10px] text-slate-400">{entry.timestamp}</span>
                      <span className="font-sans font-semibold text-slate-800 dark:text-slate-100">
                        {entry.title}
                      </span>
                      {entry.detail ? (
                        <span className="font-sans text-slate-600 dark:text-slate-300">
                          — {entry.detail}
                        </span>
                      ) : null}
                    </div>
                    {entry.steps.length > 0 ? (
                      <div className="mt-1 flex flex-wrap gap-2 text-[10px] text-slate-500 dark:text-slate-400">
                        {entry.steps.map((s) => (
                          <span key={s.id} className="inline-flex items-center gap-1">
                            <StatusIcon status={s.status} size="sm" />
                            <span>{s.label}</span>
                            {s.detail ? <span>[{s.detail}]</span> : null}
                          </span>
                        ))}
                      </div>
                    ) : null}
                  </div>
                </div>
                <div className="flex shrink-0 items-center gap-1.5 text-[10px] text-slate-500 dark:text-slate-400">
                  {typeof entry.httpStatus === 'number' ? <span>HTTP {entry.httpStatus}</span> : null}
                  {typeof entry.durationMs === 'number' ? (
                    <span>{formatElapsedMs(entry.durationMs)}</span>
                  ) : null}
                </div>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </div>
  );
}
