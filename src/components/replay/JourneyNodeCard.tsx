'use client';

import { createContext, memo, useContext } from 'react';
import { Handle, Position, type NodeProps } from '@xyflow/react';
import {
  AlertOctagon,
  AlertTriangle,
  BellRing,
  CheckCircle2,
  Code2,
  Database,
  Fingerprint,
  FolderTree,
  GitBranch,
  KeyRound,
  Layers,
  Play,
  RefreshCw,
  ShieldQuestion,
  Timer,
  XCircle,
} from 'lucide-react';
import {
  getOutcomeHandleId,
  type JourneyFlowNode,
  type NodeVisualState,
  type OutcomeVisualState,
} from '@/lib/graph/builder';
import { formatOutcomeLabel } from '@/lib/graph/layout';

export const InnerTreeNavigationContext = createContext<((treeName: string) => void) | null>(null);

function formatDurationDelta(ms: number): string {
  if (ms < 1000) {
    return `+${Math.round(ms)}ms`;
  }
  return `+${(ms / 1000).toFixed(1)}s`;
}

function formatNodeStepNumbers(stepNumbers: number[]): string {
  if (stepNumbers.length === 0) return '';
  if (stepNumbers.length === 1) return `#${stepNumbers[0]}`;
  if (stepNumbers.length === 2) return `#${stepNumbers[0]}, #${stepNumbers[1]}`;
  return `#${stepNumbers[0]}…#${stepNumbers[stepNumbers.length - 1]}`;
}

function formatNestedStepSummary(stepNumbers: number[]): string {
  if (stepNumbers.length === 0) return '';
  if (stepNumbers.length === 1) return '1 inner step';
  return `${stepNumbers.length} inner steps`;
}

function getOutcomeRowTextClass(state: OutcomeVisualState | undefined): string {
  if (state === 'failed') {
    return 'font-semibold text-rose-700 dark:text-rose-300';
  }
  if (state === 'active') {
    return 'font-semibold text-blue-700 dark:text-blue-300';
  }
  if (state === 'traversed') {
    return 'font-semibold text-emerald-700 dark:text-emerald-300';
  }
  return 'font-medium text-slate-600 dark:text-slate-300';
}

function getOutcomeHandleClass(state: OutcomeVisualState | undefined): string {
  if (state === 'failed') {
    return '!h-2.5 !w-2.5 !border-2 !border-white !bg-rose-600 dark:!border-slate-900';
  }
  if (state === 'active') {
    return '!h-2.5 !w-2.5 !border-2 !border-white !bg-blue-600 dark:!border-slate-900';
  }
  if (state === 'traversed') {
    return '!h-2.5 !w-2.5 !border-2 !border-white !bg-emerald-500 dark:!border-slate-900';
  }
  return '!h-2.5 !w-2.5 !border-2 !border-blue-500 !bg-white dark:!border-blue-400 dark:!bg-slate-900';
}

function getNodeIcon(nodeType: string) {
  switch (nodeType) {
    case 'PageNode':
      return Layers;
    case 'ScriptedDecisionNode':
      return Code2;
    case 'DataStoreDecisionNode':
      return Database;
    case 'InnerTreeEvaluatorNode':
      return GitBranch;
    case 'ChoiceCollectorNode':
      return ShieldQuestion;
    case 'WebAuthnAuthenticationNode':
    case 'WebAuthnRegistrationNode':
      return Fingerprint;
    case 'PushSenderNode':
      return BellRing;
    case 'PollingWaitNode':
      return Timer;
    case 'OathTokenVerifierNode':
    case 'OathRegistrationNode':
      return KeyRound;
    default:
      return FolderTree;
  }
}

const STATE_CONTAINER_STYLES: Record<NodeVisualState, string> = {
  active:
    'border-blue-600 bg-blue-50/95 ring-4 ring-blue-500/25 shadow-lg dark:border-blue-400 dark:bg-slate-900 dark:ring-blue-400/25',
  completed:
    'border-emerald-500 bg-emerald-50/85 shadow-sm dark:border-emerald-500/80 dark:bg-emerald-950/35',
  retried:
    'border-amber-500 bg-amber-50/90 shadow-sm dark:border-amber-500/80 dark:bg-amber-950/35',
  exception:
    'border-orange-500 bg-orange-50/95 ring-2 ring-orange-500/35 shadow-md dark:border-orange-400 dark:bg-orange-950/45 dark:ring-orange-400/30',
  failed:
    'border-rose-500 bg-rose-50/90 shadow-sm dark:border-rose-500/85 dark:bg-rose-950/45',
  untraversed:
    'border-slate-300 bg-white/95 opacity-75 hover:opacity-100 dark:border-slate-700 dark:bg-slate-900/90',
};

const STATIC_STATE_STYLES: Record<'start' | 'success' | 'failure', Record<NodeVisualState, string>> = {
  start: {
    active: 'border-blue-600 bg-blue-600 text-white ring-4 ring-blue-500/30',
    completed: 'border-emerald-600 bg-emerald-600 text-white shadow-sm',
    retried: 'border-emerald-600 bg-emerald-600 text-white shadow-sm',
    exception: 'border-emerald-600 bg-emerald-600 text-white shadow-sm',
    failed: 'border-emerald-600 bg-emerald-600 text-white shadow-sm',
    untraversed:
      'border-slate-300 bg-slate-100 text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200',
  },
  success: {
    active: 'border-blue-600 bg-emerald-600 text-white ring-4 ring-blue-500/35',
    completed: 'border-emerald-600 bg-emerald-600 text-white shadow-md',
    retried: 'border-emerald-600 bg-emerald-600 text-white shadow-md',
    exception: 'border-emerald-600 bg-emerald-600 text-white shadow-md',
    failed: 'border-emerald-600 bg-emerald-600 text-white shadow-md',
    untraversed:
      'border-emerald-300 bg-emerald-50 text-emerald-800 opacity-75 dark:border-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-300',
  },
  failure: {
    active: 'border-blue-500 bg-rose-600 text-white ring-4 ring-rose-500/35',
    completed: 'border-rose-600 bg-rose-600 text-white shadow-md',
    retried: 'border-rose-600 bg-rose-600 text-white shadow-md',
    exception: 'border-rose-600 bg-rose-600 text-white shadow-md',
    failed: 'border-rose-600 bg-rose-600 text-white shadow-md',
    untraversed:
      'border-rose-300 bg-rose-50 text-rose-800 opacity-75 dark:border-rose-900 dark:bg-rose-950/40 dark:text-rose-300',
  },
};

export const JourneyNodeCard = memo(function JourneyNodeCard({
  data,
  selected,
}: NodeProps<JourneyFlowNode>) {
  const openInnerTree = useContext(InnerTreeNavigationContext);

  if (data.isStatic && data.staticKind) {
    const pillStyle = STATIC_STATE_STYLES[data.staticKind][data.visualState];
    const StaticIcon =
      data.staticKind === 'start'
        ? Play
        : data.staticKind === 'success'
          ? CheckCircle2
          : XCircle;

    return (
      <div
        className={`relative flex min-w-[132px] cursor-grab items-center justify-center gap-2 rounded-full border-2 px-4 py-2 text-xs font-semibold transition-[border-color,box-shadow,background-color] active:cursor-grabbing ${pillStyle} ${
          selected ? 'outline-2 outline-offset-2 outline-blue-500' : ''
        }`}
      >
        {data.staticKind !== 'start' ? (
          <Handle
            type="target"
            position={Position.Left}
            className="!h-2.5 !w-2.5 !border-2 !border-white !bg-slate-500 dark:!border-slate-900"
          />
        ) : null}

        <StaticIcon className="h-4 w-4 shrink-0" aria-hidden="true" />
        <span>{data.displayName}</span>

        {data.stepNumbers.length > 0 ? (
          <span className="rounded-full bg-black/20 px-1.5 py-0.5 text-[10px] font-bold">
            #{data.stepNumbers.join(', #')}
          </span>
        ) : null}

        {data.staticKind === 'start' ? (
          <Handle
            type="source"
            position={Position.Right}
            className="!h-2.5 !w-2.5 !border-2 !border-white !bg-slate-500 dark:!border-slate-900"
          />
        ) : null}
      </div>
    );
  }

  const NodeIcon = getNodeIcon(data.nodeType);
  const directExceptionCount = data.logExceptionCount ?? 0;
  const nestedExceptionCount = data.nestedExceptionCount ?? 0;
  const hasLogException = directExceptionCount > 0 || nestedExceptionCount > 0;
  const containerClass =
    data.visualState === 'active' && data.hasFailure
      ? 'border-rose-600 bg-rose-50/95 ring-4 ring-blue-500/35 shadow-lg dark:border-rose-400 dark:bg-rose-950/60 dark:ring-blue-400/30'
      : data.visualState === 'active' && hasLogException
        ? 'border-orange-600 bg-orange-50/95 ring-4 ring-blue-500/35 shadow-lg dark:border-orange-400 dark:bg-orange-950/60 dark:ring-blue-400/30'
        : STATE_CONTAINER_STYLES[data.visualState];

  const heatmapAccentClass =
    data.heatmapEnabled && data.latencyTier === 'critical'
      ? 'ring-4 ring-rose-500/45 border-rose-600 shadow-md'
      : data.heatmapEnabled && data.latencyTier === 'slow'
        ? 'ring-4 ring-orange-500/40 border-orange-500 shadow-md'
        : data.heatmapEnabled && data.latencyTier === 'moderate'
          ? 'ring-2 ring-amber-400/45 border-amber-500'
          : data.heatmapEnabled && data.visualState !== 'untraversed'
            ? 'opacity-85'
            : '';

  return (
    <div
      className={`relative w-[252px] cursor-grab rounded-xl border-2 p-3 text-left transition-[border-color,box-shadow,background-color] active:cursor-grabbing ${containerClass} ${heatmapAccentClass} ${
        selected ? 'outline-2 outline-offset-2 outline-blue-500' : ''
      }`}
    >
      <Handle
        type="target"
        position={Position.Left}
        className="!h-2.5 !w-2.5 !border-2 !border-white !bg-slate-500 dark:!border-slate-900"
      />

      {/* Header */}
      <div className="flex items-start justify-between gap-2">
        <div className="flex min-w-0 items-start gap-2">
          <div
            className={`mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg ${
              data.hasFailure
                ? 'bg-rose-100 text-rose-700 dark:bg-rose-900/70 dark:text-rose-200'
                : hasLogException
                  ? 'bg-orange-100 text-orange-700 dark:bg-orange-900/70 dark:text-orange-200'
                  : data.visualState === 'active'
                    ? 'bg-blue-100 text-blue-700 dark:bg-blue-900/70 dark:text-blue-200'
                    : data.visualState === 'retried'
                      ? 'bg-amber-100 text-amber-800 dark:bg-amber-900/70 dark:text-amber-200'
                      : data.visualState === 'completed'
                        ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-900/70 dark:text-emerald-200'
                        : 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300'
            }`}
          >
            <NodeIcon className="h-4 w-4" aria-hidden="true" />
          </div>
          <div className="min-w-0">
            <div className="truncate text-xs font-semibold text-slate-900 dark:text-slate-100">
              {data.displayName}
            </div>
            <div className="truncate font-mono text-[10px] text-slate-500 dark:text-slate-400">
              {data.nodeType}
            </div>
          </div>
        </div>

        {data.hasFailure ? (
          <AlertOctagon
            className="h-4 w-4 shrink-0 text-rose-600 dark:text-rose-400"
            aria-label="Node failed"
          />
        ) : hasLogException ? (
          <AlertTriangle
            className="h-4 w-4 shrink-0 text-orange-600 dark:text-orange-400"
            aria-label="High-priority exception detected in logs"
          />
        ) : null}
      </div>

      {/* Step / loop / duration badges */}
      {data.stepNumbers.length > 0 ||
      data.durationMs !== null ||
      data.isInferredCrash ||
      hasLogException ||
      (data.hasFailure && Boolean(data.innerTreeName)) ||
      (data.lastOutcome && data.outcomes.length === 0) ? (
        <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
          {data.isInferredCrash ? (
            <span
              className="inline-flex items-center rounded-md bg-rose-600 px-1.5 py-0.5 font-mono text-[10px] font-bold text-white"
              title="Uncaught exception thrown before this node completed"
            >
              Exception
            </span>
          ) : null}

          {!data.isInferredCrash && directExceptionCount > 0 ? (
            <span
              className="inline-flex items-center rounded-md bg-orange-700 px-1.5 py-0.5 font-mono text-[10px] font-bold text-white"
              title="High-priority exception detected in node logs"
            >
              {directExceptionCount === 1 ? 'Exception' : `${directExceptionCount} Exceptions`}
            </span>
          ) : null}

          {!data.isInferredCrash &&
          !data.hasFailure &&
          directExceptionCount === 0 &&
          nestedExceptionCount > 0 &&
          data.innerTreeName ? (
            <span
              className="inline-flex items-center rounded-md bg-orange-700 px-1.5 py-0.5 font-mono text-[10px] font-bold text-white"
              title="High-priority exception detected inside this inner tree"
            >
              {nestedExceptionCount === 1
                ? 'Inner Exception'
                : `${nestedExceptionCount} Inner Exceptions`}
            </span>
          ) : null}

          {!data.isInferredCrash &&
          data.hasFailure &&
          data.innerTreeName ? (
            <span
              className="inline-flex items-center rounded-md bg-rose-600 px-1.5 py-0.5 font-mono text-[10px] font-bold text-white"
              title="An inner node in this sub-tree failed or routed to Failure"
            >
              Inner Failure
            </span>
          ) : null}

          {data.stepNumbers.length > 0 ? (
            <span
              className={`inline-flex items-center rounded-md px-1.5 py-0.5 font-mono text-[10px] font-bold ${
                data.visualState === 'active'
                  ? 'bg-blue-600 text-white'
                  : data.hasFailure
                    ? 'bg-rose-600 text-white'
                    : hasLogException
                      ? 'bg-orange-700 text-white'
                      : 'bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900'
              }`}
              title={`Steps: ${data.stepNumbers.map((n) => `#${n}`).join(', ')}`}
            >
              {formatNodeStepNumbers(data.stepNumbers)}
            </span>
          ) : null}

          {data.loopCount > 1 ? (
            <span className="inline-flex items-center gap-0.5 rounded-md border border-amber-300 bg-amber-100 px-1.5 py-0.5 text-[10px] font-bold text-amber-900 dark:border-amber-700 dark:bg-amber-900/60 dark:text-amber-200">
              <RefreshCw className="h-2.5 w-2.5" aria-hidden="true" />
              <span>×{data.loopCount}</span>
            </span>
          ) : null}

          {data.durationMs !== null ? (
            <span
              className={`rounded-md px-1.5 py-0.5 font-mono text-[10px] font-medium ${
                data.heatmapEnabled && data.latencyTier === 'critical'
                  ? 'bg-rose-600 font-bold text-white'
                  : data.heatmapEnabled && data.latencyTier === 'slow'
                    ? 'bg-orange-600 font-bold text-white'
                    : data.heatmapEnabled && data.latencyTier === 'moderate'
                      ? 'bg-amber-200 font-bold text-amber-950 dark:bg-amber-800 dark:text-amber-100'
                      : 'bg-slate-200/80 text-slate-700 dark:bg-slate-800 dark:text-slate-300'
              }`}
              title={
                typeof data.latencyPct === 'number'
                  ? `${formatDurationDelta(data.durationMs)} (${data.latencyPct}% of total run time)`
                  : undefined
              }
            >
              {formatDurationDelta(data.durationMs)}
              {data.heatmapEnabled && typeof data.latencyPct === 'number' && data.latencyPct > 0
                ? ` · ${data.latencyPct}%`
                : ''}
            </span>
          ) : null}

          {data.lastOutcome && data.outcomes.length === 0 ? (
            <span
              className={`ml-auto max-w-[115px] truncate rounded-md px-1.5 py-0.5 font-mono text-[10px] font-semibold ${
                data.hasFailure
                  ? 'bg-rose-100 text-rose-800 dark:bg-rose-900/70 dark:text-rose-200'
                  : 'bg-emerald-100 text-emerald-800 dark:bg-emerald-900/70 dark:text-emerald-200'
              }`}
              title={`Outcome: ${data.lastOutcome}`}
            >
              {formatOutcomeLabel(data.lastOutcome)}
            </span>
          ) : null}
        </div>
      ) : null}

      {!data.isInferredCrash && hasLogException && data.exceptionSummary ? (
        <div
          className="mt-2 rounded-md border border-orange-300/90 bg-orange-100/80 px-2 py-1 text-[10px] leading-snug text-orange-950 dark:border-orange-800 dark:bg-orange-950/70 dark:text-orange-100"
          title={data.exceptionSummary}
        >
          <span className="font-semibold uppercase tracking-wide text-orange-800 dark:text-orange-300">
            Fix:{' '}
          </span>
          <span className="line-clamp-2 break-words font-mono">{data.exceptionSummary}</span>
        </div>
      ) : null}

      {/* PageNode children */}
      {data.pageChildren.length > 0 ? (
        <div className="mt-2.5 space-y-1 border-t border-slate-200/80 pt-2 dark:border-slate-800">
          <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
            Page Collectors ({data.pageChildren.length})
          </div>
          <div className="flex flex-wrap gap-1">
            {data.pageChildren.map((child) => (
              <span
                key={child.id}
                className="inline-flex max-w-full items-center truncate rounded-md border border-slate-200 bg-slate-100 px-1.5 py-0.5 text-[10px] font-medium text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300"
                title={`${child.displayName} (${child.nodeType})`}
              >
                {child.nodeType}
              </span>
            ))}
          </div>
        </div>
      ) : null}

      {/* InnerTreeEvaluatorNode drill-down */}
      {data.innerTreeName ? (
        <div className="mt-2.5 space-y-1.5 border-t border-slate-200/80 pt-2 dark:border-slate-800">
          <div className="flex items-center justify-between gap-2 text-[10px]">
            <span className="min-w-0 truncate font-mono font-medium text-slate-600 dark:text-slate-300">
              {data.innerTreeName}
            </span>
            {data.nestedStepNumbers.length > 0 ? (
              <span
                className="max-w-[130px] shrink-0 truncate rounded bg-blue-100 px-1.5 py-0.5 font-mono font-semibold text-blue-800 dark:bg-blue-900/60 dark:text-blue-200"
                title={`Inner tree steps (${data.nestedStepNumbers.length}): ${data.nestedStepNumbers.map((n) => `#${n}`).join(', ')}`}
              >
                {formatNestedStepSummary(data.nestedStepNumbers)}
              </span>
            ) : null}
          </div>

          {data.hasNestedTree && openInnerTree ? (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                openInnerTree(data.innerTreeName!);
              }}
              className={`nodrag nopan inline-flex min-h-7 w-full cursor-pointer items-center justify-center gap-1.5 rounded-lg border px-2 py-1 text-[11px] font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 ${
                data.hasFailure
                  ? 'border-rose-400 bg-rose-100/80 text-rose-950 hover:bg-rose-200/80 dark:border-rose-700 dark:bg-rose-950/80 dark:text-rose-100 dark:hover:bg-rose-900/80'
                  : nestedExceptionCount > 0
                    ? 'border-orange-400 bg-orange-100/80 text-orange-950 hover:bg-orange-200/80 dark:border-orange-700 dark:bg-orange-950/80 dark:text-orange-100 dark:hover:bg-orange-900/80'
                    : 'border-blue-300 bg-blue-50 text-blue-800 hover:bg-blue-100 dark:border-blue-700 dark:bg-blue-950/70 dark:text-blue-200 dark:hover:bg-blue-900/70'
              }`}
            >
              <GitBranch className="h-3 w-3" aria-hidden="true" />
              <span>Open Inner Tree</span>
            </button>
          ) : (
            <span className="block text-[10px] italic text-slate-400 dark:text-slate-500">
              Sub-tree definition not cached
            </span>
          )}
        </div>
      ) : null}

      {/* Per-outcome output handles (PingOne AIC style) */}
      {data.outcomes.length > 0 ? (
        <div className="mt-2.5 space-y-1 border-t border-slate-200/80 pt-2 dark:border-slate-800">
          {data.outcomes.map((outcome) => {
            const outcomeState = data.outcomeStates?.[outcome];
            return (
              <div
                key={outcome}
                className="relative -mr-3 flex min-h-[20px] items-center justify-end pr-4 text-right"
              >
                <span
                  title={outcome}
                  className={`truncate text-[11px] leading-tight ${getOutcomeRowTextClass(outcomeState)}`}
                >
                  {formatOutcomeLabel(outcome)}
                </span>
                <Handle
                  type="source"
                  id={getOutcomeHandleId(outcome)}
                  position={Position.Right}
                  style={{ top: '50%', right: '-5px' }}
                  className={getOutcomeHandleClass(outcomeState)}
                />
              </div>
            );
          })}
        </div>
      ) : (
        <Handle
          type="source"
          position={Position.Right}
          className="!h-2.5 !w-2.5 !border-2 !border-white !bg-slate-500 dark:!border-slate-900"
        />
      )}
    </div>
  );
});
