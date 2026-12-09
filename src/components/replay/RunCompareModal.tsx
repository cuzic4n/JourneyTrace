'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  GitCompareArrows,
  Loader2,
  X,
  XCircle,
} from 'lucide-react';
import type { JourneyTrace } from '@/lib/logs/provider';
import { formatLatencyMs } from '@/lib/replay/latency';
import { compareJourneyTraces, type StepDiffKind } from '@/lib/replay/run-diff';
import { splitTrackingId } from '@/lib/replay/tracking-id';

function formatSignedDurationMs(deltaMs: number): string {
  const sign = deltaMs > 0 ? '+' : deltaMs < 0 ? '-' : '';
  return `${sign}${formatLatencyMs(Math.abs(deltaMs))}`;
}

function StatusPill({ status }: { status: JourneyTrace['run']['status'] }) {
  if (status === 'success') {
    return (
      <span className="inline-flex items-center gap-1 rounded-full border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[11px] font-semibold text-emerald-800 dark:border-emerald-900/70 dark:bg-emerald-950/60 dark:text-emerald-300">
        <CheckCircle2 className="h-3 w-3" aria-hidden="true" />
        <span>Success</span>
      </span>
    );
  }
  if (status === 'failure') {
    return (
      <span className="inline-flex items-center gap-1 rounded-full border border-rose-200 bg-rose-50 px-2 py-0.5 text-[11px] font-semibold text-rose-800 dark:border-rose-900/70 dark:bg-rose-950/60 dark:text-rose-300">
        <XCircle className="h-3 w-3" aria-hidden="true" />
        <span>Failure</span>
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 rounded-full border border-amber-200 bg-amber-50 px-2 py-0.5 text-[11px] font-semibold text-amber-800 dark:border-amber-900/70 dark:bg-amber-950/60 dark:text-amber-300">
      <span>Abandoned</span>
    </span>
  );
}

function diffBadge(kind: StepDiffKind): { label: string; style: string } {
  switch (kind) {
    case 'diverged':
      return {
        label: 'Path Diverged',
        style:
          'border-rose-300 bg-rose-100 text-rose-900 dark:border-rose-800 dark:bg-rose-950/80 dark:text-rose-200',
      };
    case 'outcome_changed':
      return {
        label: 'Outcome Changed',
        style:
          'border-amber-300 bg-amber-100 text-amber-900 dark:border-amber-800 dark:bg-amber-950/80 dark:text-amber-200',
      };
    case 'only_baseline':
      return {
        label: 'Only Run A',
        style:
          'border-slate-300 bg-slate-100 text-slate-800 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200',
      };
    case 'only_target':
      return {
        label: 'Only Run B',
        style:
          'border-blue-300 bg-blue-100 text-blue-900 dark:border-blue-800 dark:bg-blue-950/80 dark:text-blue-200',
      };
    default:
      return {
        label: 'Match',
        style:
          'border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-900/70 dark:bg-emerald-950/60 dark:text-emerald-300',
      };
  }
}

export interface RunCompareContentProps {
  baseline: JourneyTrace;
  target: JourneyTrace;
}

export function RunCompareContent({ baseline, target }: RunCompareContentProps) {
  const [onlyDifferences, setOnlyDifferences] = useState(false);
  const diff = useMemo(() => compareJourneyTraces(baseline, target), [baseline, target]);

  const rows = onlyDifferences
    ? diff.rows.filter((row) => row.kind !== 'same')
    : diff.rows;

  const baseParts = splitTrackingId(baseline.run.trackingId);
  const targetParts = splitTrackingId(target.run.trackingId);

  return (
    <div className="space-y-4">
      {/* Side-by-side summary cards */}
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="rounded-xl border border-slate-200 bg-slate-50/80 p-3.5 dark:border-slate-800 dark:bg-slate-950/60">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
              Run A (Current)
            </span>
            <StatusPill status={baseline.run.status} />
          </div>
          <div className="mt-1 font-mono text-xs font-semibold text-slate-900 dark:text-slate-100">
            {baseline.run.treeName}
          </div>
          <div className="mt-1 truncate font-mono text-[11px] text-slate-600 dark:text-slate-300">
            {baseParts.prefix}
            <strong className="text-blue-700 dark:text-blue-300">{baseParts.suffix}</strong>
          </div>
          <div className="mt-2 flex flex-wrap gap-3 text-xs text-slate-600 dark:text-slate-400">
            <span>{baseline.run.principal ?? 'Anonymous'}</span>
            <span>{formatLatencyMs(baseline.run.durationMs)}</span>
            <span>{baseline.steps.length} steps</span>
          </div>
        </div>

        <div className="rounded-xl border border-slate-200 bg-slate-50/80 p-3.5 dark:border-slate-800 dark:bg-slate-950/60">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
              Run B (Comparison)
            </span>
            <StatusPill status={target.run.status} />
          </div>
          <div className="mt-1 font-mono text-xs font-semibold text-slate-900 dark:text-slate-100">
            {target.run.treeName}
          </div>
          <div className="mt-1 truncate font-mono text-[11px] text-slate-600 dark:text-slate-300">
            {targetParts.prefix}
            <strong className="text-blue-700 dark:text-blue-300">{targetParts.suffix}</strong>
          </div>
          <div className="mt-2 flex flex-wrap gap-3 text-xs text-slate-600 dark:text-slate-400">
            <span>{target.run.principal ?? 'Anonymous'}</span>
            <span>
              {formatLatencyMs(target.run.durationMs)}{' '}
              <span className="font-mono text-[11px] font-semibold text-slate-800 dark:text-slate-200">
                ({formatSignedDurationMs(diff.durationDeltaMs)})
              </span>
            </span>
            <span>{target.steps.length} steps</span>
          </div>
        </div>
      </div>

      {/* Divergence callout */}
      {diff.firstDivergenceSummary ? (
        <div
          role="status"
          className="flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50/90 px-3.5 py-2.5 text-xs text-amber-950 dark:border-amber-900/70 dark:bg-amber-950/40 dark:text-amber-100"
        >
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-700 dark:text-amber-300" aria-hidden="true" />
          <span>{diff.firstDivergenceSummary}</span>
        </div>
      ) : (
        <div
          role="status"
          className="flex items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50/80 px-3.5 py-2.5 text-xs text-emerald-900 dark:border-emerald-900/70 dark:bg-emerald-950/40 dark:text-emerald-200"
        >
          <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
          <span>Both runs followed the exact same node sequence and outcomes.</span>
        </div>
      )}

      {/* Filter toggle */}
      <div className="flex items-center justify-between">
        <span className="text-xs font-medium text-slate-600 dark:text-slate-400">
          Showing {rows.length} of {diff.rows.length} aligned steps
        </span>
        <label className="inline-flex cursor-pointer items-center gap-2 text-xs font-medium text-slate-700 dark:text-slate-200">
          <input
            type="checkbox"
            checked={onlyDifferences}
            onChange={(e) => setOnlyDifferences(e.target.checked)}
            className="h-3.5 w-3.5 accent-blue-600"
          />
          <span>Differences only</span>
        </label>
      </div>

      {/* Step diff table */}
      <div className="overflow-x-auto rounded-xl border border-slate-200 dark:border-slate-800">
        <table className="w-full border-collapse text-left text-xs">
          <thead className="border-b border-slate-200 bg-slate-50 text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:border-slate-800 dark:bg-slate-950 dark:text-slate-400">
            <tr>
              <th scope="col" className="px-3 py-2">
                #
              </th>
              <th scope="col" className="px-3 py-2">
                Run A Step &amp; Outcome
              </th>
              <th scope="col" className="px-3 py-2">
                Diff
              </th>
              <th scope="col" className="px-3 py-2">
                Run B Step &amp; Outcome
              </th>
              <th scope="col" className="px-3 py-2 text-right">
                Delta
              </th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-200 bg-white dark:divide-slate-800 dark:bg-slate-900">
            {rows.map((row) => {
              const badge = diffBadge(row.kind);
              const isFirst = row.index === diff.firstDivergenceIndex;
              return (
                <tr
                  key={row.index}
                  className={
                    isFirst
                      ? 'bg-amber-50/70 dark:bg-amber-950/30'
                      : row.kind === 'diverged'
                        ? 'bg-rose-50/40 dark:bg-rose-950/20'
                        : ''
                  }
                >
                  <td className="whitespace-nowrap px-3 py-2 font-mono font-semibold text-slate-500 dark:text-slate-400">
                    #{row.index + 1}
                  </td>
                  <td className="px-3 py-2">
                    {row.baseline ? (
                      <div className="space-y-0.5">
                        <div className="font-medium text-slate-900 dark:text-slate-100">
                          {row.baseline.displayName}
                        </div>
                        <div className="flex flex-wrap items-center gap-1.5 font-mono text-[10px] text-slate-500 dark:text-slate-400">
                          <span>{row.baseline.nodeType}</span>
                          {row.baseline.nodeOutcome ? (
                            <span className="rounded bg-slate-100 px-1 py-0.5 font-semibold text-slate-800 dark:bg-slate-800 dark:text-slate-200">
                              {row.baseline.nodeOutcome}
                            </span>
                          ) : null}
                          <span>+{formatLatencyMs(row.baseline.durationFromPrevMs)}</span>
                        </div>
                      </div>
                    ) : (
                      <span className="italic text-slate-400">—</span>
                    )}
                  </td>
                  <td className="whitespace-nowrap px-3 py-2">
                    <span
                      className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-semibold ${badge.style}`}
                    >
                      {row.kind === 'diverged' ? (
                        <ArrowRight className="h-2.5 w-2.5" aria-hidden="true" />
                      ) : null}
                      <span>{badge.label}</span>
                    </span>
                  </td>
                  <td className="px-3 py-2">
                    {row.target ? (
                      <div className="space-y-0.5">
                        <div className="font-medium text-slate-900 dark:text-slate-100">
                          {row.target.displayName}
                        </div>
                        <div className="flex flex-wrap items-center gap-1.5 font-mono text-[10px] text-slate-500 dark:text-slate-400">
                          <span>{row.target.nodeType}</span>
                          {row.target.nodeOutcome ? (
                            <span className="rounded bg-slate-100 px-1 py-0.5 font-semibold text-slate-800 dark:bg-slate-800 dark:text-slate-200">
                              {row.target.nodeOutcome}
                            </span>
                          ) : null}
                          <span>+{formatLatencyMs(row.target.durationFromPrevMs)}</span>
                        </div>
                      </div>
                    ) : (
                      <span className="italic text-slate-400">—</span>
                    )}
                  </td>
                  <td className="whitespace-nowrap px-3 py-2 text-right font-mono text-[11px] text-slate-600 dark:text-slate-300">
                    {row.durationDeltaMs !== null
                      ? formatSignedDurationMs(row.durationDeltaMs)
                      : '—'}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}

interface RunCompareModalProps {
  open: boolean;
  baseline: JourneyTrace | null;
  target: JourneyTrace | null;
  loading: boolean;
  error: string | null;
  onClose: () => void;
}

export function RunCompareModal({
  open,
  baseline,
  target,
  loading,
  error,
  onClose,
}: RunCompareModalProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const pressedOutsideRef = useRef(false);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (!open) {
      if (dialog.open) dialog.close();
      return;
    }
    if (!dialog.open) {
      dialog.showModal();
    }
  }, [open]);

  function isPointerOutside(clientX: number, clientY: number, el: HTMLDialogElement): boolean {
    const rect = el.getBoundingClientRect();
    return (
      clientX < rect.left ||
      clientX > rect.right ||
      clientY < rect.top ||
      clientY > rect.bottom
    );
  }

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby="run-compare-title"
      {...({ closedby: 'any' } as Record<string, string>)}
      onClose={onClose}
      onPointerDown={(e) => {
        const el = dialogRef.current;
        pressedOutsideRef.current = el ? isPointerOutside(e.clientX, e.clientY, el) : false;
      }}
      onPointerUp={(e) => {
        const el = dialogRef.current;
        if (pressedOutsideRef.current && el && isPointerOutside(e.clientX, e.clientY, el)) {
          el.close();
        }
        pressedOutsideRef.current = false;
      }}
      className="m-auto max-h-[90vh] w-full max-w-5xl rounded-2xl border border-slate-200 bg-white p-0 text-slate-900 shadow-2xl open:flex open:flex-col dark:border-slate-800 dark:bg-slate-900 dark:text-slate-100"
    >
      <div className="flex items-center justify-between gap-3 border-b border-slate-200 px-5 py-3.5 dark:border-slate-800">
        <div className="flex items-center gap-2.5">
          <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-blue-50 text-blue-700 dark:bg-blue-950/70 dark:text-blue-300">
            <GitCompareArrows className="h-4 w-4" aria-hidden="true" />
          </div>
          <div>
            <h2 id="run-compare-title" className="text-sm font-semibold">
              Side-by-Side Run Comparison
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Compare execution paths, outcomes, exceptions, and latency deltas
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={() => dialogRef.current?.close()}
          aria-label="Close comparison dialog"
          className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-slate-300 bg-white text-slate-600 transition-colors hover:bg-slate-100 hover:text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300 dark:hover:bg-slate-700"
        >
          <X className="h-4 w-4" aria-hidden="true" />
        </button>
      </div>

      <div className="flex-1 overflow-y-auto p-5">
        {loading ? (
          <div className="flex items-center justify-center gap-2.5 py-12 text-sm text-slate-600 dark:text-slate-300">
            <Loader2 className="h-5 w-5 animate-spin text-blue-600" aria-hidden="true" />
            <span>Loading comparison trace from AIC…</span>
          </div>
        ) : error ? (
          <div
            role="alert"
            className="flex items-start gap-2 rounded-lg border border-rose-200 bg-rose-50 p-3 text-xs text-rose-800 dark:border-rose-900/70 dark:bg-rose-950/50 dark:text-rose-200"
          >
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{error}</span>
          </div>
        ) : baseline && target ? (
          <RunCompareContent baseline={baseline} target={target} />
        ) : null}
      </div>
    </dialog>
  );
}
