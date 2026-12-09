'use client';

import '@xyflow/react/dist/style.css';

import { memo, useCallback, useMemo, useState, type MouseEvent as ReactMouseEvent } from 'react';
import Link from 'next/link';
import {
  Background,
  BaseEdge,
  Controls,
  EdgeLabelRenderer,
  MiniMap,
  ReactFlow,
  ReactFlowProvider,
  getBezierPath,
  type EdgeProps,
  type EdgeTypes,
  type NodeTypes,
  type OnNodeDrag,
  type OnNodesChange,
} from '@xyflow/react';
import {
  AlertCircle,
  ChevronRight,
  Clock,
  Flame,
  FlaskConical,
  GitBranch,
  Info,
  Layers,
  Loader2,
  Lock,
  Play,
  RefreshCw,
  RotateCcw,
  Settings,
  Sparkles,
  Terminal,
} from 'lucide-react';
import type { UserRole } from '@/db/schema';
import type { JourneyBundle } from '@/lib/aic/journeys';
import {
  buildReactFlowGraph,
  type JourneyFlowEdge,
  type JourneyFlowNode,
  type JourneyNodeData,
} from '@/lib/graph/builder';
import {
  computeEdgeAvoidanceOffset,
  computeReadableNodePositions,
  formatOutcomeLabel,
} from '@/lib/graph/layout';
import {
  mergeLivePositions,
  mergeNodeDimensions,
  mergeSettledPositions,
  updateDraggingNodeIds,
  type NodeDimensionsMap,
  type NodePositionMap,
} from '@/lib/graph/canvas-drag';
import { getStepExceptionLogs, isExceptionDebugLog } from '@/lib/logs/exceptions';
import { analyzeTraceLatency } from '@/lib/replay/latency';
import { splitTrackingId } from '@/lib/replay/tracking-id';
import type { JourneyTrace } from '@/lib/logs/provider';
import { getLogSourceCategory, type DebugLogSource } from '@/lib/logs/sources';
import { InnerTreeNavigationContext, JourneyNodeCard } from './JourneyNodeCard';

interface JourneyCanvasProps {
  journey: JourneyBundle | null;
  trace: JourneyTrace | null;
  activeStepIndex: number | null;
  selectedNodeId: string | null;
  subTreePath?: string[];
  userRole: UserRole;
  isDemo: boolean;
  tenantName?: string;
  tenantFqdn?: string;
  tenantRealm?: string;
  canManageTenants?: boolean;
  searching?: boolean;
  loadingJourney: boolean;
  loadingMessage?: string | null;
  journeyError: string | null;
  syncingTree: boolean;
  onSelectNode: (nodeId: string, activeBundle: JourneyBundle) => void;
  onSelectStepIndex?: (stepIndex: number) => void;
  onActiveBundleChange?: (activeBundle: JourneyBundle) => void;
  onSubTreePathChange?: (nextPath: string[], activeBundle: JourneyBundle) => void;
  onSyncTree?: (treeName: string) => void;
  onRetryJourney?: () => void;
  onLoadRecentRuns?: () => void;
  recentWindowLabel?: string;
  onSwitchToDemo?: () => void;
}

const JourneyEdgeComponent = memo(function JourneyEdgeComponent({
  id,
  sourceX,
  sourceY,
  targetX,
  targetY,
  sourcePosition,
  targetPosition,
  label,
  style,
  markerEnd,
  labelStyle,
  labelBgStyle,
  data,
}: EdgeProps<JourneyFlowEdge>) {
  const isSelfLoop = Boolean(data?.isSelfLoop);
  const parallelIndex = data?.parallelIndex ?? 0;
  const parallelTotal = data?.parallelTotal ?? 1;
  const avoidanceOffset = data?.avoidanceOffset ?? 0;
  const isTraversed = Boolean(data?.traversed || data?.isActive || data?.isFailure);

  let edgePath: string;
  let labelX: number;
  let labelY: number;

  if (isSelfLoop) {
    // Draw a crisp overhead loop arc above the node so self-retries (e.g. PollingWaitNode) are readable
    const arcHeight = 82;
    const startX = sourceX;
    const startY = sourceY - 12;
    const endX = targetX;
    const endY = targetY - 12;
    const midX = (startX + endX) / 2;
    edgePath = `M ${startX} ${startY} C ${startX + 45} ${startY - arcHeight}, ${endX - 45} ${endY - arcHeight}, ${endX} ${endY}`;
    labelX = midX;
    labelY = Math.min(startY, endY) - arcHeight * 0.72;
  } else if (Math.abs(avoidanceOffset) > 1) {
    const midX = (sourceX + targetX) / 2;
    const straightMidY = (sourceY + targetY) / 2;
    const controlY = straightMidY + avoidanceOffset * 2;
    edgePath = `M ${sourceX} ${sourceY} Q ${midX} ${controlY} ${targetX} ${targetY}`;
    labelX = midX;
    labelY = straightMidY + avoidanceOffset;
  } else if (parallelTotal > 1 && !data?.outcome) {
    const offset = (parallelIndex - (parallelTotal - 1) / 2) * 44;
    const midX = (sourceX + targetX) / 2;
    const midY = (sourceY + targetY) / 2 + offset;
    edgePath = `M ${sourceX} ${sourceY} Q ${midX} ${midY} ${targetX} ${targetY}`;
    labelX = midX;
    labelY = (sourceY + 2 * midY + targetY) / 4;
  } else {
    const [bezierPath, bx, by] = getBezierPath({
      sourceX,
      sourceY,
      sourcePosition,
      targetX,
      targetY,
      targetPosition,
    });
    edgePath = bezierPath;
    labelX = bx;
    labelY = by;
  }

  const labelStr = typeof label === 'string' && label.length > 0 ? label : null;
  const showFloatingLabel = Boolean(labelStr && (isSelfLoop || !data?.outcome));

  return (
    <>
      <BaseEdge id={id} path={edgePath} markerEnd={markerEnd} style={style} />
      {showFloatingLabel && labelStr ? (
        <EdgeLabelRenderer>
          <div
            style={{
              position: 'absolute',
              transform: `translate(-50%, -50%) translate(${labelX}px, ${labelY}px)`,
              pointerEvents: 'none',
              zIndex: isTraversed ? 20 : 4,
              backgroundColor:
                typeof labelBgStyle?.fill === 'string' ? labelBgStyle.fill : '#1e293b',
              opacity:
                typeof labelBgStyle?.fillOpacity === 'number'
                  ? labelBgStyle.fillOpacity
                  : isTraversed
                    ? 0.94
                    : 0.72,
              color: typeof labelStyle?.fill === 'string' ? labelStyle.fill : '#f8fafc',
              fontSize: 10,
              fontWeight: labelStyle?.fontWeight ?? 600,
            }}
            title={labelStr}
            className="nodrag nopan rounded-md border border-white/15 px-1.5 py-0.5 font-mono leading-tight shadow-xs"
          >
            {formatOutcomeLabel(labelStr)}
          </div>
        </EdgeLabelRenderer>
      ) : null}
    </>
  );
});

const NODE_TYPES: NodeTypes = {
  journeyNode: JourneyNodeCard,
};

const EDGE_TYPES: EdgeTypes = {
  journeyEdge: JourneyEdgeComponent,
};

const FIT_VIEW_OPTIONS = { padding: 0.16, maxZoom: 1.15 };

function miniMapNodeColor(node: JourneyFlowNode): string {
  const data = node.data as JourneyNodeData | undefined;
  switch (data?.visualState) {
    case 'active':
      return '#2563eb';
    case 'failed':
      return '#e11d48';
    case 'retried':
      return '#f59e0b';
    case 'exception':
      return '#ea580c';
    case 'completed':
      return '#10b981';
    default:
      return '#94a3b8';
  }
}

function formatFallbackDurationMs(ms: number): string {
  if (!Number.isFinite(ms) || ms < 0) return '0ms';
  if (ms < 1000) return `${Math.round(ms)}ms`;
  return `${(ms / 1000).toFixed(2)}s`;
}

function getFallbackLogLevelBadge(level: string): string {
  const upper = level.toUpperCase();
  if (upper === 'ERROR' || upper === 'FATAL' || upper === 'SEVERE') {
    return 'bg-rose-100 text-rose-800 dark:bg-rose-900/70 dark:text-rose-200';
  }
  if (upper === 'WARN' || upper === 'WARNING') {
    return 'bg-amber-100 text-amber-800 dark:bg-amber-900/70 dark:text-amber-200';
  }
  return 'bg-slate-200 text-slate-700 dark:bg-slate-800 dark:text-slate-300';
}

function getFallbackLogSourceBadge(logSource: DebugLogSource | undefined): string {
  if (!logSource) {
    return 'bg-blue-100 text-blue-800 dark:bg-blue-900/70 dark:text-blue-200';
  }
  const cat = getLogSourceCategory(logSource);
  if (cat === 'idm') {
    return 'bg-teal-100 text-teal-800 dark:bg-teal-900/70 dark:text-teal-200';
  }
  if (cat === 'platform') {
    return 'bg-amber-100 text-amber-800 dark:bg-amber-900/70 dark:text-amber-200';
  }
  if (cat === 'ws') {
    return 'bg-violet-100 text-violet-800 dark:bg-violet-900/70 dark:text-violet-200';
  }
  return 'bg-blue-100 text-blue-800 dark:bg-blue-900/70 dark:text-blue-200';
}

function TransactionTraceFallbackView({
  trace,
  activeStepIndex,
  userRole,
  journeyError,
  onRetryJourney,
  onSelectStepIndex,
}: {
  trace: JourneyTrace;
  activeStepIndex: number | null;
  userRole: UserRole;
  journeyError: string | null;
  onRetryJourney?: () => void;
  onSelectStepIndex?: (stepIndex: number) => void;
}) {
  const [sourceFilter, setSourceFilter] = useState<'all' | DebugLogSource>('all');

  const { totalLogs, sourceEntries } = useMemo(() => {
    const counts = new Map<DebugLogSource, number>();
    let total = 0;
    for (const step of trace.steps) {
      for (const log of step.debugLogs) {
        total += 1;
        if (log.logSource) {
          counts.set(log.logSource, (counts.get(log.logSource) ?? 0) + 1);
        }
      }
    }
    return {
      totalLogs: total,
      sourceEntries: Array.from(counts.entries()),
    };
  }, [trace.steps]);

  const effectiveSourceFilter =
    sourceFilter !== 'all' && sourceEntries.some(([src]) => src === sourceFilter)
      ? sourceFilter
      : 'all';

  const queriedSourcesLabel =
    trace.queriedDebugSources && trace.queriedDebugSources.length > 0
      ? trace.queriedDebugSources.join(', ')
      : 'steps only';

  const canViewSensitive = userRole === 'iam_engineer';

  return (
    <section
      aria-label={`Transaction logs for ${trace.run.trackingId}`}
      className="flex flex-col overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xs dark:border-slate-800 dark:bg-slate-900"
    >
      {/* Top status banner */}
      {journeyError ? (
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-rose-200 bg-rose-50/80 px-4 py-2.5 text-xs text-rose-900 dark:border-rose-900/70 dark:bg-rose-950/40 dark:text-rose-200">
          <div className="flex min-w-0 items-center gap-2">
            <AlertCircle className="h-4 w-4 shrink-0 text-rose-600 dark:text-rose-400" aria-hidden="true" />
            <span className="truncate">
              <strong>Journey graph unavailable:</strong> {journeyError}
            </span>
          </div>
          {onRetryJourney ? (
            <button
              type="button"
              onClick={onRetryJourney}
              className="inline-flex min-h-7 items-center gap-1 rounded-md border border-rose-300 bg-white px-2.5 py-1 text-[11px] font-semibold text-rose-800 transition-colors hover:bg-rose-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-rose-600 dark:border-rose-800 dark:bg-rose-950 dark:text-rose-200 dark:hover:bg-rose-900/60"
            >
              <RefreshCw className="h-3 w-3" aria-hidden="true" />
              <span>Retry Tree</span>
            </button>
          ) : null}
        </div>
      ) : (
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-blue-200/80 bg-blue-50/70 px-4 py-2 text-xs text-blue-900 dark:border-blue-900/60 dark:bg-blue-950/35 dark:text-blue-200">
          <div className="flex items-center gap-2">
            <Terminal className="h-4 w-4 shrink-0 text-blue-600 dark:text-blue-400" aria-hidden="true" />
            <span>
              <strong>Non-Journey Authentication Event</strong> — no AIC tree applies. Showing
              transaction steps &amp; correlated log entries below.
            </span>
          </div>
          <span className="font-mono text-[11px] text-blue-700 dark:text-blue-300">
            Sources: {queriedSourcesLabel}
          </span>
        </div>
      )}

      {/* Transaction summary + source filter bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 bg-slate-50/80 px-4 py-3 dark:border-slate-800 dark:bg-slate-950/60">
        <div className="min-w-0 space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              {trace.run.treeName && trace.run.treeName !== 'Unknown'
                ? trace.run.treeName
                : 'Application / Direct Auth'}
            </h3>
            <span className="rounded-md border border-slate-200 bg-white px-2 py-0.5 font-mono text-[11px] text-slate-700 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200">
              {trace.run.principal || 'Anonymous / pre-auth'}
            </span>
            <span className="inline-flex items-center gap-1 rounded-md bg-slate-200/80 px-2 py-0.5 font-mono text-[11px] text-slate-700 dark:bg-slate-800 dark:text-slate-300">
              <Clock className="h-3 w-3" aria-hidden="true" />
              <span>{formatFallbackDurationMs(trace.run.durationMs)}</span>
            </span>
            <span className="rounded-md bg-slate-200/80 px-2 py-0.5 font-mono text-[11px] uppercase text-slate-700 dark:bg-slate-800 dark:text-slate-300">
              {trace.run.status}
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-slate-500 dark:text-slate-400">
            <span className="font-mono">trackingId: {trace.run.trackingId}</span>
            {trace.run.transactionIds.slice(0, 3).map((txId) => (
              <span
                key={txId}
                className="rounded border border-slate-200 bg-white px-1.5 py-0.5 font-mono text-[10px] text-slate-600 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300"
              >
                tx: {txId}
              </span>
            ))}
            {trace.run.transactionIds.length > 3 ? (
              <span className="font-mono text-[10px] text-slate-400">
                +{trace.run.transactionIds.length - 3} more tx
              </span>
            ) : null}
          </div>
        </div>

        {sourceEntries.length > 0 ? (
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => setSourceFilter('all')}
              className={`rounded-md px-2 py-0.5 font-mono text-[11px] font-medium transition-colors ${
                effectiveSourceFilter === 'all'
                  ? 'bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900'
                  : 'border border-slate-200 bg-white text-slate-600 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300'
              }`}
            >
              All ({totalLogs})
            </button>
            {sourceEntries.map(([src, count]) => (
              <button
                key={src}
                type="button"
                onClick={() => setSourceFilter(src)}
                className={`rounded-md px-2 py-0.5 font-mono text-[11px] font-medium transition-colors ${
                  effectiveSourceFilter === src
                    ? 'bg-blue-600 text-white'
                    : `${getFallbackLogSourceBadge(src)} opacity-85 hover:opacity-100`
                }`}
              >
                {src} ({count})
              </button>
            ))}
          </div>
        ) : null}
      </div>

      {/* Chronological steps & correlated log entries */}
      <div className="max-h-[680px] space-y-3 overflow-y-auto bg-slate-50/50 p-4 dark:bg-slate-950/50">
        {trace.steps.length === 0 ? (
          <div className="rounded-lg border border-dashed border-slate-300 bg-white p-6 text-center text-xs text-slate-500 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-400">
            No authentication steps were recorded for this transaction.
          </div>
        ) : (
          trace.steps.map((step, idx) => {
            const isSelectedStep = activeStepIndex === idx;
            const stepExceptionCount = getStepExceptionLogs(step).length;
            const visibleLogs =
              effectiveSourceFilter === 'all'
                ? step.debugLogs
                : step.debugLogs.filter((l) => l.logSource === effectiveSourceFilter);

            return (
              <div
                key={`${step.index}-${step.nodeId}-${step.transactionId}`}
                className={`rounded-xl border transition-colors ${
                  isSelectedStep
                    ? 'border-blue-500 bg-blue-50/40 ring-2 ring-blue-500/20 dark:border-blue-500 dark:bg-blue-950/30'
                    : step.isFailure
                      ? 'border-rose-200 bg-rose-50/35 dark:border-rose-900/70 dark:bg-rose-950/25'
                      : stepExceptionCount > 0
                        ? 'border-orange-300 bg-orange-50/45 dark:border-orange-800/80 dark:bg-orange-950/25'
                        : 'border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900'
                }`}
              >
                <button
                  type="button"
                  onClick={() => onSelectStepIndex?.(idx)}
                  className="flex w-full flex-wrap items-center justify-between gap-2 px-3.5 py-2.5 text-left focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600"
                >
                  <div className="flex min-w-0 flex-wrap items-center gap-2">
                    <span
                      className={`rounded px-1.5 py-0.5 font-mono text-[11px] font-bold ${
                        isSelectedStep
                          ? 'bg-blue-600 text-white'
                          : step.isFailure
                            ? 'bg-rose-600 text-white'
                            : stepExceptionCount > 0
                              ? 'bg-orange-700 text-white'
                              : 'bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900'
                      }`}
                    >
                      #{step.index}
                    </span>
                    <span className="truncate text-xs font-semibold text-slate-900 dark:text-slate-100">
                      {step.displayName}
                    </span>
                    <span className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[10px] text-slate-600 dark:bg-slate-800 dark:text-slate-300">
                      {step.nodeType}
                    </span>
                    {stepExceptionCount > 0 ? (
                      <span className="rounded bg-orange-700 px-1.5 py-0.5 font-mono text-[10px] font-bold text-white">
                        {stepExceptionCount === 1
                          ? '1 Exception'
                          : `${stepExceptionCount} Exceptions`}
                      </span>
                    ) : null}
                    {step.nodeOutcome ? (
                      <span className="rounded bg-emerald-50 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300">
                        outcome: {step.nodeOutcome}
                      </span>
                    ) : null}
                    <span className="font-mono text-[10px] text-slate-500 dark:text-slate-400">
                      +{Math.round(step.durationFromPrevMs)}ms
                    </span>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 font-mono text-[10px] text-slate-500 dark:text-slate-400">
                    {step.transactionId ? <span>tx: {step.transactionId}</span> : null}
                    <span>{step.timestamp}</span>
                  </div>
                </button>

                {visibleLogs.length > 0 ? (
                  <div className="space-y-2 border-t border-slate-200/80 px-3.5 py-2.5 dark:border-slate-800">
                    {visibleLogs.map((log, logIdx) => {
                      const isException = isExceptionDebugLog(log);
                      return (
                      <div
                        key={`${step.index}-${log.transactionId}-${log.timestamp}-${logIdx}`}
                        className={`rounded-lg border p-2.5 text-xs ${
                          isException
                            ? 'border-orange-300 bg-orange-50/55 dark:border-orange-800/80 dark:bg-orange-950/30'
                            : 'border-slate-200 bg-slate-50/70 dark:border-slate-800 dark:bg-slate-950/60'
                        }`}
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span
                              className={`rounded px-1.5 py-0.5 font-mono text-[10px] font-bold uppercase ${getFallbackLogLevelBadge(log.level)}`}
                            >
                              {log.level}
                            </span>
                            {isException ? (
                              <span className="rounded bg-orange-700 px-1.5 py-0.5 font-mono text-[10px] font-bold text-white">
                                EXCEPTION
                              </span>
                            ) : null}
                            {log.logSource ? (
                              <span
                                className={`rounded px-1.5 py-0.5 font-mono text-[10px] font-semibold ${getFallbackLogSourceBadge(log.logSource)}`}
                              >
                                {log.logSource}
                              </span>
                            ) : null}
                            {log.source ? (
                              <span className="font-mono text-[11px] font-medium text-slate-700 dark:text-slate-300">
                                {log.source}
                              </span>
                            ) : null}
                          </div>
                          <span className="font-mono text-[10px] text-slate-500 dark:text-slate-400">
                            {log.timestamp}
                          </span>
                        </div>

                        <pre className="mt-1.5 whitespace-pre-wrap break-words font-mono text-[11px] leading-relaxed text-slate-800 dark:text-slate-200">
                          {log.message}
                        </pre>

                        {canViewSensitive && log.rawPayload !== undefined ? (
                          <details className="mt-2">
                            <summary className="cursor-pointer text-[11px] font-medium text-blue-700 hover:underline dark:text-blue-300">
                              Raw {log.logSource ?? 'debug'} JSON Payload
                            </summary>
                            <pre className="mt-1.5 max-h-60 overflow-auto rounded-lg border border-slate-200 bg-slate-950 p-2.5 font-mono text-[11px] text-slate-100 dark:border-slate-800">
                              {JSON.stringify(log.rawPayload, null, 2)}
                            </pre>
                          </details>
                        ) : !canViewSensitive ? (
                          <div className="mt-1.5 flex items-center gap-1 text-[10px] text-slate-500 dark:text-slate-400">
                            <Lock className="h-3 w-3" aria-hidden="true" />
                            <span>Raw debug JSON &amp; stack trace redacted for {userRole}</span>
                          </div>
                        ) : null}
                      </div>
                      );
                    })}
                  </div>
                ) : null}
              </div>
            );
          })
        )}

        {totalLogs === 0 && trace.steps.length > 0 ? (
          <div className="rounded-lg border border-dashed border-slate-300 bg-white px-4 py-3 text-xs text-slate-600 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-400">
            No extra correlated debug log entries matched across{' '}
            <code className="font-mono">{queriedSourcesLabel}</code> for transaction IDs{' '}
            <code className="font-mono">
              {trace.run.transactionIds.join(', ') || '(none recorded)'}
            </code>
            . You can enable additional sources like <code className="font-mono">idm-everything</code>{' '}
            or <code className="font-mono">am-access</code> in the <strong>Log Sources</strong>{' '}
            dropdown above and click <strong>Search Runs</strong> / select the run again.
          </div>
        ) : null}
      </div>
    </section>
  );
}

export function JourneyCanvas({
  journey,
  trace,
  activeStepIndex,
  selectedNodeId,
  subTreePath,
  userRole,
  isDemo,
  tenantName,
  tenantFqdn,
  tenantRealm,
  canManageTenants,
  searching,
  loadingJourney,
  loadingMessage,
  journeyError,
  syncingTree,
  onSelectNode,
  onSelectStepIndex,
  onActiveBundleChange,
  onSubTreePathChange,
  onSyncTree,
  onRetryJourney,
  onLoadRecentRuns,
  recentWindowLabel,
  onSwitchToDemo,
}: JourneyCanvasProps) {
  const [stackState, setStackState] = useState<{ rootKey: string; path: string[] }>({
    rootKey: '',
    path: [],
  });
  const [userPositionsByTree, setUserPositionsByTree] = useState<
    Record<string, NodePositionMap>
  >({});
  const [settledPositionsByTree, setSettledPositionsByTree] = useState<
    Record<string, NodePositionMap>
  >({});
  const [measuredByTree, setMeasuredByTree] = useState<Record<string, NodeDimensionsMap>>({});
  const [draggingNodeIds, setDraggingNodeIds] = useState<Record<string, true>>({});
  const [heatmapEnabled, setHeatmapEnabled] = useState(false);

  const activeSubPath = useMemo(() => {
    if (!journey) return [];
    if (subTreePath !== undefined) return subTreePath;
    return stackState.rootKey === journey.treeName ? stackState.path : [];
  }, [journey, subTreePath, stackState]);

  const { breadcrumbs, currentBundle } = useMemo(() => {
    if (!journey) {
      return { breadcrumbs: [] as JourneyBundle[], currentBundle: null as JourneyBundle | null };
    }
    const chain: JourneyBundle[] = [journey];
    let cursor = journey;
    for (const nextName of activeSubPath) {
      const next = cursor.nestedTrees?.[nextName];
      if (!next) {
        break;
      }
      chain.push(next);
      cursor = next;
    }
    return { breadcrumbs: chain, currentBundle: cursor };
  }, [journey, activeSubPath]);

  const treeKey = currentBundle ? `${currentBundle.treeName}:${currentBundle.rev}` : '';

  const baseGraph = useMemo(() => {
    if (!currentBundle) {
      return { baseNodes: [] as JourneyFlowNode[], baseEdges: [] as JourneyFlowEdge[] };
    }
    const built = buildReactFlowGraph(currentBundle, trace, activeStepIndex, {
      rootBundle: journey,
    });
    const latencyAnalysis = heatmapEnabled ? analyzeTraceLatency(trace) : null;
    const basePositions = computeReadableNodePositions(built.nodes);

    const baseNodes = built.nodes.map((n) => {
      const nodeDuration = latencyAnalysis?.nodeMaxDurationMs[n.id];
      const latencyTier = latencyAnalysis?.nodeLatencyTier[n.id];
      const latencyPct =
        latencyAnalysis &&
        typeof nodeDuration === 'number' &&
        nodeDuration > 0 &&
        latencyAnalysis.totalDurationMs > 0
          ? Math.min(100, Math.round((nodeDuration / latencyAnalysis.totalDurationMs) * 100))
          : undefined;
      return {
        ...n,
        data: heatmapEnabled
          ? {
              ...n.data,
              heatmapEnabled: true,
              latencyTier,
              latencyPct,
            }
          : n.data,
        position: basePositions.get(n.id) ?? n.position,
      };
    });

    return {
      baseNodes,
      baseEdges: built.edges,
    };
  }, [currentBundle, journey, trace, activeStepIndex, heatmapEnabled]);

  const edges = useMemo(() => {
    if (baseGraph.baseEdges.length === 0) {
      return [] as JourneyFlowEdge[];
    }
    const settledPositions = treeKey ? (settledPositionsByTree[treeKey] ?? {}) : {};
    const settledNodes = baseGraph.baseNodes.map((n) => {
      const pos = settledPositions[n.id];
      return pos ? { ...n, position: pos } : n;
    });

    return baseGraph.baseEdges.map((e) => {
      if (e.data?.isSelfLoop || (e.data?.parallelTotal ?? 1) > 1) {
        return e;
      }
      const avoidanceOffset = computeEdgeAvoidanceOffset(e.source, e.target, settledNodes);
      return {
        ...e,
        data: e.data ? { ...e.data, avoidanceOffset } : undefined,
      };
    });
  }, [baseGraph, settledPositionsByTree, treeKey]);

  const nodes = useMemo(() => {
    if (baseGraph.baseNodes.length === 0) {
      return [] as JourneyFlowNode[];
    }
    const customPositions = treeKey ? (userPositionsByTree[treeKey] ?? {}) : {};
    const customMeasured = treeKey ? (measuredByTree[treeKey] ?? {}) : {};

    return baseGraph.baseNodes.map((n) => {
      const measured = customMeasured[n.id];
      const isDragging = Boolean(draggingNodeIds[n.id]);
      const isSelected = n.id === selectedNodeId;
      return {
        ...n,
        position: customPositions[n.id] ?? n.position,
        ...(measured ? { measured } : {}),
        dragging: isDragging,
        selected: isSelected,
        zIndex: isDragging ? 25 : isSelected ? 15 : 10,
      };
    });
  }, [baseGraph, userPositionsByTree, measuredByTree, draggingNodeIds, selectedNodeId, treeKey]);

  const hasCustomPositions = Boolean(
    treeKey &&
      userPositionsByTree[treeKey] &&
      Object.keys(userPositionsByTree[treeKey]).length > 0,
  );

  const handleNodesChange: OnNodesChange<JourneyFlowNode> = useCallback(
    (changes) => {
      if (!treeKey) return;

      const dimensionChanges = changes.getByType('dimensions');
      if (dimensionChanges.length > 0) {
        setMeasuredByTree((prev) => {
          const currentMap = prev[treeKey] ?? {};
          const nextMap = mergeNodeDimensions(currentMap, dimensionChanges);
          if (nextMap === currentMap) return prev;
          return { ...prev, [treeKey]: nextMap };
        });
      }

      const positionChanges = changes.getByType('position');
      if (positionChanges.length === 0) return;

      setUserPositionsByTree((prev) => {
        const currentMap = prev[treeKey] ?? {};
        const nextMap = mergeLivePositions(currentMap, positionChanges);
        if (nextMap === currentMap) return prev;
        return { ...prev, [treeKey]: nextMap };
      });

      setDraggingNodeIds((prev) => updateDraggingNodeIds(prev, positionChanges));

      setSettledPositionsByTree((prev) => {
        const currentMap = prev[treeKey] ?? {};
        const nextMap = mergeSettledPositions(currentMap, positionChanges);
        if (nextMap === currentMap) return prev;
        return { ...prev, [treeKey]: nextMap };
      });
    },
    [treeKey],
  );

  const handleNodeDragStop: OnNodeDrag<JourneyFlowNode> = useCallback(
    (_event, draggedNode, draggedNodes) => {
      if (!treeKey) return;
      const targetNodes = draggedNodes.length > 0 ? draggedNodes : [draggedNode];
      const settledChanges = targetNodes.map((n) => ({
        id: n.id,
        position: n.position,
        dragging: false,
      }));

      setUserPositionsByTree((prev) => {
        const currentMap = prev[treeKey] ?? {};
        const nextMap = mergeLivePositions(currentMap, settledChanges);
        if (nextMap === currentMap) return prev;
        return { ...prev, [treeKey]: nextMap };
      });

      setSettledPositionsByTree((prev) => {
        const currentMap = prev[treeKey] ?? {};
        const nextMap = mergeSettledPositions(currentMap, settledChanges);
        if (nextMap === currentMap) return prev;
        return { ...prev, [treeKey]: nextMap };
      });

      setDraggingNodeIds((prev) => updateDraggingNodeIds(prev, settledChanges));
    },
    [treeKey],
  );

  const handleResetLayout = useCallback(() => {
    if (!treeKey) return;
    setUserPositionsByTree((prev) => {
      if (!(treeKey in prev)) return prev;
      const next = { ...prev };
      delete next[treeKey];
      return next;
    });
    setSettledPositionsByTree((prev) => {
      if (!(treeKey in prev)) return prev;
      const next = { ...prev };
      delete next[treeKey];
      return next;
    });
    setDraggingNodeIds({});
  }, [treeKey]);

  const handleOpenInnerTree = useCallback(
    (treeName: string) => {
      if (!journey || !currentBundle?.nestedTrees?.[treeName]) {
        return;
      }
      const nextBundle = currentBundle.nestedTrees[treeName];
      const nextPath = [...activeSubPath, treeName];
      if (subTreePath === undefined) {
        setStackState({ rootKey: journey.treeName, path: nextPath });
      }
      onSubTreePathChange?.(nextPath, nextBundle);
      onActiveBundleChange?.(nextBundle);
    },
    [journey, currentBundle, activeSubPath, subTreePath, onSubTreePathChange, onActiveBundleChange],
  );

  const handleNodeClick = useCallback(
    (_event: ReactMouseEvent, node: JourneyFlowNode) => {
      if (!currentBundle) return;
      onSelectNode(node.id, currentBundle);
    },
    [currentBundle, onSelectNode],
  );

  function handleNavigateBreadcrumb(depthIndex: number) {
    if (!journey) return;
    const targetBundle = breadcrumbs[depthIndex] ?? journey;
    const nextPath = activeSubPath.slice(0, depthIndex);
    if (subTreePath === undefined) {
      setStackState({ rootKey: journey.treeName, path: nextPath });
    }
    onSubTreePathChange?.(nextPath, targetBundle);
    onActiveBundleChange?.(targetBundle);
  }

  if (loadingJourney && !currentBundle) {
    return (
      <div className="flex h-[560px] items-center justify-center rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900 lg:h-[calc(100vh-19rem)] lg:min-h-[540px]">
        <div className="flex items-center gap-2.5 text-sm text-slate-600 dark:text-slate-300">
          <Loader2 className="h-5 w-5 animate-spin text-blue-600" aria-hidden="true" />
          <span>
            {loadingMessage || 'Fetching journey tree & correlated logs from AIC…'}
          </span>
        </div>
      </div>
    );
  }

  if (!currentBundle && trace) {
    return (
      <TransactionTraceFallbackView
        trace={trace}
        activeStepIndex={activeStepIndex}
        userRole={userRole}
        journeyError={journeyError}
        onRetryJourney={onRetryJourney}
        onSelectStepIndex={onSelectStepIndex}
      />
    );
  }

  if (journeyError && !currentBundle) {
    return (
      <div className="flex h-[560px] items-center justify-center rounded-xl border border-rose-200 bg-rose-50/60 p-6 dark:border-rose-900/70 dark:bg-rose-950/30 lg:h-[calc(100vh-19rem)] lg:min-h-[540px]">
        <div className="max-w-md space-y-3 text-center">
          <AlertCircle className="mx-auto h-7 w-7 text-rose-600 dark:text-rose-400" aria-hidden="true" />
          <h3 className="text-sm font-semibold text-rose-950 dark:text-rose-100">
            Unable to Load Journey Tree
          </h3>
          <p className="text-xs text-rose-800 dark:text-rose-200">{journeyError}</p>
          {onRetryJourney ? (
            <button
              type="button"
              onClick={onRetryJourney}
              className="inline-flex min-h-9 items-center gap-1.5 rounded-lg bg-rose-700 px-3.5 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-rose-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-rose-600"
            >
              <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Retry</span>
            </button>
          ) : null}
        </div>
      </div>
    );
  }

  if (!currentBundle) {
    return (
      <section
        aria-label="Journey replay ready state"
        className="relative flex min-h-[540px] flex-col justify-between overflow-hidden rounded-xl border border-slate-200 bg-white p-6 shadow-xs dark:border-slate-800 dark:bg-slate-900 sm:p-8"
      >
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 opacity-60 dark:opacity-30"
          style={{
            backgroundImage: 'radial-gradient(circle, #cbd5e1 1px, transparent 1px)',
            backgroundSize: '20px 20px',
          }}
        />

        <div className="relative z-10 mx-auto my-auto max-w-2xl space-y-5 text-center">
          <div className="flex flex-wrap items-center justify-center gap-2">
            <div className="inline-flex items-center gap-2 rounded-full border border-slate-200 bg-slate-50/95 px-3 py-1 text-xs font-medium text-slate-700 shadow-2xs dark:border-slate-700 dark:bg-slate-800/90 dark:text-slate-200">
              <span
                className={`h-2 w-2 rounded-full ${isDemo ? 'bg-violet-500' : 'bg-emerald-500'}`}
                aria-hidden="true"
              />
              <span className="font-mono">{tenantFqdn || tenantName || 'AIC'}</span>
              {tenantRealm ? (
                <span className="text-slate-400 dark:text-slate-500">• realm: {tenantRealm}</span>
              ) : null}
            </div>
            {!isDemo ? (
              <span className="inline-flex items-center rounded-full border border-blue-200 bg-blue-50/90 px-2.5 py-1 text-[11px] font-medium text-blue-800 dark:border-blue-900/70 dark:bg-blue-950/60 dark:text-blue-200">
                On-Demand Mode · Zero Background Polling
              </span>
            ) : null}
          </div>

          <div className="space-y-2">
            <h3 className="text-lg font-semibold tracking-tight text-slate-900 dark:text-slate-100">
              Ready to Query {tenantName || 'AIC'}
            </h3>
            <p className="text-xs leading-relaxed text-slate-600 dark:text-slate-400">
              {isDemo ? (
                <>
                  Select any synthetic run on the left to replay{' '}
                  <code className="font-mono">ComplexLoginJourney</code> step by step.
                </>
              ) : (
                <>
                  Nothing has been fetched from{' '}
                  <code className="font-mono">{tenantFqdn || tenantName}</code> yet (JourneyTrace never
                  polls sleeping dev tenants in the background). Click{' '}
                  <strong>Load Recent Runs from AIC</strong> below—or enter a user, email, or{' '}
                  <code className="font-mono">transactionId</code> on the left and click{' '}
                  <strong>Search Runs</strong>—to query <code className="font-mono">/monitoring/logs</code>{' '}
                  and watch live progress in the status bar above.
                </>
              )}
            </p>
          </div>

          <div className="flex flex-wrap items-center justify-center gap-2.5">
            {onLoadRecentRuns ? (
              <button
                type="button"
                onClick={onLoadRecentRuns}
                disabled={searching}
                className="inline-flex min-h-10 items-center gap-2 rounded-lg bg-blue-600 px-4 py-2 text-xs font-semibold text-white shadow-xs transition-colors hover:bg-blue-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 disabled:opacity-60"
              >
                {searching ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                ) : (
                  <Play className="h-3.5 w-3.5" aria-hidden="true" />
                )}
                <span>
                  {searching
                    ? 'Contacting AIC…'
                    : isDemo
                      ? 'Load Demo Runs'
                      : `Load Recent Runs from AIC (${recentWindowLabel || 'Last 15m'})`}
                </span>
              </button>
            ) : null}

            {!isDemo && onSwitchToDemo ? (
              <button
                type="button"
                onClick={onSwitchToDemo}
                className="inline-flex min-h-10 items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 shadow-2xs transition-colors hover:bg-slate-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
              >
                <FlaskConical className="h-3.5 w-3.5 text-violet-600 dark:text-violet-400" aria-hidden="true" />
                <span>Preview Demo Flow</span>
              </button>
            ) : null}

            {canManageTenants ? (
              <Link
                href="/settings/tenants"
                className="inline-flex min-h-10 items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 shadow-2xs transition-colors hover:bg-slate-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
              >
                <Settings className="h-3.5 w-3.5 text-slate-500" aria-hidden="true" />
                <span>Tenant Settings</span>
              </Link>
            ) : null}
          </div>
        </div>

        <div className="relative z-10 mt-6 grid grid-cols-1 gap-2.5 border-t border-slate-200/80 pt-4 text-left dark:border-slate-800 sm:grid-cols-3">
          <div className="rounded-lg border border-slate-200/80 bg-slate-50/90 p-3 dark:border-slate-800 dark:bg-slate-950/70">
            <div className="flex items-center gap-1.5 text-[11px] font-semibold text-slate-800 dark:text-slate-200">
              <Layers className="h-3.5 w-3.5 text-blue-600 dark:text-blue-400" aria-hidden="true" />
              <span>1. Live Log Search &amp; Tail</span>
            </div>
            <p className="mt-1 text-[11px] leading-relaxed text-slate-500 dark:text-slate-400">
              Correlates <code className="font-mono">am-authentication</code> with all 21 AIC log
              sources, full-text error search, and Live Tail — without storing tenant logs.
            </p>
          </div>
          <div className="rounded-lg border border-slate-200/80 bg-slate-50/90 p-3 dark:border-slate-800 dark:bg-slate-950/70">
            <div className="flex items-center gap-1.5 text-[11px] font-semibold text-slate-800 dark:text-slate-200">
              <GitBranch className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
              <span>2. Visual Replay, Diff &amp; Heatmap</span>
            </div>
            <p className="mt-1 text-[11px] leading-relaxed text-slate-500 dark:text-slate-400">
              Replays exact AIC layouts and inner trees with unwound failure jumps, latency
              heatmaps, and side-by-side run comparison.
            </p>
          </div>
          <div className="rounded-lg border border-slate-200/80 bg-slate-50/90 p-3 dark:border-slate-800 dark:bg-slate-950/70">
            <div className="flex items-center gap-1.5 text-[11px] font-semibold text-slate-800 dark:text-slate-200">
              <Sparkles className="h-3.5 w-3.5 text-violet-600 dark:text-violet-400" aria-hidden="true" />
              <span>3. MFA, Exceptions &amp; AI Triage</span>
            </div>
            <p className="mt-1 text-[11px] leading-relaxed text-slate-500 dark:text-slate-400">
              Correlates live WebAuthn/OATH/Push devices, flags runtime script errors, explains root
              causes with AI, and exports shareable tickets.
            </p>
          </div>
        </div>
      </section>
    );
  }

  return (
    <section
      aria-label={`Journey canvas for ${currentBundle.treeName}`}
      className="flex flex-col overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xs dark:border-slate-800 dark:bg-slate-900"
    >
      {/* Top breadcrumb + sync + legend bar */}
      <div className="relative z-20 flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 bg-slate-50/90 px-4 py-2.5 dark:border-slate-800 dark:bg-slate-950/70">
        <nav aria-label="Journey tree breadcrumb" className="flex flex-wrap items-center gap-1 text-xs">
          <GitBranch className="mr-1 h-3.5 w-3.5 text-slate-500 dark:text-slate-400" aria-hidden="true" />
          {breadcrumbs.map((crumb, idx) => {
            const isCurrent = idx === breadcrumbs.length - 1;
            return (
              <div key={`${crumb.treeName}-${idx}`} className="flex items-center gap-1">
                {idx > 0 ? (
                  <ChevronRight className="h-3.5 w-3.5 text-slate-400" aria-hidden="true" />
                ) : null}
                <button
                  type="button"
                  onClick={() => handleNavigateBreadcrumb(idx)}
                  aria-current={isCurrent ? 'page' : undefined}
                  className={`rounded-md px-2 py-1 font-mono text-xs transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 ${
                    isCurrent
                      ? 'bg-blue-100 font-semibold text-blue-900 dark:bg-blue-950/70 dark:text-blue-200'
                      : 'text-slate-600 hover:bg-slate-200/70 hover:text-slate-900 dark:text-slate-300 dark:hover:bg-slate-800 dark:hover:text-slate-100'
                  }`}
                >
                  {crumb.treeName}
                </button>
              </div>
            );
          })}

          <span className="ml-2 rounded-md border border-slate-200 bg-white px-2 py-0.5 font-mono text-[10px] text-slate-600 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300">
            rev {currentBundle.rev} • {currentBundle.realm}
          </span>

          {trace?.run.trackingId ? (() => {
            const { prefix, suffix } = splitTrackingId(trace.run.trackingId);
            return (
              <span
                data-testid="canvas-tracking-id"
                title={`Displayed run trackingId: ${trace.run.trackingId}`}
                className="inline-flex items-center gap-1 rounded-md border border-blue-200 bg-blue-50/80 px-2 py-0.5 font-mono text-[10px] text-slate-600 dark:border-blue-800/80 dark:bg-blue-950/60 dark:text-slate-300"
              >
                <span className="font-sans font-semibold text-blue-800 dark:text-blue-200">
                  Run
                </span>
                <span>
                  {prefix}
                  <strong className="font-bold text-blue-700 dark:text-blue-300">{suffix}</strong>
                </span>
              </span>
            );
          })() : null}
        </nav>

        <div className="flex flex-wrap items-center gap-3">
          {/* Compact visual legend */}
          <div
            aria-label="Node state legend"
            className="hidden flex-wrap items-center gap-2.5 text-[11px] text-slate-600 dark:text-slate-400 md:flex"
          >
            <span className="inline-flex items-center gap-1">
              <span className="h-2.5 w-2.5 rounded-full bg-emerald-500" aria-hidden="true" />
              Completed
            </span>
            <span className="inline-flex items-center gap-1">
              <span className="h-2.5 w-2.5 rounded-full bg-amber-500" aria-hidden="true" />
              Retried
            </span>
            <span className="inline-flex items-center gap-1">
              <span className="h-2.5 w-2.5 rounded-full bg-orange-500" aria-hidden="true" />
              Exception
            </span>
            <span className="inline-flex items-center gap-1">
              <span className="h-2.5 w-2.5 rounded-full bg-rose-500" aria-hidden="true" />
              Failed
            </span>
            <span className="inline-flex items-center gap-1">
              <span className="h-2.5 w-2.5 rounded-full bg-blue-600" aria-hidden="true" />
              Active
            </span>
          </div>

          <span className="hidden rounded-md border border-slate-200/80 bg-white/80 px-2 py-0.5 text-[11px] text-slate-500 dark:border-slate-700/80 dark:bg-slate-900/80 dark:text-slate-400 xl:inline-flex">
            Drag nodes to rearrange
          </span>

          {trace && trace.steps.length > 0 ? (
            <button
              type="button"
              onClick={() => setHeatmapEnabled((prev) => !prev)}
              aria-pressed={heatmapEnabled}
              title="Highlight slow nodes and step latency % across the canvas"
              className={`inline-flex min-h-8 items-center gap-1.5 rounded-lg border px-2.5 py-1 text-xs font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 ${
                heatmapEnabled
                  ? 'border-orange-400 bg-orange-50 text-orange-900 dark:border-orange-700 dark:bg-orange-950/70 dark:text-orange-200'
                  : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700'
              }`}
            >
              <Flame className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Latency Heatmap</span>
            </button>
          ) : null}

          {hasCustomPositions ? (
            <button
              type="button"
              onClick={handleResetLayout}
              className="inline-flex min-h-8 items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
              title="Restore default spaced layout"
            >
              <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Reset Layout</span>
            </button>
          ) : null}

          {userRole === 'iam_engineer' && !isDemo && onSyncTree ? (
            <div className="group relative">
              <button
                type="button"
                onClick={() => onSyncTree(journey?.treeName ?? currentBundle.treeName)}
                disabled={syncingTree}
                aria-describedby="sync-tree-tooltip"
                className="inline-flex min-h-8 items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 disabled:opacity-60 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
              >
                <RefreshCw
                  className={`h-3.5 w-3.5 ${syncingTree ? 'animate-spin' : ''}`}
                  aria-hidden="true"
                />
                <span>{syncingTree ? 'Syncing…' : 'Sync Tree'}</span>
                <Info className="h-3 w-3 text-slate-400" aria-hidden="true" />
              </button>

              <div
                id="sync-tree-tooltip"
                role="tooltip"
                className="pointer-events-none invisible absolute right-0 top-full z-50 mt-1.5 w-72 rounded-lg border border-slate-200 bg-slate-900 p-3 text-left text-[11px] leading-relaxed text-slate-100 opacity-0 shadow-lg transition-all group-hover:visible group-hover:opacity-100 group-focus-within:visible group-focus-within:opacity-100 dark:border-slate-700 dark:bg-slate-800"
              >
                <div className="font-semibold text-white">
                  Refresh Journey from AIC (Read-Only)
                </div>
                <p className="mt-1 text-slate-300">
                  Re-fetches this journey tree, node configs, script sources, and nested sub-trees
                  from AIC to update JourneyTrace&apos;s local cache. Use this after editing a
                  journey in AIC. Never modifies anything in AIC.
                </p>
                <div className="mt-1.5 border-t border-slate-700/80 pt-1.5 font-mono text-[10px] text-slate-400">
                  Cached rev {currentBundle.rev}
                  {currentBundle.syncedAt ? ` • synced ${currentBundle.syncedAt}` : ''}
                </div>
              </div>
            </div>
          ) : null}
        </div>
      </div>

      {/* React Flow Viewport */}
      <div className="relative h-[560px] w-full bg-slate-50 dark:bg-slate-950 lg:h-[calc(100vh-19rem)] lg:min-h-[540px] lg:max-h-[820px]">
        {loadingJourney ? (
          <div
            role="status"
            aria-live="polite"
            data-testid="canvas-refresh-overlay"
            className="absolute inset-0 z-30 flex items-center justify-center bg-white/65 backdrop-blur-[1px] dark:bg-slate-950/65"
          >
            <div className="inline-flex items-center gap-2.5 rounded-xl border border-blue-200 bg-white px-4 py-2.5 text-xs font-medium text-slate-800 shadow-md dark:border-blue-800 dark:bg-slate-900 dark:text-slate-100">
              <Loader2 className="h-4 w-4 animate-spin text-blue-600 dark:text-blue-400" aria-hidden="true" />
              <span>{loadingMessage || 'Refreshing journey trace…'}</span>
            </div>
          </div>
        ) : null}
        <InnerTreeNavigationContext.Provider value={handleOpenInnerTree}>
          <ReactFlowProvider>
            <ReactFlow<JourneyFlowNode, JourneyFlowEdge>
              key={`${currentBundle.treeName}:${currentBundle.rev}`}
              nodes={nodes}
              edges={edges}
              nodeTypes={NODE_TYPES}
              edgeTypes={EDGE_TYPES}
              nodesDraggable={true}
              nodesConnectable={false}
              elementsSelectable={true}
              onNodesChange={handleNodesChange}
              onNodeDragStop={handleNodeDragStop}
              fitView={true}
              fitViewOptions={FIT_VIEW_OPTIONS}
              minZoom={0.2}
              maxZoom={2}
              onNodeClick={handleNodeClick}
              proOptions={{ hideAttribution: false }}
            >
              <Background gap={20} size={1} color="#94a3b8" className="opacity-35" />
              <Controls showInteractive={false} />
              <MiniMap<JourneyFlowNode>
                pannable={true}
                zoomable={true}
                nodeColor={miniMapNodeColor}
                style={{ width: 148, height: 92 }}
                className="!rounded-lg !border !border-slate-300 !bg-white/90 dark:!border-slate-700 dark:!bg-slate-900/90"
              />
            </ReactFlow>
          </ReactFlowProvider>
        </InnerTreeNavigationContext.Provider>
      </div>
    </section>
  );
}
