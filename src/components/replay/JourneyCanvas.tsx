'use client';

import '@xyflow/react/dist/style.css';

import { memo, useCallback, useMemo, useState } from 'react';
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
  type OnNodesChange,
} from '@xyflow/react';
import {
  AlertCircle,
  ChevronRight,
  FlaskConical,
  GitBranch,
  Layers,
  Loader2,
  Play,
  RefreshCw,
  RotateCcw,
  Settings,
  Sparkles,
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
} from '@/lib/graph/layout';
import type { JourneyTrace } from '@/lib/logs/provider';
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
  } else if (parallelTotal > 1) {
    const offset = (parallelIndex - (parallelTotal - 1) / 2) * 44;
    const midX = (sourceX + targetX) / 2;
    const midY = (sourceY + targetY) / 2 + offset;
    edgePath = `M ${sourceX} ${sourceY} Q ${midX} ${midY} ${targetX} ${targetY}`;
    labelX = midX;
    labelY = (sourceY + 2 * midY + targetY) / 4;
  } else if (Math.abs(avoidanceOffset) > 1) {
    const midX = (sourceX + targetX) / 2;
    const straightMidY = (sourceY + targetY) / 2;
    const controlY = straightMidY + avoidanceOffset * 2;
    edgePath = `M ${sourceX} ${sourceY} Q ${midX} ${controlY} ${targetX} ${targetY}`;
    labelX = midX;
    labelY = straightMidY + avoidanceOffset;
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

  return (
    <>
      <BaseEdge id={id} path={edgePath} markerEnd={markerEnd} style={style} />
      {labelStr ? (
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
            className="nodrag nopan rounded-md border border-white/15 px-1.5 py-0.5 font-mono leading-tight shadow-xs"
          >
            {labelStr}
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
    case 'completed':
      return '#10b981';
    default:
      return '#94a3b8';
  }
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
    Record<string, Record<string, { x: number; y: number }>>
  >({});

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

  const { nodes, edges } = useMemo(() => {
    if (!currentBundle) {
      return { nodes: [] as JourneyFlowNode[], edges: [] as JourneyFlowEdge[] };
    }
    const built = buildReactFlowGraph(currentBundle, trace, activeStepIndex);
    const basePositions = computeReadableNodePositions(built.nodes);
    const customPositions = treeKey ? userPositionsByTree[treeKey] ?? {} : {};

    const positionedNodes = built.nodes.map((n) => ({
      ...n,
      position: customPositions[n.id] ?? basePositions.get(n.id) ?? n.position,
      selected: n.id === selectedNodeId,
      zIndex: n.id === selectedNodeId ? 15 : 10,
    }));

    const routedEdges = built.edges.map((e) => {
      if (e.data?.isSelfLoop || (e.data?.parallelTotal ?? 1) > 1) {
        return e;
      }
      const avoidanceOffset = computeEdgeAvoidanceOffset(e.source, e.target, positionedNodes);
      return {
        ...e,
        data: e.data ? { ...e.data, avoidanceOffset } : undefined,
      };
    });

    return {
      nodes: positionedNodes,
      edges: routedEdges,
    };
  }, [currentBundle, trace, activeStepIndex, selectedNodeId, treeKey, userPositionsByTree]);

  const hasCustomPositions = Boolean(
    treeKey &&
      userPositionsByTree[treeKey] &&
      Object.keys(userPositionsByTree[treeKey]).length > 0,
  );

  const handleNodesChange: OnNodesChange<JourneyFlowNode> = useCallback(
    (changes) => {
      if (!treeKey) return;
      const positionChanges = changes
        .getByType('position')
        .filter((change) => Boolean(change.position));
      if (positionChanges.length === 0) return;

      setUserPositionsByTree((prev) => {
        const currentTreePositions = { ...(prev[treeKey] ?? {}) };
        for (const change of positionChanges) {
          if (change.position) {
            currentTreePositions[change.id] = change.position;
          }
        }
        return {
          ...prev,
          [treeKey]: currentTreePositions,
        };
      });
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
  }, [treeKey]);

  function handleOpenInnerTree(treeName: string) {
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
  }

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
            {loadingMessage || 'Fetching journey tree & correlated logs from PingOne AIC…'}
          </span>
        </div>
      </div>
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
              <span className="font-mono">{tenantFqdn || tenantName || 'PingOne AIC'}</span>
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
              Ready to Query {tenantName || 'PingOne AIC'}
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
                  <code className="font-mono">{tenantFqdn || tenantName}</code> yet (Pingy never
                  polls sleeping dev tenants in the background). Click{' '}
                  <strong>Load Recent Runs from AIC</strong> below—or enter a user,{' '}
                  <code className="font-mono">trackingId</code>, or{' '}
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
                    ? 'Contacting PingOne AIC…'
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
              <span>1. Two-Pass Log Pull</span>
            </div>
            <p className="mt-1 text-[11px] leading-relaxed text-slate-500 dark:text-slate-400">
              Correlates <code className="font-mono">am-authentication</code>,{' '}
              <code className="font-mono">am-everything</code> &amp;{' '}
              <code className="font-mono">idm-everything</code> without storing tenant logs.
            </p>
          </div>
          <div className="rounded-lg border border-slate-200/80 bg-slate-50/90 p-3 dark:border-slate-800 dark:bg-slate-950/70">
            <div className="flex items-center gap-1.5 text-[11px] font-semibold text-slate-800 dark:text-slate-200">
              <GitBranch className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
              <span>2. Exact AIC Layout</span>
            </div>
            <p className="mt-1 text-[11px] leading-relaxed text-slate-500 dark:text-slate-400">
              Replays real node coordinates, outcomes, retries, and inner journeys step by step.
            </p>
          </div>
          <div className="rounded-lg border border-slate-200/80 bg-slate-50/90 p-3 dark:border-slate-800 dark:bg-slate-950/70">
            <div className="flex items-center gap-1.5 text-[11px] font-semibold text-slate-800 dark:text-slate-200">
              <Sparkles className="h-3.5 w-3.5 text-violet-600 dark:text-violet-400" aria-hidden="true" />
              <span>3. MFA &amp; AI Triage</span>
            </div>
            <p className="mt-1 text-[11px] leading-relaxed text-slate-500 dark:text-slate-400">
              Checks live WebAuthn/OATH/Push devices and explains script or flow failures.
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
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 bg-slate-50/90 px-4 py-2.5 dark:border-slate-800 dark:bg-slate-950/70">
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
            <button
              type="button"
              onClick={() => onSyncTree(journey?.treeName ?? currentBundle.treeName)}
              disabled={syncingTree}
              className="inline-flex min-h-8 items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 disabled:opacity-60 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
            >
              <RefreshCw
                className={`h-3.5 w-3.5 ${syncingTree ? 'animate-spin' : ''}`}
                aria-hidden="true"
              />
              <span>{syncingTree ? 'Syncing…' : 'Sync Tree'}</span>
            </button>
          ) : null}
        </div>
      </div>

      {/* React Flow Viewport */}
      <div className="relative h-[560px] w-full bg-slate-50 dark:bg-slate-950 lg:h-[calc(100vh-19rem)] lg:min-h-[540px] lg:max-h-[820px]">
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
              fitView={true}
              fitViewOptions={FIT_VIEW_OPTIONS}
              minZoom={0.2}
              maxZoom={2}
              onNodeClick={(_event, node) => onSelectNode(node.id, currentBundle)}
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
