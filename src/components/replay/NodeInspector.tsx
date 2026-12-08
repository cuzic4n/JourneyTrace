'use client';

import { useMemo, useRef, useState, type KeyboardEvent } from 'react';
import {
  AlertTriangle,
  Code2,
  FileJson,
  GitBranch,
  Layers,
  Lock,
  Terminal,
} from 'lucide-react';
import type { UserRole } from '@/db/schema';
import type { JourneyBundle } from '@/lib/aic/journeys';
import {
  inferCrashedNodeInBundle,
  resolveFailureTargetInBundle,
  resolveNodeContextInBundle,
} from '@/lib/graph/builder';
import type { CorrelatedDebugLog, JourneyTrace, JourneyTraceStep } from '@/lib/logs/provider';
import {
  getStepExceptionLogs,
  isExceptionDebugLog,
  summarizeExceptionLog,
} from '@/lib/logs/exceptions';
import { getLogSourceCategory, type DebugLogSource } from '@/lib/logs/sources';

interface NodeInspectorProps {
  rootBundle?: JourneyBundle | null;
  activeBundle?: JourneyBundle | null;
  bundle?: JourneyBundle | null;
  trace: JourneyTrace | null;
  selectedNodeId: string | null;
  activeStepIndex: number | null;
  userRole: UserRole;
  onOpenInnerTree?: (treeName: string) => void;
}

type InspectorTabId = 'overview' | 'config' | 'script';

function formatDurationMs(ms: number): string {
  if (!Number.isFinite(ms) || ms < 0) return '0ms';
  if (ms < 1000) return `${Math.round(ms)}ms`;
  return `${(ms / 1000).toFixed(2)}s`;
}

function extractLineNumbersFromLogEntries(logs: CorrelatedDebugLog[]): Set<number> {
  const lines = new Set<number>();
  const re = /\bline(?:\s+number)?\s+(\d+)\b/gi;
  for (const log of logs) {
    let match: RegExpExecArray | null;
    while ((match = re.exec(log.message)) !== null) {
      const lineNum = Number.parseInt(match[1], 10);
      if (Number.isFinite(lineNum) && lineNum > 0) {
        lines.add(lineNum);
      }
    }
    re.lastIndex = 0;
  }
  return lines;
}

function extractLineNumbersFromLogs(
  steps: JourneyTraceStep[],
  extraLogs: CorrelatedDebugLog[] = [],
): Set<number> {
  const allLogs: CorrelatedDebugLog[] = [...extraLogs];
  for (const step of steps) {
    allLogs.push(...step.debugLogs);
  }
  return extractLineNumbersFromLogEntries(allLogs);
}

function collectTreeNodeIds(bundle: JourneyBundle, visited = new Set<string>()): Set<string> {
  const ids = new Set<string>();
  if (visited.has(bundle.treeName)) {
    return ids;
  }
  visited.add(bundle.treeName);

  const treeNodes =
    bundle.treeJson && typeof bundle.treeJson.nodes === 'object' && bundle.treeJson.nodes
      ? (bundle.treeJson.nodes as Record<string, unknown>)
      : {};
  for (const nodeId of Object.keys(treeNodes)) {
    ids.add(nodeId);
  }
  if (bundle.nodesJson && typeof bundle.nodesJson === 'object') {
    for (const nodeId of Object.keys(bundle.nodesJson)) {
      ids.add(nodeId);
    }
  }
  for (const nested of Object.values(bundle.nestedTrees ?? {})) {
    for (const childId of collectTreeNodeIds(nested, visited)) {
      ids.add(childId);
    }
  }
  return ids;
}

function getLogLevelBadge(level: string): string {
  const upper = level.toUpperCase();
  if (upper === 'ERROR' || upper === 'FATAL' || upper === 'SEVERE') {
    return 'bg-rose-100 text-rose-800 dark:bg-rose-900/70 dark:text-rose-200';
  }
  if (upper === 'WARN' || upper === 'WARNING') {
    return 'bg-amber-100 text-amber-800 dark:bg-amber-900/70 dark:text-amber-200';
  }
  return 'bg-slate-200 text-slate-700 dark:bg-slate-800 dark:text-slate-300';
}

function getLogSourceBadge(logSource: DebugLogSource | undefined): string {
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

function DebugLogCard({
  log,
  stepTransactionId,
  canViewSensitive,
}: {
  log: CorrelatedDebugLog;
  stepTransactionId: string;
  canViewSensitive: boolean;
}) {
  const isException = isExceptionDebugLog(log);

  return (
    <li
      className={`rounded-lg border p-2.5 text-xs ${
        isException
          ? 'border-orange-300 bg-orange-50/55 dark:border-orange-800/80 dark:bg-orange-950/30'
          : 'border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900'
      }`}
    >
      <div className="flex flex-wrap items-center gap-2">
        <span
          className={`rounded px-1.5 py-0.5 font-mono text-[10px] font-bold ${getLogLevelBadge(log.level)}`}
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
            className={`rounded px-1.5 py-0.5 font-mono text-[10px] font-semibold ${getLogSourceBadge(log.logSource)}`}
          >
            {log.logSource}
          </span>
        ) : null}
        {log.source !== log.logSource ? (
          <span className="font-mono text-[11px] text-slate-600 dark:text-slate-300">
            {log.source}
          </span>
        ) : null}
        {log.transactionId && log.transactionId !== stepTransactionId ? (
          <span className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[10px] text-slate-600 dark:bg-slate-800 dark:text-slate-300">
            tx: {log.transactionId}
          </span>
        ) : null}
        <span className="ml-auto font-mono text-[10px] text-slate-500 dark:text-slate-400">
          {log.timestamp}
        </span>
      </div>
      <pre className="mt-1.5 whitespace-pre-wrap break-words font-mono text-[11px] leading-relaxed text-slate-800 dark:text-slate-200">
        {log.message}
      </pre>

      {canViewSensitive && log.rawPayload !== undefined ? (
        <details className="mt-2">
          <summary className="cursor-pointer text-[11px] font-semibold text-blue-700 hover:underline dark:text-blue-300">
            Raw {log.logSource ?? 'debug'} JSON Payload
          </summary>
          <pre className="mt-1.5 max-h-60 overflow-auto rounded-md border border-slate-200 bg-slate-950 p-2.5 font-mono text-[11px] text-slate-100 dark:border-slate-800">
            {JSON.stringify(log.rawPayload, null, 2)}
          </pre>
        </details>
      ) : null}
    </li>
  );
}

export function NodeInspector({
  rootBundle,
  activeBundle,
  bundle,
  trace,
  selectedNodeId,
  activeStepIndex,
  userRole,
  onOpenInnerTree,
}: NodeInspectorProps) {
  const [activeTab, setActiveTab] = useState<InspectorTabId>('overview');
  const [sourceFilter, setSourceFilter] = useState<'all' | DebugLogSource>('all');
  const tabRefs = useRef<Record<InspectorTabId, HTMLButtonElement | null>>({
    overview: null,
    config: null,
    script: null,
  });

  const activeScrubStep =
    trace && activeStepIndex !== null && activeStepIndex >= 0 && activeStepIndex < trace.steps.length
      ? trace.steps[activeStepIndex]
      : null;

  const effectiveNodeId = selectedNodeId ?? activeScrubStep?.nodeId ?? trace?.run.lastNodeId ?? null;
  const effectiveRoot = rootBundle ?? bundle ?? null;
  const effectiveActive = activeBundle ?? bundle ?? rootBundle ?? null;

  const nodeDetails = useMemo(() => {
    if ((!effectiveRoot && !effectiveActive) || !effectiveNodeId) {
      return null;
    }

    const directSteps = (trace?.steps ?? []).filter((s) => s.nodeId === effectiveNodeId);
    const resolved = resolveNodeContextInBundle(
      effectiveRoot,
      effectiveActive,
      effectiveNodeId,
      directSteps,
    );
    if (!resolved) {
      return null;
    }

    const pageChildIdSet = new Set(resolved.pageChildren.map((c) => c.id));
    const nestedBundle = resolved.innerTreeName
      ? resolved.bundle.nestedTrees?.[resolved.innerTreeName] ??
        effectiveRoot?.nestedTrees?.[resolved.innerTreeName] ??
        null
      : null;
    const nestedNodeIdSet = nestedBundle ? collectTreeNodeIds(nestedBundle) : new Set<string>();

    const childSteps = (trace?.steps ?? []).filter(
      (s) =>
        s.nodeId !== effectiveNodeId &&
        (pageChildIdSet.has(s.nodeId) || nestedNodeIdSet.has(s.nodeId)),
    );
    const displayedSteps = [...directSteps, ...childSteps].sort((a, b) => a.index - b.index);
    const inferredCrash = inferCrashedNodeInBundle(effectiveRoot ?? effectiveActive, trace);
    const isInferredCrashNode = Boolean(
      inferredCrash && inferredCrash.nodeId === effectiveNodeId,
    );
    const isEnclosingCrashInnerTree = Boolean(
      inferredCrash && inferredCrash.enclosingInnerNodeIds.includes(effectiveNodeId),
    );
    const resolvedFailure = resolveFailureTargetInBundle(effectiveRoot ?? effectiveActive, trace);
    const isRoutedFailureNode = Boolean(
      resolvedFailure &&
        !resolvedFailure.isInferredCrash &&
        resolvedFailure.isRoutedFailure &&
        resolvedFailure.nodeId === effectiveNodeId,
    );
    const isEnclosingRoutedFailureInnerTree = Boolean(
      resolvedFailure &&
        !resolvedFailure.isInferredCrash &&
        resolvedFailure.isRoutedFailure &&
        resolvedFailure.enclosingInnerNodeIds.includes(effectiveNodeId),
    );

    const crashDebugLogs: CorrelatedDebugLog[] = [];
    if (isInferredCrashNode && inferredCrash && trace) {
      const seenLogKeys = new Set<string>();
      const pushUniqueLog = (log: CorrelatedDebugLog) => {
        const key = `${log.timestamp}|${log.logSource ?? ''}|${log.source}|${log.message}`;
        if (seenLogKeys.has(key)) return;
        seenLogKeys.add(key);
        crashDebugLogs.push(log);
      };

      const failStep = trace.steps[inferredCrash.failureStepIndex];
      for (const log of failStep?.debugLogs ?? []) {
        pushUniqueLog(log);
      }

      const prevStep = trace.steps[inferredCrash.precedingStepIndex];
      const scriptNameLower = resolved.decodedScript?.name?.toLowerCase() ?? '';
      for (const log of prevStep?.debugLogs ?? []) {
        const levelUpper = log.level.toUpperCase();
        const msgLower = log.message.toLowerCase();
        const matchesTx =
          Boolean(inferredCrash.abortTransactionId) &&
          log.transactionId === inferredCrash.abortTransactionId;
        const isSeverity =
          levelUpper === 'ERROR' ||
          levelUpper === 'FATAL' ||
          levelUpper === 'SEVERE' ||
          levelUpper === 'WARN' ||
          levelUpper === 'WARNING';
        const mentionsCrash =
          msgLower.includes('exception') ||
          msgLower.includes('error') ||
          (scriptNameLower.length > 0 && msgLower.includes(scriptNameLower));

        if (matchesTx || isSeverity || mentionsCrash) {
          pushUniqueLog(log);
        }
      }
    }

    const highlightedLines = extractLineNumbersFromLogs(displayedSteps, crashDebugLogs);

    const directExceptionLogs = directSteps.flatMap(getStepExceptionLogs);
    const childExceptionSteps = childSteps.filter((s) => getStepExceptionLogs(s).length > 0);
    const childExceptionCount = childExceptionSteps.reduce(
      (sum, s) => sum + getStepExceptionLogs(s).length,
      0,
    );
    const totalNodeExceptions = directExceptionLogs.length + childExceptionCount;

    return {
      ...resolved,
      directSteps,
      childSteps,
      displayedSteps,
      pageChildIdSet,
      nestedNodeIdSet,
      inferredCrash,
      isInferredCrashNode,
      isEnclosingCrashInnerTree,
      resolvedFailure,
      isRoutedFailureNode,
      isEnclosingRoutedFailureInnerTree,
      crashDebugLogs,
      highlightedLines,
      directExceptionLogs,
      childExceptionSteps,
      childExceptionCount,
      totalNodeExceptions,
    };
  }, [effectiveRoot, effectiveActive, effectiveNodeId, trace]);

  const tabOrder: InspectorTabId[] = ['overview', 'config', 'script'];

  function handleTabKeyDown(event: KeyboardEvent<HTMLButtonElement>, currentTab: InspectorTabId) {
    const idx = tabOrder.indexOf(currentTab);
    let nextTab: InspectorTabId | null = null;
    if (event.key === 'ArrowRight') {
      nextTab = tabOrder[(idx + 1) % tabOrder.length];
    } else if (event.key === 'ArrowLeft') {
      nextTab = tabOrder[(idx - 1 + tabOrder.length) % tabOrder.length];
    } else if (event.key === 'Home') {
      nextTab = tabOrder[0];
    } else if (event.key === 'End') {
      nextTab = tabOrder[tabOrder.length - 1];
    }
    if (nextTab) {
      event.preventDefault();
      setActiveTab(nextTab);
      tabRefs.current[nextTab]?.focus();
    }
  }

  if ((!effectiveRoot && !effectiveActive) || !nodeDetails) {
    return (
      <section
        aria-label="Node inspector"
        className="rounded-xl border border-slate-200 bg-white p-5 text-center shadow-xs dark:border-slate-800 dark:bg-slate-900"
      >
        <p className="text-xs text-slate-500 dark:text-slate-400">
          Select any node on the journey canvas or step through the trace scrubber to inspect node
          configurations, outcomes, script source, and correlated{' '}
          <code className="font-mono">am-everything</code> /{' '}
          <code className="font-mono">idm-everything</code> logs.
        </p>
      </section>
    );
  }

  const totalDebugLogs =
    nodeDetails.displayedSteps.reduce((sum, s) => sum + s.debugLogs.length, 0) +
    nodeDetails.crashDebugLogs.length;
  const sourceCounts = new Map<DebugLogSource, number>();
  for (const step of nodeDetails.displayedSteps) {
    for (const log of step.debugLogs) {
      if (log.logSource) {
        sourceCounts.set(log.logSource, (sourceCounts.get(log.logSource) ?? 0) + 1);
      }
    }
  }
  for (const log of nodeDetails.crashDebugLogs) {
    if (log.logSource) {
      sourceCounts.set(log.logSource, (sourceCounts.get(log.logSource) ?? 0) + 1);
    }
  }
  const sourceEntries = Array.from(sourceCounts.entries());
  const effectiveSourceFilter =
    sourceFilter !== 'all' && sourceCounts.has(sourceFilter) ? sourceFilter : 'all';
  const queriedSourcesLabel =
    trace?.queriedDebugSources && trace.queriedDebugSources.length > 0
      ? trace.queriedDebugSources.join(' / ')
      : 'configured debug sources';
  const canViewSensitive = userRole === 'iam_engineer';

  return (
    <section
      aria-label={`Node inspector for ${nodeDetails.displayName}`}
      className="rounded-xl border border-slate-200 bg-white shadow-xs dark:border-slate-800 dark:bg-slate-900"
    >
      {/* Inspector header */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-4 py-3 dark:border-slate-800">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="truncate text-sm font-semibold text-slate-900 dark:text-slate-100">
              {nodeDetails.displayName}
            </h2>
            <span className="rounded-md bg-slate-100 px-2 py-0.5 font-mono text-[11px] font-medium text-slate-700 dark:bg-slate-800 dark:text-slate-300">
              {nodeDetails.nodeType}
            </span>
            <span className="rounded-md border border-slate-200 bg-slate-50 px-2 py-0.5 font-mono text-[11px] text-slate-600 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-300">
              {nodeDetails.treeName}
            </span>
          </div>
          <p className="mt-0.5 truncate font-mono text-[11px] text-slate-500 dark:text-slate-400">
            ID: {nodeDetails.nodeId}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {nodeDetails.hasNestedTree && nodeDetails.innerTreeName && onOpenInnerTree ? (
            <button
              type="button"
              onClick={() => onOpenInnerTree(nodeDetails.innerTreeName!)}
              className="inline-flex min-h-8 items-center gap-1.5 rounded-lg border border-blue-300 bg-blue-50 px-2.5 py-1 text-xs font-semibold text-blue-800 transition-colors hover:bg-blue-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 dark:border-blue-800 dark:bg-blue-950/60 dark:text-blue-200 dark:hover:bg-blue-900/60"
            >
              <GitBranch className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Open {nodeDetails.innerTreeName}</span>
            </button>
          ) : null}

          {/* Accessible Tablist */}
          <div
            role="tablist"
            aria-label="Node inspection views"
            className="flex items-center gap-1 rounded-lg border border-slate-200 bg-slate-100 p-0.5 dark:border-slate-800 dark:bg-slate-950"
          >
            <button
              ref={(el) => {
                tabRefs.current.overview = el;
              }}
              id="inspector-tab-overview"
              type="button"
              role="tab"
              aria-selected={activeTab === 'overview'}
              tabIndex={activeTab === 'overview' ? 0 : -1}
              onClick={() => setActiveTab('overview')}
              onKeyDown={(e) => handleTabKeyDown(e, 'overview')}
              className={`relative inline-flex min-h-8 items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 ${
                activeTab === 'overview'
                  ? 'bg-white text-blue-700 shadow-xs dark:bg-slate-800 dark:text-blue-300'
                  : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100'
              }`}
            >
              <Terminal className="h-3.5 w-3.5" aria-hidden="true" />
              <span>
                Steps ({nodeDetails.displayedSteps.length}) &amp; Logs ({totalDebugLogs})
              </span>
              {nodeDetails.totalNodeExceptions > 0 ? (
                <span className="rounded-full bg-orange-700 px-1.5 py-0.5 font-mono text-[10px] font-bold leading-none text-white">
                  {nodeDetails.totalNodeExceptions} Exception
                  {nodeDetails.totalNodeExceptions === 1 ? '' : 's'}
                </span>
              ) : null}
            </button>

            <button
              ref={(el) => {
                tabRefs.current.config = el;
              }}
              id="inspector-tab-config"
              type="button"
              role="tab"
              aria-selected={activeTab === 'config'}
              tabIndex={activeTab === 'config' ? 0 : -1}
              onClick={() => setActiveTab('config')}
              onKeyDown={(e) => handleTabKeyDown(e, 'config')}
              className={`relative inline-flex min-h-8 items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 ${
                activeTab === 'config'
                  ? 'bg-white text-blue-700 shadow-xs dark:bg-slate-800 dark:text-blue-300'
                  : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100'
              }`}
            >
              <FileJson className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Node Config</span>
            </button>

            <button
              ref={(el) => {
                tabRefs.current.script = el;
              }}
              id="inspector-tab-script"
              type="button"
              role="tab"
              aria-selected={activeTab === 'script'}
              tabIndex={activeTab === 'script' ? 0 : -1}
              onClick={() => setActiveTab('script')}
              onKeyDown={(e) => handleTabKeyDown(e, 'script')}
              className={`relative inline-flex min-h-8 items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 ${
                activeTab === 'script'
                  ? 'bg-white text-blue-700 shadow-xs dark:bg-slate-800 dark:text-blue-300'
                  : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100'
              }`}
            >
              <Code2 className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Script Source</span>
              {!canViewSensitive && (nodeDetails.scriptId || nodeDetails.nodeType === 'ScriptedDecisionNode') ? (
                <Lock className="h-3 w-3 text-amber-600 dark:text-amber-400" aria-hidden="true" />
              ) : null}
            </button>
          </div>
        </div>
      </div>

      {/* Tab Panels */}
      <div className="p-4">
        {/* Overview & Correlated Step Logs */}
        <div
          role="tabpanel"
          aria-labelledby="inspector-tab-overview"
          hidden={activeTab !== 'overview'}
        >
          <div className="space-y-4">
            {nodeDetails.isInferredCrashNode && nodeDetails.inferredCrash ? (
              <div className="flex items-start gap-2.5 rounded-lg border border-rose-300 bg-rose-50 px-3.5 py-2.5 text-xs text-rose-950 dark:border-rose-900/70 dark:bg-rose-950/45 dark:text-rose-100">
                <AlertTriangle
                  className="mt-0.5 h-4 w-4 shrink-0 text-rose-600 dark:text-rose-400"
                  aria-hidden="true"
                />
                <div className="space-y-0.5">
                  <div className="font-semibold">Uncaught Node Exception</div>
                  <p className="leading-relaxed text-rose-900 dark:text-rose-200">
                    <span className="font-semibold">
                      {nodeDetails.inferredCrash.precedingNodeDisplayName}
                    </span>{' '}
                    (Step #{nodeDetails.inferredCrash.precedingStepNumber}) routed via{' '}
                    <code className="rounded bg-rose-100 px-1 py-0.5 font-mono text-[11px] dark:bg-rose-900/60">
                      {nodeDetails.inferredCrash.precedingOutcome}
                    </code>{' '}
                    into <span className="font-semibold">{nodeDetails.displayName}</span>, which
                    threw an uncaught exception before completing and aborted the journey at Step #
                    {nodeDetails.inferredCrash.failureStepNumber}.
                  </p>
                </div>
              </div>
            ) : null}

            {!nodeDetails.isInferredCrashNode &&
            nodeDetails.isEnclosingCrashInnerTree &&
            nodeDetails.inferredCrash ? (
              <div className="flex items-start gap-2.5 rounded-lg border border-rose-300 bg-rose-50 px-3.5 py-2.5 text-xs text-rose-950 dark:border-rose-900/70 dark:bg-rose-950/45 dark:text-rose-100">
                <AlertTriangle
                  className="mt-0.5 h-4 w-4 shrink-0 text-rose-600 dark:text-rose-400"
                  aria-hidden="true"
                />
                <div className="leading-relaxed">
                  <span className="font-semibold">Inner Sub-Tree Exception:</span>{' '}
                  <span className="font-semibold">{nodeDetails.inferredCrash.displayName}</span>{' '}
                  inside{' '}
                  <code className="rounded bg-rose-100 px-1 py-0.5 font-mono text-[11px] dark:bg-rose-900/60">
                    {nodeDetails.inferredCrash.treeName}
                  </code>{' '}
                  threw an uncaught exception before returning to this outer tree.
                </div>
              </div>
            ) : null}

            {nodeDetails.isRoutedFailureNode && nodeDetails.resolvedFailure ? (
              <div
                data-testid="routed-failure-callout"
                className="flex items-start gap-2.5 rounded-lg border border-rose-300 bg-rose-50 px-3.5 py-2.5 text-xs text-rose-950 dark:border-rose-900/70 dark:bg-rose-950/45 dark:text-rose-100"
              >
                <AlertTriangle
                  className="mt-0.5 h-4 w-4 shrink-0 text-rose-600 dark:text-rose-400"
                  aria-hidden="true"
                />
                <div className="space-y-0.5">
                  <div className="font-semibold">Journey Failure Point</div>
                  <p className="leading-relaxed text-rose-900 dark:text-rose-200">
                    Step #{nodeDetails.resolvedFailure.stepNumber} (
                    <span className="font-semibold">{nodeDetails.displayName}</span>) returned
                    outcome{' '}
                    <code className="rounded bg-rose-100 px-1 py-0.5 font-mono text-[11px] dark:bg-rose-900/60">
                      {nodeDetails.resolvedFailure.outcome ?? 'failure'}
                    </code>
                    , which routed to Failure and ended the journey.
                  </p>
                </div>
              </div>
            ) : !nodeDetails.isInferredCrashNode &&
              !nodeDetails.isEnclosingCrashInnerTree &&
              nodeDetails.isEnclosingRoutedFailureInnerTree &&
              nodeDetails.resolvedFailure ? (
              <div
                data-testid="inner-routed-failure-callout"
                className="flex items-start gap-2.5 rounded-lg border border-rose-300 bg-rose-50 px-3.5 py-2.5 text-xs text-rose-950 dark:border-rose-900/70 dark:bg-rose-950/45 dark:text-rose-100"
              >
                <AlertTriangle
                  className="mt-0.5 h-4 w-4 shrink-0 text-rose-600 dark:text-rose-400"
                  aria-hidden="true"
                />
                <div className="leading-relaxed">
                  <span className="font-semibold">Inner Sub-Tree Failure:</span>{' '}
                  <span className="font-semibold">{nodeDetails.resolvedFailure.displayName}</span>{' '}
                  (Step #{nodeDetails.resolvedFailure.stepNumber}, outcome{' '}
                  <code className="rounded bg-rose-100 px-1 py-0.5 font-mono text-[11px] dark:bg-rose-900/60">
                    {nodeDetails.resolvedFailure.outcome ?? 'failure'}
                  </code>
                  ) inside{' '}
                  <code className="rounded bg-rose-100 px-1 py-0.5 font-mono text-[11px] dark:bg-rose-900/60">
                    {nodeDetails.resolvedFailure.treeName}
                  </code>{' '}
                  routed to Failure.
                </div>
              </div>
            ) : null}

            {!nodeDetails.isInferredCrashNode && nodeDetails.directExceptionLogs.length > 0 ? (
              <div
                data-testid="node-log-exception-callout"
                className="flex items-start gap-2.5 rounded-lg border border-orange-300 bg-orange-50 px-3.5 py-2.5 text-xs text-orange-950 dark:border-orange-800/80 dark:bg-orange-950/45 dark:text-orange-100"
              >
                <AlertTriangle
                  className="mt-0.5 h-4 w-4 shrink-0 text-orange-600 dark:text-orange-400"
                  aria-hidden="true"
                />
                <div className="min-w-0 space-y-1">
                  <div className="font-semibold">
                    High-Priority Log Exception ({nodeDetails.directExceptionLogs.length})
                  </div>
                  <p className="leading-relaxed text-orange-900 dark:text-orange-200">
                    This node logged {nodeDetails.directExceptionLogs.length} runtime exception
                    {nodeDetails.directExceptionLogs.length === 1 ? '' : 's'}
                    {nodeDetails.directSteps.some((s) => !s.isFailure)
                      ? ' even though it returned a non-failure outcome (so the journey continued without aborting).'
                      : '.'}
                  </p>
                  <p className="break-words rounded border border-orange-200 bg-white/80 px-2 py-1 font-mono text-[11px] text-orange-950 dark:border-orange-900/70 dark:bg-slate-950/60 dark:text-orange-100">
                    {summarizeExceptionLog(nodeDetails.directExceptionLogs[0]!, 220)}
                  </p>
                </div>
              </div>
            ) : !nodeDetails.isEnclosingCrashInnerTree &&
              nodeDetails.childExceptionSteps.length > 0 ? (
              <div
                data-testid="inner-log-exception-callout"
                className="flex items-start gap-2.5 rounded-lg border border-orange-300 bg-orange-50 px-3.5 py-2.5 text-xs text-orange-950 dark:border-orange-800/80 dark:bg-orange-950/45 dark:text-orange-100"
              >
                <AlertTriangle
                  className="mt-0.5 h-4 w-4 shrink-0 text-orange-600 dark:text-orange-400"
                  aria-hidden="true"
                />
                <div className="min-w-0 space-y-1">
                  <div className="font-semibold">
                    Inner Sub-Tree / Collector Log Exception ({nodeDetails.childExceptionCount})
                  </div>
                  <p className="leading-relaxed text-orange-900 dark:text-orange-200">
                    Runtime exception logs were detected inside{' '}
                    {nodeDetails.childExceptionSteps
                      .map((s) => `${s.displayName} (Step #${s.index})`)
                      .join(', ')}
                    . Inspect the step details below or open the inner tree to fix the root cause.
                  </p>
                </div>
              </div>
            ) : null}

            {/* Outcomes & PageNode children summary */}
            <div className="grid gap-4 md:grid-cols-2">
              <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-3 dark:border-slate-800 dark:bg-slate-950/60">
                <h3 className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  Configured Outcomes ({nodeDetails.outcomes.length})
                </h3>
                {nodeDetails.outcomes.length === 0 ? (
                  <p className="mt-1.5 text-xs text-slate-500 dark:text-slate-400">
                    Terminal or static node (no outbound connections).
                  </p>
                ) : (
                  <ul className="mt-2 space-y-1">
                    {nodeDetails.outcomes.map(([outcome, target]) => {
                      const wasTaken = nodeDetails.directSteps.some(
                        (s) => s.nodeOutcome === outcome,
                      );
                      return (
                        <li
                          key={`${outcome}-${target}`}
                          className="flex items-center justify-between gap-2 text-xs"
                        >
                          <span
                            className={`rounded px-1.5 py-0.5 font-mono text-[11px] font-semibold ${
                              wasTaken
                                ? 'bg-blue-100 text-blue-800 dark:bg-blue-950/80 dark:text-blue-200'
                                : 'bg-slate-200/80 text-slate-700 dark:bg-slate-800 dark:text-slate-300'
                            }`}
                          >
                            {outcome}
                          </span>
                          <span className="truncate font-mono text-[11px] text-slate-500 dark:text-slate-400">
                            → {target}
                          </span>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </div>

              {nodeDetails.pageChildren.length > 0 ? (
                <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-3 dark:border-slate-800 dark:bg-slate-950/60">
                  <h3 className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                    <Layers className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>PageNode Child Collectors ({nodeDetails.pageChildren.length})</span>
                  </h3>
                  <ul className="mt-2 space-y-1.5">
                    {nodeDetails.pageChildren.map((child) => (
                      <li
                        key={child.id}
                        className="flex items-center justify-between gap-2 rounded-md border border-slate-200 bg-white px-2.5 py-1.5 text-xs dark:border-slate-800 dark:bg-slate-900"
                      >
                        <span className="font-medium text-slate-800 dark:text-slate-200">
                          {child.displayName}
                        </span>
                        <span className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
                          {child.nodeType}
                        </span>
                      </li>
                    ))}
                  </ul>
                </div>
              ) : (
                <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-3 dark:border-slate-800 dark:bg-slate-950/60">
                  <h3 className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                    Execution Summary
                  </h3>
                  {nodeDetails.displayedSteps.length === 0 && nodeDetails.isInferredCrashNode ? (
                    <dl className="mt-2 grid grid-cols-2 gap-2 text-xs">
                      <div>
                        <dt className="text-[11px] text-slate-500 dark:text-slate-400">Status</dt>
                        <dd className="font-semibold text-rose-700 dark:text-rose-300">
                          Uncaught Exception
                        </dd>
                      </div>
                      <div>
                        <dt className="text-[11px] text-slate-500 dark:text-slate-400">
                          Abort Logs
                        </dt>
                        <dd className="font-semibold text-slate-900 dark:text-slate-100">
                          {nodeDetails.crashDebugLogs.length}
                        </dd>
                      </div>
                    </dl>
                  ) : nodeDetails.displayedSteps.length === 0 ? (
                    <p className="mt-1.5 text-xs text-slate-500 dark:text-slate-400">
                      This node was not traversed in the selected journey run.
                    </p>
                  ) : (
                    <dl className="mt-2 grid grid-cols-2 gap-2 text-xs">
                      <div>
                        <dt className="text-[11px] text-slate-500 dark:text-slate-400">Steps</dt>
                        <dd className="font-semibold text-slate-900 dark:text-slate-100">
                          {nodeDetails.displayedSteps.length}
                          {nodeDetails.childSteps.length > 0 ? (
                            <span className="ml-1 font-normal text-slate-500 dark:text-slate-400">
                              ({nodeDetails.childSteps.length}{' '}
                              {nodeDetails.nestedNodeIdSet.size > 0 ? 'inner' : 'collector'})
                            </span>
                          ) : null}
                        </dd>
                      </div>
                      <div>
                        <dt className="text-[11px] text-slate-500 dark:text-slate-400">
                          Correlated Logs
                        </dt>
                        <dd className="font-semibold text-slate-900 dark:text-slate-100">
                          {totalDebugLogs}
                        </dd>
                      </div>
                    </dl>
                  )}
                </div>
              )}
            </div>

            {!canViewSensitive ? (
              <div className="flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900 dark:border-amber-900/70 dark:bg-amber-950/40 dark:text-amber-200">
                <Lock className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span>
                  <strong>Tier-2 Support View:</strong> Raw debug JSON payloads and internal
                  Java/Nashorn stack traces are redacted on the server.
                </span>
              </div>
            ) : null}

            {/* Trace Steps & Correlated Debug Logs */}
            {nodeDetails.displayedSteps.length > 0 ? (
              <div className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                    Traversed Steps ({nodeDetails.displayedSteps.length}) &amp; Correlated Debug Logs
                  </h3>
                  {sourceEntries.length > 1 ? (
                    <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Filter logs by source">
                      <button
                        type="button"
                        onClick={() => setSourceFilter('all')}
                        aria-pressed={effectiveSourceFilter === 'all'}
                        className={`rounded-md border px-2 py-0.5 text-[11px] font-medium transition-colors ${
                          effectiveSourceFilter === 'all'
                            ? 'border-slate-900 bg-slate-900 text-white dark:border-slate-100 dark:bg-slate-100 dark:text-slate-900'
                            : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300'
                        }`}
                      >
                        All ({totalDebugLogs})
                      </button>
                      {sourceEntries.map(([src, count]) => {
                        const cat = getLogSourceCategory(src);
                        const activeBtn =
                          cat === 'idm'
                            ? 'border-teal-600 bg-teal-600 text-white dark:border-teal-400 dark:bg-teal-500 dark:text-slate-950'
                            : cat === 'platform'
                              ? 'border-amber-600 bg-amber-600 text-white dark:border-amber-400 dark:bg-amber-500 dark:text-slate-950'
                              : cat === 'ws'
                                ? 'border-violet-600 bg-violet-600 text-white dark:border-violet-400 dark:bg-violet-500 dark:text-slate-950'
                                : 'border-blue-600 bg-blue-600 text-white dark:border-blue-400 dark:bg-blue-500 dark:text-slate-950';
                        return (
                          <button
                            key={src}
                            type="button"
                            onClick={() => setSourceFilter(src)}
                            aria-pressed={effectiveSourceFilter === src}
                            className={`rounded-md border px-2 py-0.5 font-mono text-[11px] font-medium transition-colors ${
                              effectiveSourceFilter === src
                                ? activeBtn
                                : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300'
                            }`}
                          >
                            {src} ({count})
                          </button>
                        );
                      })}
                    </div>
                  ) : null}
                </div>
                {nodeDetails.displayedSteps.map((step) => {
                  const visibleLogs =
                    effectiveSourceFilter === 'all'
                      ? step.debugLogs
                      : step.debugLogs.filter((l) => l.logSource === effectiveSourceFilter);
                  const stepExceptionCount = getStepExceptionLogs(step).length;
                  const isCollectorChild =
                    step.nodeId !== nodeDetails.nodeId && nodeDetails.pageChildIdSet.has(step.nodeId);
                  const isInnerTreeStep =
                    step.nodeId !== nodeDetails.nodeId && nodeDetails.nestedNodeIdSet.has(step.nodeId);
                  const isRoutedFailureStep = Boolean(
                    nodeDetails.resolvedFailure?.isRoutedFailure &&
                      step.index === nodeDetails.resolvedFailure.stepNumber,
                  );
                  return (
                  <div
                    key={`${step.index}-${step.nodeId}-${step.transactionId}`}
                    className={`rounded-lg border p-3 ${
                      step.isFailure || isRoutedFailureStep
                        ? 'border-rose-300 bg-rose-50/50 dark:border-rose-900/70 dark:bg-rose-950/25'
                        : stepExceptionCount > 0
                          ? 'border-orange-300 bg-orange-50/45 dark:border-orange-800/80 dark:bg-orange-950/20'
                          : 'border-slate-200 bg-slate-50/50 dark:border-slate-800 dark:bg-slate-950/40'
                    }`}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="rounded bg-slate-900 px-1.5 py-0.5 font-mono text-[11px] font-bold text-white dark:bg-slate-100 dark:text-slate-900">
                          Step #{step.index}
                        </span>
                        {stepExceptionCount > 0 ? (
                          <span className="rounded bg-orange-700 px-1.5 py-0.5 font-mono text-[11px] font-bold text-white">
                            {stepExceptionCount === 1
                              ? '1 Exception'
                              : `${stepExceptionCount} Exceptions`}
                          </span>
                        ) : null}
                        {isCollectorChild ? (
                          <span className="rounded bg-slate-200/80 px-1.5 py-0.5 text-[11px] font-medium text-slate-700 dark:bg-slate-800 dark:text-slate-200">
                            Collector: {step.displayName}
                          </span>
                        ) : null}
                        {isInnerTreeStep ? (
                          <span className="rounded bg-blue-100 px-1.5 py-0.5 text-[11px] font-medium text-blue-800 dark:bg-blue-950/80 dark:text-blue-200">
                            {nodeDetails.innerTreeName}: {step.displayName}
                          </span>
                        ) : null}
                        {step.loopCount > 1 ? (
                          <span className="rounded bg-amber-100 px-1.5 py-0.5 font-mono text-[11px] font-semibold text-amber-900 dark:bg-amber-900/60 dark:text-amber-200">
                            Retry #{step.loopCount}
                          </span>
                        ) : null}
                        {step.nodeOutcome ? (
                          <span className="font-mono text-[11px] font-semibold text-slate-700 dark:text-slate-200">
                            outcome: {step.nodeOutcome}
                          </span>
                        ) : null}
                        <span className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
                          +{formatDurationMs(step.durationFromPrevMs)}
                        </span>
                      </div>

                      <div className="flex flex-wrap items-center gap-2 font-mono text-[11px] text-slate-500 dark:text-slate-400">
                        <span>tx: {step.transactionId || 'n/a'}</span>
                        <span>{step.timestamp}</span>
                      </div>
                    </div>

                    {visibleLogs.length === 0 ? (
                      <p className="mt-2 text-[11px] text-slate-500 dark:text-slate-400">
                        {step.debugLogs.length === 0
                          ? `No correlated debug events in ${queriedSourcesLabel} for this step.`
                          : `No ${effectiveSourceFilter} events for this step.`}
                      </p>
                    ) : (
                      <ul className="mt-2.5 space-y-2">
                        {visibleLogs.map((log, logIdx) => (
                          <DebugLogCard
                            key={`${step.index}-log-${logIdx}`}
                            log={log}
                            stepTransactionId={step.transactionId}
                            canViewSensitive={canViewSensitive}
                          />
                        ))}
                      </ul>
                    )}
                  </div>
                  );
                })}
              </div>
            ) : null}

            {nodeDetails.isInferredCrashNode && nodeDetails.inferredCrash ? (
              <div className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-xs font-semibold text-rose-800 dark:text-rose-200">
                    Uncaught Exception Correlated Logs ({nodeDetails.crashDebugLogs.length})
                  </h3>
                  {sourceEntries.length > 1 ? (
                    <div
                      className="flex flex-wrap items-center gap-1.5"
                      role="group"
                      aria-label="Filter crash logs by source"
                    >
                      <button
                        type="button"
                        onClick={() => setSourceFilter('all')}
                        aria-pressed={effectiveSourceFilter === 'all'}
                        className={`rounded-md border px-2 py-0.5 text-[11px] font-medium transition-colors ${
                          effectiveSourceFilter === 'all'
                            ? 'border-slate-900 bg-slate-900 text-white dark:border-slate-100 dark:bg-slate-100 dark:text-slate-900'
                            : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300'
                        }`}
                      >
                        All ({totalDebugLogs})
                      </button>
                      {sourceEntries.map(([src, count]) => (
                        <button
                          key={`crash-filter-${src}`}
                          type="button"
                          onClick={() => setSourceFilter(src)}
                          aria-pressed={effectiveSourceFilter === src}
                          className={`rounded-md border px-2 py-0.5 font-mono text-[11px] font-medium transition-colors ${
                            effectiveSourceFilter === src
                              ? 'border-blue-600 bg-blue-600 text-white dark:border-blue-400 dark:bg-blue-500 dark:text-slate-950'
                              : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300'
                          }`}
                        >
                          {src} ({count})
                        </button>
                      ))}
                    </div>
                  ) : null}
                </div>

                {(() => {
                  const visibleCrashLogs =
                    effectiveSourceFilter === 'all'
                      ? nodeDetails.crashDebugLogs
                      : nodeDetails.crashDebugLogs.filter(
                          (l) => l.logSource === effectiveSourceFilter,
                        );
                  return (
                    <div className="rounded-lg border border-rose-300 bg-rose-50/50 p-3 dark:border-rose-900/70 dark:bg-rose-950/25">
                      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="rounded bg-rose-600 px-1.5 py-0.5 font-mono text-[11px] font-bold text-white">
                            Aborted at Step #{nodeDetails.inferredCrash.failureStepNumber}
                          </span>
                          <span className="text-xs font-medium text-rose-900 dark:text-rose-200">
                            Entered from {nodeDetails.inferredCrash.precedingNodeDisplayName} (
                            {nodeDetails.inferredCrash.precedingOutcome})
                          </span>
                        </div>
                        <span className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
                          tx: {nodeDetails.inferredCrash.abortTransactionId || 'n/a'}
                        </span>
                      </div>

                      {visibleCrashLogs.length === 0 ? (
                        <p className="mt-2 text-[11px] text-slate-600 dark:text-slate-400">
                          {nodeDetails.crashDebugLogs.length === 0
                            ? `No correlated debug events in ${queriedSourcesLabel} for the abort transaction.`
                            : `No ${effectiveSourceFilter} events for the abort transaction.`}
                        </p>
                      ) : (
                        <ul className="mt-2.5 space-y-2">
                          {visibleCrashLogs.map((log, logIdx) => (
                            <DebugLogCard
                              key={`crash-log-${logIdx}`}
                              log={log}
                              stepTransactionId={nodeDetails.inferredCrash!.abortTransactionId}
                              canViewSensitive={canViewSensitive}
                            />
                          ))}
                        </ul>
                      )}
                    </div>
                  );
                })()}
              </div>
            ) : null}
          </div>
        </div>

        {/* Node Config JSON */}
        <div
          role="tabpanel"
          aria-labelledby="inspector-tab-config"
          hidden={activeTab !== 'config'}
        >
          <div className="space-y-4">
            <div>
              <h3 className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                AIC Node Configuration (<code className="font-mono">{nodeDetails.nodeId}</code>)
              </h3>
              <pre className="mt-2 max-h-80 overflow-auto rounded-lg border border-slate-200 bg-slate-950 p-3 font-mono text-xs text-slate-100 dark:border-slate-800">
                {JSON.stringify(
                  Object.keys(nodeDetails.nodeConfig).length > 0
                    ? nodeDetails.nodeConfig
                    : nodeDetails.treeMeta,
                  null,
                  2,
                )}
              </pre>
            </div>

            {nodeDetails.pageChildren.length > 0 ? (
              <div className="space-y-3">
                <h3 className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                  PageNode Child Configurations
                </h3>
                {nodeDetails.pageChildren.map((child) => (
                  <div key={child.id}>
                    <div className="text-[11px] font-medium text-slate-600 dark:text-slate-400">
                      {child.displayName} ({child.nodeType} — {child.id})
                    </div>
                    <pre className="mt-1 max-h-56 overflow-auto rounded-lg border border-slate-200 bg-slate-950 p-3 font-mono text-xs text-slate-100 dark:border-slate-800">
                      {JSON.stringify(child.config, null, 2)}
                    </pre>
                  </div>
                ))}
              </div>
            ) : null}
          </div>
        </div>

        {/* Script Source */}
        <div
          role="tabpanel"
          aria-labelledby="inspector-tab-script"
          hidden={activeTab !== 'script'}
        >
          {!nodeDetails.scriptId && nodeDetails.nodeType !== 'ScriptedDecisionNode' ? (
            <p className="text-xs text-slate-500 dark:text-slate-400">
              This node (<code className="font-mono">{nodeDetails.nodeType}</code>) does not
              reference an AIC script.
            </p>
          ) : !canViewSensitive ? (
            <div className="flex items-start gap-3 rounded-xl border border-amber-200 bg-amber-50 p-4 text-xs text-amber-950 dark:border-amber-900/70 dark:bg-amber-950/40 dark:text-amber-100">
              <Lock className="mt-0.5 h-5 w-5 shrink-0 text-amber-700 dark:text-amber-300" aria-hidden="true" />
              <div>
                <h3 className="font-semibold">
                  Script Source Restricted to IAM Engineers
                </h3>
                <p className="mt-1 text-amber-900/90 dark:text-amber-200/90">
                  Your account has the <strong>Tier-2 Support</strong> role. Proprietary{' '}
                  <code className="font-mono">ScriptedDecisionNode</code> source code is stripped on
                  the server and cannot be viewed in this panel.
                </p>
              </div>
            </div>
          ) : nodeDetails.decodedScript ? (
            <div className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs dark:border-slate-800 dark:bg-slate-950/60">
                <div>
                  <span className="font-semibold text-slate-900 dark:text-slate-100">
                    {nodeDetails.decodedScript.name}
                  </span>
                  {nodeDetails.decodedScript.description ? (
                    <p className="mt-0.5 text-[11px] text-slate-600 dark:text-slate-400">
                      {nodeDetails.decodedScript.description}
                    </p>
                  ) : null}
                </div>
                <div className="flex items-center gap-2 font-mono text-[11px]">
                  <span className="rounded bg-blue-100 px-2 py-0.5 font-semibold text-blue-800 dark:bg-blue-950 dark:text-blue-200">
                    {nodeDetails.decodedScript.language}
                  </span>
                  <span className="text-slate-500 dark:text-slate-400">
                    {nodeDetails.decodedScript.id}
                  </span>
                </div>
              </div>

              {nodeDetails.highlightedLines.size > 0 ? (
                <div className="flex items-center gap-2 rounded-lg border border-rose-200 bg-rose-50 px-3 py-1.5 text-xs text-rose-800 dark:border-rose-900/70 dark:bg-rose-950/40 dark:text-rose-200">
                  <AlertTriangle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  <span>
                    Correlated log exception references line{' '}
                    {Array.from(nodeDetails.highlightedLines).join(', ')}.
                  </span>
                </div>
              ) : null}

              <div className="max-h-96 overflow-auto rounded-lg border border-slate-200 bg-slate-950 font-mono text-xs text-slate-100 dark:border-slate-800">
                <table className="w-full border-collapse">
                  <tbody>
                    {nodeDetails.decodedScript.script.split('\n').map((lineText, idx) => {
                      const lineNumber = idx + 1;
                      const isHighlighted = nodeDetails.highlightedLines.has(lineNumber);
                      return (
                        <tr
                          key={lineNumber}
                          className={
                            isHighlighted
                              ? 'bg-rose-950/80 text-rose-100'
                              : 'hover:bg-slate-900/80'
                          }
                        >
                          <td className="w-11 select-none border-r border-slate-800 px-2.5 py-0.5 text-right text-[11px] text-slate-500">
                            {lineNumber}
                          </td>
                          <td className="whitespace-pre px-3 py-0.5">{lineText || ' '}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          ) : (
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Script <code className="font-mono">{nodeDetails.scriptId}</code> was not found in the
              cached journey bundle. Try clicking <strong>Sync Tree</strong> to refresh from AIC.
            </p>
          )}
        </div>
      </div>
    </section>
  );
}
