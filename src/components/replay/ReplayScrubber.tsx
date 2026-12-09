'use client';

import { useEffect, useId, useMemo, useState } from 'react';
import {
  AlertOctagon,
  AlertTriangle,
  Check,
  ChevronLeft,
  ChevronRight,
  ClipboardList,
  Flame,
  GitBranch,
  GitCompareArrows,
  Layers,
  Link2,
  Pause,
  Play,
  SkipBack,
  SkipForward,
} from 'lucide-react';
import { countTraceExceptionLogs, getStepExceptionLogs } from '@/lib/logs/exceptions';
import { analyzeTraceLatency } from '@/lib/replay/latency';
import { splitTrackingId } from '@/lib/replay/tracking-id';
import type { JourneyTrace } from '@/lib/logs/provider';

interface ReplayScrubberProps {
  trace: JourneyTrace | null;
  activeStepIndex: number | null;
  onChangeStepIndex: (nextIndex: number | null) => void;
  activeTreeName?: string;
  failureTargetLabel?: string;
  failureStepIndex?: number | null;
  onJumpToFailure?: () => void;
  exceptionTargetLabel?: string;
  exceptionTargetCount?: number;
  onJumpToException?: () => void;
  onCopyLink?: () => Promise<boolean>;
  onCopyTicketSummary?: () => Promise<boolean>;
  onCompareRun?: () => void;
  canCompare?: boolean;
}

function formatDurationMs(ms: number): string {
  if (!Number.isFinite(ms) || ms < 0) return '0ms';
  if (ms < 1000) return `${Math.round(ms)}ms`;
  return `${(ms / 1000).toFixed(2)}s`;
}

function formatTimeOnly(iso: string): string {
  const parsed = Date.parse(iso);
  if (!Number.isFinite(parsed)) return iso;
  return new Date(parsed).toLocaleTimeString(undefined, {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}

export function ReplayScrubber({
  trace,
  activeStepIndex,
  onChangeStepIndex,
  activeTreeName,
  failureTargetLabel,
  failureStepIndex,
  onJumpToFailure,
  exceptionTargetLabel,
  exceptionTargetCount,
  onJumpToException,
  onCopyLink,
  onCopyTicketSummary,
  onCompareRun,
  canCompare = false,
}: ReplayScrubberProps) {
  const showAllTooltipId = useId();
  const [playback, setPlayback] = useState<{ trackingId: string; playing: boolean }>({
    trackingId: '',
    playing: false,
  });
  const [copiedAction, setCopiedAction] = useState<'link' | 'ticket' | null>(null);
  const [slowestOpen, setSlowestOpen] = useState(false);

  const currentTrackingId = trace?.run.trackingId ?? '';
  const isPlaying = Boolean(
    trace && trace.steps.length > 0 && playback.trackingId === currentTrackingId && playback.playing,
  );

  const steps = trace?.steps ?? [];
  const totalSteps = steps.length;
  const firstFailureIndex = steps.findIndex((s) => s.isFailure);
  const { totalExceptions, affectedSteps } = countTraceExceptionLogs(trace);
  const firstAffectedExceptionIndex =
    affectedSteps.length > 0 ? steps.indexOf(affectedSteps[0]!) : -1;
  const latencyAnalysis = useMemo(() => analyzeTraceLatency(trace, 5), [trace]);

  useEffect(() => {
    if (!isPlaying || totalSteps === 0) {
      return;
    }

    const timer = window.setTimeout(() => {
      const current = activeStepIndex === null ? -1 : activeStepIndex;
      const next = current + 1;
      if (next >= totalSteps) {
        setPlayback({ trackingId: currentTrackingId, playing: false });
        return;
      }
      onChangeStepIndex(next);
      if (next >= totalSteps - 1) {
        setPlayback({ trackingId: currentTrackingId, playing: false });
      }
    }, 900);

    return () => {
      window.clearTimeout(timer);
    };
  }, [isPlaying, totalSteps, activeStepIndex, currentTrackingId, onChangeStepIndex]);

  if (!trace) {
    return null;
  }

  const activeStep =
    activeStepIndex !== null && activeStepIndex >= 0 && activeStepIndex < totalSteps
      ? steps[activeStepIndex]
      : null;

  function handleTogglePlay() {
    if (totalSteps === 0) return;
    if (isPlaying) {
      setPlayback({ trackingId: currentTrackingId, playing: false });
      return;
    }
    if (activeStepIndex === null || activeStepIndex >= totalSteps - 1) {
      onChangeStepIndex(0);
    }
    setPlayback({ trackingId: currentTrackingId, playing: true });
  }

  function handlePrev() {
    setPlayback({ trackingId: currentTrackingId, playing: false });
    if (totalSteps === 0) return;
    if (activeStepIndex === null) {
      onChangeStepIndex(totalSteps - 1);
      return;
    }
    onChangeStepIndex(Math.max(0, activeStepIndex - 1));
  }

  function handleNext() {
    setPlayback({ trackingId: currentTrackingId, playing: false });
    if (totalSteps === 0) return;
    if (activeStepIndex === null) {
      onChangeStepIndex(0);
      return;
    }
    onChangeStepIndex(Math.min(totalSteps - 1, activeStepIndex + 1));
  }

  function handleFullTrace() {
    setPlayback({ trackingId: currentTrackingId, playing: false });
    onChangeStepIndex(null);
  }

  function handleJumpToFailure() {
    setPlayback({ trackingId: currentTrackingId, playing: false });
    if (onJumpToFailure) {
      onJumpToFailure();
      return;
    }
    if (firstFailureIndex < 0) return;
    onChangeStepIndex(firstFailureIndex);
  }

  function handleJumpToException() {
    setPlayback({ trackingId: currentTrackingId, playing: false });
    if (onJumpToException) {
      onJumpToException();
      return;
    }
    if (firstAffectedExceptionIndex < 0) return;
    onChangeStepIndex(firstAffectedExceptionIndex);
  }

  async function handleCopyAction(kind: 'link' | 'ticket', fn?: () => Promise<boolean>) {
    if (!fn) return;
    const ok = await fn();
    if (!ok) return;
    setCopiedAction(kind);
    window.setTimeout(() => {
      setCopiedAction((prev) => (prev === kind ? null : prev));
    }, 2000);
  }

  const activeStepExceptionCount = activeStep ? getStepExceptionLogs(activeStep).length : 0;
  const trackingIdParts = splitTrackingId(trace.run.trackingId);

  const runStatusBadge =
    trace.run.status === 'success'
      ? 'border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-900/70 dark:bg-emerald-950/60 dark:text-emerald-300'
      : trace.run.status === 'failure'
        ? 'border-rose-200 bg-rose-50 text-rose-800 dark:border-rose-900/70 dark:bg-rose-950/60 dark:text-rose-300'
        : 'border-amber-200 bg-amber-50 text-amber-800 dark:border-amber-900/70 dark:bg-amber-950/60 dark:text-amber-300';

  return (
    <section
      aria-label="Trace replay scrubber"
      className="rounded-xl border border-slate-200 bg-white px-4 py-3 shadow-xs dark:border-slate-800 dark:bg-slate-900"
    >
      {/* Top run summary */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200/80 pb-2.5 dark:border-slate-800">
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <span className={`rounded-full border px-2.5 py-0.5 font-semibold capitalize ${runStatusBadge}`}>
            {trace.run.status}
          </span>
          {totalExceptions > 0 ? (
            <span
              className="inline-flex items-center gap-1 rounded-full border border-orange-300 bg-orange-50 px-2.5 py-0.5 font-semibold text-orange-900 dark:border-orange-800 dark:bg-orange-950/60 dark:text-orange-200"
              title={`High-priority exceptions logged in: ${affectedSteps
                .map((s) => `${s.displayName} (#${s.index})`)
                .join(', ')}`}
            >
              <AlertTriangle className="h-3 w-3 shrink-0" aria-hidden="true" />
              <span>
                {totalExceptions} Log Exception{totalExceptions === 1 ? '' : 's'}
              </span>
            </span>
          ) : null}
          <span className="font-semibold text-slate-900 dark:text-slate-100">
            {trace.run.principal ? trace.run.principal : 'Anonymous'}
          </span>
          <span className="text-slate-400" aria-hidden="true">
            •
          </span>
          <span
            data-testid="scrubber-tracking-id"
            className="rounded-md border border-slate-200 bg-slate-50 px-2 py-0.5 font-mono text-[11px] text-slate-600 dark:border-slate-700 dark:bg-slate-800/80 dark:text-slate-300"
          >
            {trackingIdParts.prefix}
            <strong className="font-bold text-blue-700 dark:text-blue-300">
              {trackingIdParts.suffix}
            </strong>
          </span>
          <span className="text-slate-400" aria-hidden="true">
            •
          </span>
          <span className="text-slate-600 dark:text-slate-400">
            {formatDurationMs(trace.run.durationMs)} ({totalSteps} step{totalSteps === 1 ? '' : 's'})
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {onJumpToException ||
          (affectedSteps.length > 0 && !onJumpToFailure && firstFailureIndex < 0) ? (
            <button
              type="button"
              onClick={handleJumpToException}
              title={`Jump to Exception (${
                exceptionTargetLabel ??
                (affectedSteps[0]
                  ? `${affectedSteps[0].displayName} #${affectedSteps[0].index}`
                  : '')
              })`}
              className="inline-flex min-h-8 items-center gap-1.5 rounded-lg border border-orange-400 bg-orange-50 px-2.5 py-1 text-xs font-semibold text-orange-900 transition-colors hover:bg-orange-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-orange-600 dark:border-orange-700 dark:bg-orange-950/60 dark:text-orange-200 dark:hover:bg-orange-900/60"
            >
              <AlertTriangle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span className="max-w-[240px] truncate">
                Jump to Exception (
                {exceptionTargetLabel ??
                  (affectedSteps[0]
                    ? `${affectedSteps[0].displayName} #${affectedSteps[0].index}`
                    : '')}
                {exceptionTargetCount && exceptionTargetCount > 1
                  ? ` · 1/${exceptionTargetCount}`
                  : ''}
                )
              </span>
            </button>
          ) : null}

          {firstFailureIndex >= 0 || Boolean(onJumpToFailure) ? (
            <button
              type="button"
              onClick={handleJumpToFailure}
              title={`Jump to Failure (${failureTargetLabel ?? `#${steps[firstFailureIndex]?.index ?? ''}`})`}
              className="inline-flex min-h-8 items-center gap-1.5 rounded-lg border border-rose-300 bg-rose-50 px-2.5 py-1 text-xs font-semibold text-rose-800 transition-colors hover:bg-rose-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-rose-600 dark:border-rose-800 dark:bg-rose-950/60 dark:text-rose-200 dark:hover:bg-rose-900/60"
            >
              <AlertOctagon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span className="max-w-[220px] truncate">
                Jump to Failure (
                {failureTargetLabel ?? `#${steps[firstFailureIndex]?.index ?? ''}`})
              </span>
            </button>
          ) : null}

          {latencyAnalysis.slowestSteps.length > 0 && latencyAnalysis.maxStepDurationMs > 0 ? (
            <div className="relative">
              <button
                type="button"
                onClick={() => setSlowestOpen((prev) => !prev)}
                aria-expanded={slowestOpen}
                title="View top slowest steps in this run"
                className={`inline-flex min-h-8 items-center gap-1.5 rounded-lg border px-2.5 py-1 text-xs font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 ${
                  slowestOpen
                    ? 'border-orange-400 bg-orange-50 text-orange-900 dark:border-orange-700 dark:bg-orange-950/60 dark:text-orange-200'
                    : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700'
                }`}
              >
                <Flame className="h-3.5 w-3.5 text-orange-500" aria-hidden="true" />
                <span>Slowest: {formatDurationMs(latencyAnalysis.maxStepDurationMs)}</span>
              </button>

              {slowestOpen ? (
                <div
                  role="region"
                  aria-label="Top latency steps"
                  className="absolute right-0 top-full z-40 mt-1.5 w-80 rounded-xl border border-slate-200 bg-white p-3 shadow-xl dark:border-slate-700 dark:bg-slate-900"
                >
                  <div className="mb-2 flex items-center justify-between text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                    <span>Top Latency Contributors</span>
                    <button
                      type="button"
                      onClick={() => setSlowestOpen(false)}
                      className="text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
                    >
                      Close
                    </button>
                  </div>
                  <ul className="space-y-1.5">
                    {latencyAnalysis.slowestSteps.map((entry) => (
                      <li key={`${entry.stepArrayIndex}-${entry.nodeId}`}>
                        <button
                          type="button"
                          onClick={() => {
                            onChangeStepIndex(entry.stepArrayIndex);
                            setSlowestOpen(false);
                          }}
                          className="flex w-full items-center justify-between gap-2 rounded-lg border border-slate-200/80 bg-slate-50 px-2.5 py-1.5 text-left text-xs transition-colors hover:border-blue-300 hover:bg-blue-50/70 dark:border-slate-800 dark:bg-slate-950/60 dark:hover:border-blue-700 dark:hover:bg-blue-950/40"
                        >
                          <span className="min-w-0 truncate font-medium text-slate-900 dark:text-slate-100">
                            <span className="mr-1 font-mono text-blue-700 dark:text-blue-300">
                              #{entry.stepNumber}
                            </span>
                            {entry.displayName}
                          </span>
                          <span className="shrink-0 font-mono text-[11px] font-semibold text-orange-700 dark:text-orange-300">
                            +{formatDurationMs(entry.durationMs)} ({entry.pctOfTotal}%)
                          </span>
                        </button>
                      </li>
                    ))}
                  </ul>
                </div>
              ) : null}
            </div>
          ) : null}

          {canCompare && onCompareRun ? (
            <button
              type="button"
              onClick={onCompareRun}
              title="Compare this run side-by-side with another run"
              className="inline-flex min-h-8 items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
            >
              <GitCompareArrows className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Compare</span>
            </button>
          ) : null}

          {onCopyTicketSummary ? (
            <button
              type="button"
              onClick={() => void handleCopyAction('ticket', onCopyTicketSummary)}
              title="Copy sanitized Markdown incident summary for Slack, Jira, or ServiceNow"
              className="inline-flex min-h-8 items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
            >
              {copiedAction === 'ticket' ? (
                <Check className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
              ) : (
                <ClipboardList className="h-3.5 w-3.5" aria-hidden="true" />
              )}
              <span>{copiedAction === 'ticket' ? 'Copied Ticket' : 'Copy Ticket'}</span>
            </button>
          ) : null}

          {onCopyLink ? (
            <button
              type="button"
              onClick={() => void handleCopyAction('link', onCopyLink)}
              title="Copy direct shareable URL to this run and step"
              className="inline-flex min-h-8 items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
            >
              {copiedAction === 'link' ? (
                <Check className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
              ) : (
                <Link2 className="h-3.5 w-3.5" aria-hidden="true" />
              )}
              <span>{copiedAction === 'link' ? 'Link Copied' : 'Copy Link'}</span>
            </button>
          ) : null}

          <div className="group relative">
            <button
              type="button"
              onClick={handleFullTrace}
              aria-pressed={activeStepIndex === null}
              aria-describedby={showAllTooltipId}
              className={`inline-flex min-h-8 items-center gap-1.5 rounded-lg border px-2.5 py-1 text-xs font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 ${
                activeStepIndex === null
                  ? 'border-blue-600 bg-blue-600 text-white'
                  : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700'
              }`}
            >
              <Layers className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Show All Steps</span>
            </button>
            <div
              id={showAllTooltipId}
              role="tooltip"
              className="pointer-events-none absolute right-0 top-full z-30 mt-2 w-64 rounded-lg border border-slate-700/80 bg-slate-900 px-3 py-2 text-left text-[11px] font-normal leading-relaxed text-slate-100 opacity-0 shadow-lg transition-opacity duration-150 group-hover:opacity-100 group-focus-within:opacity-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
            >
              {activeStepIndex === null
                ? `Showing all ${totalSteps} executed steps on the canvas at once. Use Play, Prev/Next, or the slider below to replay step-by-step.`
                : `Exit step-by-step replay and highlight all ${totalSteps} executed steps on the canvas at once.`}
            </div>
          </div>
        </div>
      </div>

      {/* Step playback controls + slider */}
      {totalSteps > 0 ? (
        <div className="mt-2.5 flex flex-wrap items-center gap-3">
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => {
                setPlayback({ trackingId: currentTrackingId, playing: false });
                onChangeStepIndex(0);
              }}
              aria-label="First step"
              className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-slate-300 bg-white text-slate-700 transition-colors hover:bg-slate-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
            >
              <SkipBack className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
            <button
              type="button"
              onClick={handlePrev}
              disabled={activeStepIndex === 0}
              aria-label="Previous step"
              className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-slate-300 bg-white text-slate-700 transition-colors hover:bg-slate-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 disabled:opacity-45 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
            >
              <ChevronLeft className="h-4 w-4" aria-hidden="true" />
            </button>
            <button
              type="button"
              onClick={handleTogglePlay}
              aria-label={isPlaying ? 'Pause replay' : 'Play replay'}
              className="inline-flex h-8 min-w-[74px] items-center justify-center gap-1 rounded-lg bg-blue-600 px-2.5 text-xs font-semibold text-white transition-colors hover:bg-blue-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600"
            >
              {isPlaying ? (
                <>
                  <Pause className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Pause</span>
                </>
              ) : (
                <>
                  <Play className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Play</span>
                </>
              )}
            </button>
            <button
              type="button"
              onClick={handleNext}
              disabled={activeStepIndex !== null && activeStepIndex >= totalSteps - 1}
              aria-label="Next step"
              className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-slate-300 bg-white text-slate-700 transition-colors hover:bg-slate-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 disabled:opacity-45 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
            >
              <ChevronRight className="h-4 w-4" aria-hidden="true" />
            </button>
            <button
              type="button"
              onClick={() => {
                setPlayback({ trackingId: currentTrackingId, playing: false });
                onChangeStepIndex(totalSteps - 1);
              }}
              aria-label="Last step"
              className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-slate-300 bg-white text-slate-700 transition-colors hover:bg-slate-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
            >
              <SkipForward className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          </div>

          <div className="flex min-w-[200px] flex-1 items-center gap-3">
            <label htmlFor="replay-step-slider" className="sr-only">
              Replay step index
            </label>
            <input
              id="replay-step-slider"
              type="range"
              min={0}
              max={totalSteps - 1}
              step={1}
              value={activeStepIndex === null ? totalSteps - 1 : activeStepIndex}
              onChange={(e) => {
                setPlayback({ trackingId: currentTrackingId, playing: false });
                onChangeStepIndex(Number.parseInt(e.target.value, 10));
              }}
              className="h-2 w-full cursor-pointer accent-blue-600"
            />
            <span className="shrink-0 font-mono text-xs font-semibold text-slate-700 dark:text-slate-200">
              {activeStepIndex === null
                ? `All ${totalSteps} steps`
                : `Step ${activeStepIndex + 1} / ${totalSteps}`}
            </span>
          </div>

          {activeStep ? (
            <div className="flex flex-wrap items-center gap-2 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1 text-xs dark:border-slate-800 dark:bg-slate-950/60">
              <span className="font-mono font-bold text-blue-700 dark:text-blue-300">
                #{activeStep.index}
              </span>
              {activeTreeName ? (
                <span
                  className="inline-flex items-center gap-1 rounded bg-blue-100 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-blue-800 dark:bg-blue-950/80 dark:text-blue-200"
                  title={`Current journey tree: ${activeTreeName}`}
                >
                  <GitBranch className="h-2.5 w-2.5 shrink-0" aria-hidden="true" />
                  <span>{activeTreeName}</span>
                </span>
              ) : null}
              <span className="font-medium text-slate-900 dark:text-slate-100">
                {activeStep.displayName}
              </span>
              {activeStep.nodeOutcome ? (
                <span
                  className={`rounded px-1.5 py-0.5 font-mono text-[10px] font-semibold ${
                    activeStep.isFailure ||
                    (failureStepIndex !== null &&
                      failureStepIndex !== undefined &&
                      activeStepIndex === failureStepIndex)
                      ? 'bg-rose-100 text-rose-800 dark:bg-rose-900/60 dark:text-rose-200'
                      : 'bg-emerald-100 text-emerald-800 dark:bg-emerald-900/60 dark:text-emerald-200'
                  }`}
                >
                  {activeStep.nodeOutcome}
                </span>
              ) : null}
              {activeStepExceptionCount > 0 ? (
                <span className="rounded bg-orange-700 px-1.5 py-0.5 font-mono text-[10px] font-bold text-white">
                  {activeStepExceptionCount === 1
                    ? 'Exception'
                    : `${activeStepExceptionCount} Exceptions`}
                </span>
              ) : null}
              <span className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
                +{formatDurationMs(activeStep.durationFromPrevMs)} @ {formatTimeOnly(activeStep.timestamp)}
              </span>
            </div>
          ) : null}
        </div>
      ) : (
        <p className="mt-2 text-xs text-slate-500 dark:text-slate-400">
          No step events were correlated for this trackingId.
        </p>
      )}
    </section>
  );
}
