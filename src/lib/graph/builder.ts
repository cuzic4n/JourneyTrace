import type { Edge, Node } from '@xyflow/react';
import type { DecodedScript, JourneyBundle } from '@/lib/aic/journeys';
import { AIC_FAILURE_NODE_ID, AIC_SUCCESS_NODE_ID } from '@/lib/aic/constants';
import type { JourneyTrace, JourneyTraceStep } from '@/lib/logs/provider';
import { getStepExceptionLogs, summarizeExceptionLog } from '@/lib/logs/exceptions';
import type { LatencyTier } from '@/lib/replay/latency';

export type NodeVisualState =
  | 'completed'
  | 'retried'
  | 'exception'
  | 'failed'
  | 'untraversed'
  | 'active';

export interface PageChildSummary {
  id: string;
  displayName: string;
  nodeType: string;
}

export type OutcomeVisualState = 'traversed' | 'active' | 'failed';

export function getOutcomeHandleId(outcome: string): string {
  return `outcome:${outcome}`;
}

export interface JourneyNodeData extends Record<string, unknown> {
  nodeId: string;
  displayName: string;
  nodeType: string;
  isStatic: boolean;
  staticKind?: 'start' | 'success' | 'failure';
  visualState: NodeVisualState;
  stepNumbers: number[];
  loopCount: number;
  durationMs: number | null;
  lastOutcome: string | null;
  hasFailure: boolean;
  isInferredCrash?: boolean;
  logExceptionCount?: number;
  nestedExceptionCount?: number;
  exceptionSummary?: string | null;
  isCurrentStep: boolean;
  outcomes: string[];
  outcomeStates?: Record<string, OutcomeVisualState>;
  pageChildren: PageChildSummary[];
  innerTreeName: string | null;
  hasNestedTree: boolean;
  nestedStepNumbers: number[];
  heatmapEnabled?: boolean;
  latencyTier?: LatencyTier;
  latencyPct?: number;
}

export interface JourneyEdgeData extends Record<string, unknown> {
  outcome: string | null;
  traversed: boolean;
  isActive: boolean;
  isFailure: boolean;
  isSelfLoop: boolean;
  stepNumbers: number[];
  parallelIndex: number;
  parallelTotal: number;
  avoidanceOffset?: number;
}

export type JourneyFlowNode = Node<JourneyNodeData, 'journeyNode'>;
export type JourneyFlowEdge = Edge<JourneyEdgeData>;

function asRecord(value: unknown): Record<string, unknown> {
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    return value as Record<string, unknown>;
  }
  return {};
}

function toFiniteNumber(value: unknown, fallback = 0): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

function extractNodeType(
  treeMeta: Record<string, unknown>,
  nodeConfig: Record<string, unknown>,
): string {
  if (typeof treeMeta.nodeType === 'string' && treeMeta.nodeType.trim()) {
    return treeMeta.nodeType.trim();
  }
  if (typeof nodeConfig.nodeType === 'string' && nodeConfig.nodeType.trim()) {
    return nodeConfig.nodeType.trim();
  }
  const typeObj = asRecord(nodeConfig._type);
  if (typeof typeObj._id === 'string' && typeObj._id.trim()) {
    return typeObj._id.trim();
  }
  return 'UnknownNode';
}

function extractDisplayName(
  nodeId: string,
  nodeType: string,
  treeMeta: Record<string, unknown>,
  nodeConfig: Record<string, unknown>,
): string {
  if (typeof treeMeta.displayName === 'string' && treeMeta.displayName.trim()) {
    return treeMeta.displayName.trim();
  }
  if (typeof nodeConfig.displayName === 'string' && nodeConfig.displayName.trim()) {
    return nodeConfig.displayName.trim();
  }
  const typeObj = asRecord(nodeConfig._type);
  if (typeof typeObj.name === 'string' && typeObj.name.trim()) {
    return typeObj.name.trim();
  }
  return nodeType || nodeId;
}

function extractPageChildren(
  nodeConfig: Record<string, unknown>,
  nodesJson: Record<string, unknown>,
): PageChildSummary[] {
  if (!Array.isArray(nodeConfig.nodes)) {
    return [];
  }
  const children: PageChildSummary[] = [];
  for (const rawChild of nodeConfig.nodes) {
    const child = asRecord(rawChild);
    const id =
      (typeof child._id === 'string' && child._id.trim()) ||
      (typeof child.id === 'string' && child.id.trim()) ||
      '';
    if (!id) {
      continue;
    }
    const childConfig = asRecord(nodesJson[id]);
    const nodeType =
      (typeof child.nodeType === 'string' && child.nodeType.trim()) ||
      (typeof childConfig.nodeType === 'string' && childConfig.nodeType.trim()) ||
      (typeof asRecord(childConfig._type)._id === 'string'
        ? String(asRecord(childConfig._type)._id).trim()
        : '') ||
      'Node';
    const displayName =
      (typeof child.displayName === 'string' && child.displayName.trim()) ||
      (typeof childConfig.displayName === 'string' && childConfig.displayName.trim()) ||
      (typeof asRecord(childConfig._type).name === 'string'
        ? String(asRecord(childConfig._type).name).trim()
        : '') ||
      nodeType;
    children.push({ id, displayName, nodeType });
  }
  return children;
}

function extractConnections(treeMeta: Record<string, unknown>): Record<string, string> {
  const raw = asRecord(treeMeta.connections);
  const connections: Record<string, string> = {};
  for (const [outcome, target] of Object.entries(raw)) {
    if (typeof target === 'string' && target.trim().length > 0) {
      connections[outcome] = target.trim();
    }
  }
  return connections;
}

function getStaticNodeDescriptor(nodeId: string): {
  displayName: string;
  nodeType: string;
  staticKind?: 'start' | 'success' | 'failure';
} {
  if (nodeId === 'startNode') {
    return { displayName: 'Start', nodeType: 'StartNode', staticKind: 'start' };
  }
  if (nodeId === AIC_SUCCESS_NODE_ID) {
    return { displayName: 'Success', nodeType: 'Success', staticKind: 'success' };
  }
  if (nodeId === AIC_FAILURE_NODE_ID) {
    return { displayName: 'Failure', nodeType: 'Failure', staticKind: 'failure' };
  }
  return { displayName: nodeId, nodeType: 'StaticNode' };
}

function collectNestedNodeIds(bundle: JourneyBundle, seen = new Set<string>()): Set<string> {
  if (seen.has(bundle.treeName)) {
    return new Set();
  }
  seen.add(bundle.treeName);
  const ids = new Set<string>(Object.keys(asRecord(bundle.treeJson.nodes)));
  for (const child of Object.values(bundle.nestedTrees ?? {})) {
    for (const childNodeId of collectNestedNodeIds(child, seen)) {
      ids.add(childNodeId);
    }
  }
  return ids;
}

function collectNestedNodeAndCollectorIds(
  bundle: JourneyBundle,
  seen = new Set<string>(),
): Set<string> {
  if (seen.has(bundle.treeName)) {
    return new Set();
  }
  seen.add(bundle.treeName);
  const ids = new Set<string>([
    ...Object.keys(asRecord(bundle.treeJson.nodes)),
    ...Object.keys(asRecord(bundle.nodesJson)),
  ]);
  for (const child of Object.values(bundle.nestedTrees ?? {})) {
    for (const childNodeId of collectNestedNodeAndCollectorIds(child, seen)) {
      ids.add(childNodeId);
    }
  }
  return ids;
}

export interface InferredCrashedNode {
  nodeId: string;
  displayName: string;
  nodeType: string;
  treeName: string;
  subTreePath: string[];
  enclosingInnerNodeIds: string[];
  failureStepIndex: number;
  failureStepNumber: number;
  precedingStepIndex: number;
  precedingStepNumber: number;
  precedingNodeId: string;
  precedingNodeDisplayName: string;
  precedingOutcome: string;
  abortTransactionId: string;
}

export interface ResolvedFailureTarget {
  nodeId: string;
  displayName: string;
  treeName: string;
  subTreePath: string[];
  enclosingInnerNodeIds: string[];
  stepIndex: number;
  stepNumber: number;
  outcome?: string | null;
  isInferredCrash: boolean;
  isRoutedFailure?: boolean;
  inferredCrash: InferredCrashedNode | null;
}

export interface ResolvedLogExceptionTarget {
  nodeId: string;
  canvasNodeId: string;
  displayName: string;
  treeName: string;
  subTreePath: string[];
  enclosingInnerNodeIds: string[];
  stepIndex: number;
  stepNumber: number;
  exceptionCount: number;
  summary: string;
}

export interface BuildReactFlowGraphOptions {
  rootBundle?: JourneyBundle | null;
}

export interface ResolvedStepTarget {
  bundle: JourneyBundle;
  treeName: string;
  subTreePath: string[];
  canvasNodeId: string;
  stepNodeId: string;
  isInferredCrash: boolean;
}

interface BundleNodeLocation {
  bundle: JourneyBundle;
  subTreePath: string[];
  enclosingInnerNodeIds: string[];
}

function extractInnerTreeName(
  treeMeta: Record<string, unknown>,
  nodeConfig: Record<string, unknown>,
): string | null {
  const nodeType = extractNodeType(treeMeta, nodeConfig);
  if (nodeType !== 'InnerTreeEvaluatorNode') {
    return null;
  }
  return (
    (typeof nodeConfig.tree === 'string' && nodeConfig.tree.trim()) ||
    (typeof treeMeta.tree === 'string' && treeMeta.tree.trim()) ||
    null
  );
}

function searchNestedBundles<T>(
  bundle: JourneyBundle,
  subTreePath: string[],
  enclosingInnerNodeIds: string[],
  recurse: (
    childBundle: JourneyBundle,
    childSubTreePath: string[],
    childEnclosingInnerNodeIds: string[],
  ) => T | null,
): T | null {
  const treeNodes = asRecord(bundle.treeJson.nodes);
  const nodesJson = asRecord(bundle.nodesJson);
  const nestedTrees = bundle.nestedTrees ?? {};
  const checkedChildNames = new Set<string>();

  for (const [evalNodeId, rawMeta] of Object.entries(treeNodes)) {
    const treeMeta = asRecord(rawMeta);
    const nodeConfig = asRecord(nodesJson[evalNodeId]);
    const innerTreeName = extractInnerTreeName(treeMeta, nodeConfig);
    if (innerTreeName && nestedTrees[innerTreeName]) {
      checkedChildNames.add(innerTreeName);
      const found = recurse(
        nestedTrees[innerTreeName],
        [...subTreePath, innerTreeName],
        [...enclosingInnerNodeIds, evalNodeId],
      );
      if (found) {
        return found;
      }
    }
  }

  for (const [childName, childBundle] of Object.entries(nestedTrees)) {
    if (checkedChildNames.has(childName)) {
      continue;
    }
    const found = recurse(childBundle, [...subTreePath, childName], enclosingInnerNodeIds);
    if (found) {
      return found;
    }
  }

  return null;
}

function findNodeLocationInBundle(
  bundle: JourneyBundle,
  nodeId: string,
  subTreePath: string[] = [],
  enclosingInnerNodeIds: string[] = [],
  visited = new Set<string>(),
): BundleNodeLocation | null {
  if (visited.has(bundle.treeName)) {
    return null;
  }
  visited.add(bundle.treeName);

  const treeNodes = asRecord(bundle.treeJson.nodes);
  if (treeNodes[nodeId]) {
    return { bundle, subTreePath, enclosingInnerNodeIds };
  }

  return searchNestedBundles(
    bundle,
    subTreePath,
    enclosingInnerNodeIds,
    (childBundle, childPath, childEnclosing) =>
      findNodeLocationInBundle(childBundle, nodeId, childPath, childEnclosing, visited),
  );
}

function findPageChildLocationInBundle(
  bundle: JourneyBundle,
  childNodeId: string,
  subTreePath: string[] = [],
  enclosingInnerNodeIds: string[] = [],
  visited = new Set<string>(),
): {
  bundle: JourneyBundle;
  subTreePath: string[];
  enclosingInnerNodeIds: string[];
  pageNodeId: string | null;
} | null {
  if (visited.has(bundle.treeName)) {
    return null;
  }
  visited.add(bundle.treeName);

  const treeNodes = asRecord(bundle.treeJson.nodes);
  const nodesJson = asRecord(bundle.nodesJson);

  for (const [nodeId, rawMeta] of Object.entries(treeNodes)) {
    const treeMeta = asRecord(rawMeta);
    const nodeConfig = asRecord(nodesJson[nodeId]);
    if (extractNodeType(treeMeta, nodeConfig) !== 'PageNode') {
      continue;
    }
    const pageChildren = extractPageChildren(nodeConfig, nodesJson);
    if (pageChildren.some((child) => child.id === childNodeId)) {
      return { bundle, subTreePath, enclosingInnerNodeIds, pageNodeId: nodeId };
    }
  }

  if (nodesJson[childNodeId]) {
    return { bundle, subTreePath, enclosingInnerNodeIds, pageNodeId: null };
  }

  return searchNestedBundles(
    bundle,
    subTreePath,
    enclosingInnerNodeIds,
    (childBundle, childPath, childEnclosing) =>
      findPageChildLocationInBundle(
        childBundle,
        childNodeId,
        childPath,
        childEnclosing,
        visited,
      ),
  );
}

/**
 * Infers an uncaught exception crash target when PingOne AIC aborts immediately
 * after a preceding completed node without emitting a completion step for the
 * entered node.
 */
export function inferCrashedNodeInBundle(
  rootBundle: JourneyBundle | null,
  trace: JourneyTrace | null,
): InferredCrashedNode | null {
  if (!rootBundle || !trace || trace.steps.length === 0) {
    return null;
  }

  let terminalFailureIdx = -1;
  for (let i = trace.steps.length - 1; i >= 0; i -= 1) {
    if (trace.steps[i]?.nodeId === AIC_FAILURE_NODE_ID) {
      terminalFailureIdx = i;
      break;
    }
  }

  if (terminalFailureIdx < 0 && trace.run.status !== 'failure') {
    return null;
  }

  const failureStepIndex =
    terminalFailureIdx >= 0 ? terminalFailureIdx : trace.steps.length - 1;
  const searchFrom =
    terminalFailureIdx >= 0 ? terminalFailureIdx - 1 : trace.steps.length - 1;

  let precedingStepIndex = -1;
  let prevStep: JourneyTraceStep | null = null;
  for (let i = searchFrom; i >= 0; i -= 1) {
    const candidate = trace.steps[i];
    if (
      candidate &&
      candidate.nodeId !== AIC_FAILURE_NODE_ID &&
      candidate.nodeId !== AIC_SUCCESS_NODE_ID
    ) {
      precedingStepIndex = i;
      prevStep = candidate;
      break;
    }
  }

  if (!prevStep || prevStep.isFailure || !prevStep.nodeOutcome) {
    return null;
  }

  const loc = findNodeLocationInBundle(rootBundle, prevStep.nodeId);
  if (!loc) {
    return null;
  }

  const prevNodes = asRecord(loc.bundle.treeJson.nodes);
  const connections = extractConnections(asRecord(prevNodes[prevStep.nodeId]));
  let targetId: string | undefined = connections[prevStep.nodeOutcome];

  if (
    !targetId ||
    targetId === AIC_FAILURE_NODE_ID ||
    targetId === AIC_SUCCESS_NODE_ID
  ) {
    return null;
  }

  let targetBundle = loc.bundle;
  const subTreePath = [...loc.subTreePath];
  const enclosingInnerNodeIds = [...loc.enclosingInnerNodeIds];
  const visitedTrees = new Set<string>([targetBundle.treeName]);

  for (let depth = 0; depth < 16; depth += 1) {
    const targetNodes = asRecord(targetBundle.treeJson.nodes);
    const targetNodesJson = asRecord(targetBundle.nodesJson);
    const targetMeta = asRecord(targetNodes[targetId]);
    const targetConfig = asRecord(targetNodesJson[targetId]);
    const innerTreeName = extractInnerTreeName(targetMeta, targetConfig);
    if (!innerTreeName) {
      break;
    }
    const nextBundle = targetBundle.nestedTrees?.[innerTreeName];
    if (!nextBundle || visitedTrees.has(nextBundle.treeName)) {
      break;
    }
    const nextEntryId =
      typeof nextBundle.treeJson.entryNodeId === 'string' &&
      nextBundle.treeJson.entryNodeId.trim()
        ? nextBundle.treeJson.entryNodeId.trim()
        : '';
    const nextNodes = asRecord(nextBundle.treeJson.nodes);
    if (!nextEntryId || !nextNodes[nextEntryId]) {
      break;
    }
    visitedTrees.add(nextBundle.treeName);
    enclosingInnerNodeIds.push(targetId);
    subTreePath.push(innerTreeName);
    targetBundle = nextBundle;
    targetId = nextEntryId;
  }

  const finalNodes = asRecord(targetBundle.treeJson.nodes);
  if (!finalNodes[targetId]) {
    return null;
  }

  const finalTreeMeta = asRecord(finalNodes[targetId]);
  const finalNodeConfig = asRecord(asRecord(targetBundle.nodesJson)[targetId]);
  const nodeType = extractNodeType(finalTreeMeta, finalNodeConfig);
  const displayName = extractDisplayName(
    targetId,
    nodeType,
    finalTreeMeta,
    finalNodeConfig,
  );
  const failureStep = trace.steps[failureStepIndex];

  return {
    nodeId: targetId,
    displayName,
    nodeType,
    treeName: targetBundle.treeName,
    subTreePath,
    enclosingInnerNodeIds,
    failureStepIndex,
    failureStepNumber: failureStep?.index ?? failureStepIndex + 1,
    precedingStepIndex,
    precedingStepNumber: prevStep.index,
    precedingNodeId: prevStep.nodeId,
    precedingNodeDisplayName: prevStep.displayName || prevStep.nodeId,
    precedingOutcome: prevStep.nodeOutcome,
    abortTransactionId:
      failureStep?.transactionId || prevStep.transactionId || '',
  };
}

function resolveConnectionTarget(
  connections: Record<string, string>,
  outcome: string | null,
): string | undefined {
  if (!outcome) {
    return undefined;
  }
  if (connections[outcome]) {
    return connections[outcome];
  }
  const lower = outcome.toLowerCase();
  for (const [key, target] of Object.entries(connections)) {
    if (key.toLowerCase() === lower) {
      return target;
    }
  }
  return undefined;
}

function resolveRoutedFailureInBundle(
  rootBundle: JourneyBundle | null,
  trace: JourneyTrace,
): ResolvedFailureTarget | null {
  let terminalFailureIdx = -1;
  for (let i = trace.steps.length - 1; i >= 0; i -= 1) {
    if (trace.steps[i]?.nodeId === AIC_FAILURE_NODE_ID) {
      terminalFailureIdx = i;
      break;
    }
  }
  if (terminalFailureIdx < 0) {
    return null;
  }

  if (!rootBundle) {
    for (let i = terminalFailureIdx - 1; i >= 0; i -= 1) {
      const candidate = trace.steps[i];
      if (
        !candidate ||
        candidate.nodeId === AIC_FAILURE_NODE_ID ||
        candidate.nodeId === AIC_SUCCESS_NODE_ID
      ) {
        continue;
      }
      const outcomeLower = candidate.nodeOutcome?.toLowerCase() ?? '';
      if (
        candidate.nodeType === 'InnerTreeEvaluatorNode' &&
        (outcomeLower === 'false' || candidate.isFailure)
      ) {
        continue;
      }
      if (candidate.isFailure || outcomeLower === 'false') {
        return {
          nodeId: candidate.nodeId,
          displayName: candidate.displayName || candidate.nodeId,
          treeName: trace.run.treeName,
          subTreePath: [],
          enclosingInnerNodeIds: [],
          stepIndex: i,
          stepNumber: candidate.index,
          outcome: candidate.nodeOutcome,
          isInferredCrash: false,
          isRoutedFailure: true,
          inferredCrash: null,
        };
      }
      break;
    }
    return null;
  }

  let expectedBundle: JourneyBundle | null = null;
  let expectedSubTreePath: string[] = [];
  let expectedEnclosing: string[] = [];
  let deepestMatch: ResolvedFailureTarget | null = null;

  for (let cursor = terminalFailureIdx - 1; cursor >= 0; cursor -= 1) {
    const step = trace.steps[cursor];
    if (
      !step ||
      step.nodeId === AIC_FAILURE_NODE_ID ||
      step.nodeId === AIC_SUCCESS_NODE_ID
    ) {
      continue;
    }

    let loc: BundleNodeLocation | null = null;
    if (expectedBundle) {
      if (asRecord(expectedBundle.treeJson.nodes)[step.nodeId]) {
        loc = {
          bundle: expectedBundle,
          subTreePath: expectedSubTreePath,
          enclosingInnerNodeIds: expectedEnclosing,
        };
      } else {
        loc = findNodeLocationInBundle(
          expectedBundle,
          step.nodeId,
          expectedSubTreePath,
          expectedEnclosing,
        );
      }
      if (!loc) {
        break;
      }
    } else {
      loc = findNodeLocationInBundle(rootBundle, step.nodeId);
      if (!loc) {
        break;
      }
    }

    const treeMeta = asRecord(asRecord(loc.bundle.treeJson.nodes)[step.nodeId]);
    const nodeConfig = asRecord(asRecord(loc.bundle.nodesJson)[step.nodeId]);
    const connections = extractConnections(treeMeta);
    const targetId = resolveConnectionTarget(connections, step.nodeOutcome);
    const routesToFailure = targetId === AIC_FAILURE_NODE_ID || step.isFailure;
    if (!routesToFailure) {
      break;
    }

    const nodeType = extractNodeType(treeMeta, nodeConfig);
    const displayName =
      step.displayName || extractDisplayName(step.nodeId, nodeType, treeMeta, nodeConfig);

    deepestMatch = {
      nodeId: step.nodeId,
      displayName,
      treeName: loc.bundle.treeName,
      subTreePath: loc.subTreePath,
      enclosingInnerNodeIds: loc.enclosingInnerNodeIds,
      stepIndex: cursor,
      stepNumber: step.index,
      outcome: step.nodeOutcome,
      isInferredCrash: false,
      isRoutedFailure: true,
      inferredCrash: null,
    };

    const innerTreeName = extractInnerTreeName(treeMeta, nodeConfig);
    if (innerTreeName && loc.bundle.nestedTrees?.[innerTreeName]) {
      expectedBundle = loc.bundle.nestedTrees[innerTreeName];
      expectedSubTreePath = [...loc.subTreePath, innerTreeName];
      expectedEnclosing = [...loc.enclosingInnerNodeIds, step.nodeId];
      continue;
    }

    break;
  }

  return deepestMatch;
}

/**
 * Resolves the root-cause failing node (uncaught exception crash target,
 * routed-to-Failure decision node across inner trees, or explicit non-terminal
 * failure step) across root and nested sub-trees.
 */
export function resolveFailureTargetInBundle(
  rootBundle: JourneyBundle | null,
  trace: JourneyTrace | null,
): ResolvedFailureTarget | null {
  if (!trace || trace.steps.length === 0) {
    return null;
  }

  if (rootBundle) {
    const inferredCrash = inferCrashedNodeInBundle(rootBundle, trace);
    if (inferredCrash) {
      return {
        nodeId: inferredCrash.nodeId,
        displayName: inferredCrash.displayName,
        treeName: inferredCrash.treeName,
        subTreePath: inferredCrash.subTreePath,
        enclosingInnerNodeIds: inferredCrash.enclosingInnerNodeIds,
        stepIndex: inferredCrash.failureStepIndex,
        stepNumber: inferredCrash.failureStepNumber,
        outcome: null,
        isInferredCrash: true,
        isRoutedFailure: false,
        inferredCrash,
      };
    }
  }

  const routedFailure = resolveRoutedFailureInBundle(rootBundle, trace);
  if (routedFailure) {
    return routedFailure;
  }

  const nonTerminalIdx = trace.steps.findIndex(
    (s) => s.isFailure && s.nodeId !== AIC_FAILURE_NODE_ID,
  );
  if (nonTerminalIdx >= 0) {
    const step = trace.steps[nonTerminalIdx]!;
    const loc = rootBundle
      ? findNodeLocationInBundle(rootBundle, step.nodeId)
      : null;
    return {
      nodeId: step.nodeId,
      displayName: step.displayName || step.nodeId,
      treeName: loc?.bundle.treeName ?? rootBundle?.treeName ?? trace.run.treeName,
      subTreePath: loc?.subTreePath ?? [],
      enclosingInnerNodeIds: loc?.enclosingInnerNodeIds ?? [],
      stepIndex: nonTerminalIdx,
      stepNumber: step.index,
      outcome: step.nodeOutcome,
      isInferredCrash: false,
      isRoutedFailure: false,
      inferredCrash: null,
    };
  }

  const fallbackIdx = trace.steps.findIndex((s) => s.isFailure);
  if (fallbackIdx < 0) {
    return null;
  }
  const fallbackStep = trace.steps[fallbackIdx]!;
  return {
    nodeId: fallbackStep.nodeId,
    displayName: fallbackStep.displayName || fallbackStep.nodeId,
    treeName: rootBundle?.treeName ?? trace.run.treeName,
    subTreePath: [],
    enclosingInnerNodeIds: [],
    stepIndex: fallbackIdx,
    stepNumber: fallbackStep.index,
    outcome: fallbackStep.nodeOutcome,
    isInferredCrash: false,
    isRoutedFailure: false,
    inferredCrash: null,
  };
}

/**
 * Resolves the owning journey tree bundle, breadcrumb path, and visible canvas
 * node ID for a single trace step so scrubber playback automatically drills
 * into inner trees and highlights container nodes for collector/crash steps.
 */
export function resolveStepTargetInBundle(
  rootBundle: JourneyBundle | null,
  trace: JourneyTrace | null,
  stepIndex: number,
): ResolvedStepTarget | null {
  if (!rootBundle || !trace || stepIndex < 0 || stepIndex >= trace.steps.length) {
    return null;
  }

  const step = trace.steps[stepIndex]!;
  const inferredCrash = inferCrashedNodeInBundle(rootBundle, trace);
  if (inferredCrash && stepIndex === inferredCrash.failureStepIndex) {
    let crashBundle: JourneyBundle = rootBundle;
    for (const segment of inferredCrash.subTreePath) {
      const next = crashBundle.nestedTrees?.[segment];
      if (!next) {
        break;
      }
      crashBundle = next;
    }
    return {
      bundle: crashBundle,
      treeName: crashBundle.treeName,
      subTreePath: inferredCrash.subTreePath,
      canvasNodeId: inferredCrash.nodeId,
      stepNodeId: step.nodeId,
      isInferredCrash: true,
    };
  }

  if (
    step.nodeId === AIC_SUCCESS_NODE_ID ||
    step.nodeId === AIC_FAILURE_NODE_ID ||
    step.nodeId === 'startNode'
  ) {
    return {
      bundle: rootBundle,
      treeName: rootBundle.treeName,
      subTreePath: [],
      canvasNodeId: step.nodeId,
      stepNodeId: step.nodeId,
      isInferredCrash: false,
    };
  }

  const loc = findNodeLocationInBundle(rootBundle, step.nodeId);
  if (loc) {
    return {
      bundle: loc.bundle,
      treeName: loc.bundle.treeName,
      subTreePath: loc.subTreePath,
      canvasNodeId: step.nodeId,
      stepNodeId: step.nodeId,
      isInferredCrash: false,
    };
  }

  const pageLoc = findPageChildLocationInBundle(rootBundle, step.nodeId);
  if (pageLoc) {
    return {
      bundle: pageLoc.bundle,
      treeName: pageLoc.bundle.treeName,
      subTreePath: pageLoc.subTreePath,
      canvasNodeId: pageLoc.pageNodeId ?? step.nodeId,
      stepNodeId: step.nodeId,
      isInferredCrash: false,
    };
  }

  return {
    bundle: rootBundle,
    treeName: rootBundle.treeName,
    subTreePath: [],
    canvasNodeId: step.nodeId,
    stepNodeId: step.nodeId,
    isInferredCrash: false,
  };
}

/**
 * Resolves all trace steps that logged runtime exceptions (including WARN-level
 * exceptions on otherwise-successful nodes), mapping each to its owning tree and
 * visible canvas node ID.
 */
export function resolveLogExceptionTargetsInBundle(
  rootBundle: JourneyBundle | null,
  trace: JourneyTrace | null,
): ResolvedLogExceptionTarget[] {
  if (!trace || trace.steps.length === 0) {
    return [];
  }

  const targets: ResolvedLogExceptionTarget[] = [];

  for (let stepIndex = 0; stepIndex < trace.steps.length; stepIndex += 1) {
    const step = trace.steps[stepIndex]!;
    const exLogs = getStepExceptionLogs(step);
    if (exLogs.length === 0) {
      continue;
    }

    const summary = summarizeExceptionLog(exLogs[0]!);
    const displayName = step.displayName || step.nodeId;

    if (!rootBundle) {
      targets.push({
        nodeId: step.nodeId,
        canvasNodeId: step.nodeId,
        displayName,
        treeName: trace.run.treeName,
        subTreePath: [],
        enclosingInnerNodeIds: [],
        stepIndex,
        stepNumber: step.index,
        exceptionCount: exLogs.length,
        summary,
      });
      continue;
    }

    const loc = findNodeLocationInBundle(rootBundle, step.nodeId);
    if (loc) {
      targets.push({
        nodeId: step.nodeId,
        canvasNodeId: step.nodeId,
        displayName,
        treeName: loc.bundle.treeName,
        subTreePath: loc.subTreePath,
        enclosingInnerNodeIds: loc.enclosingInnerNodeIds,
        stepIndex,
        stepNumber: step.index,
        exceptionCount: exLogs.length,
        summary,
      });
      continue;
    }

    const pageLoc = findPageChildLocationInBundle(rootBundle, step.nodeId);
    if (pageLoc) {
      targets.push({
        nodeId: step.nodeId,
        canvasNodeId: pageLoc.pageNodeId ?? step.nodeId,
        displayName,
        treeName: pageLoc.bundle.treeName,
        subTreePath: pageLoc.subTreePath,
        enclosingInnerNodeIds: pageLoc.enclosingInnerNodeIds,
        stepIndex,
        stepNumber: step.index,
        exceptionCount: exLogs.length,
        summary,
      });
      continue;
    }

    targets.push({
      nodeId: step.nodeId,
      canvasNodeId: step.nodeId,
      displayName,
      treeName: rootBundle.treeName,
      subTreePath: [],
      enclosingInnerNodeIds: [],
      stepIndex,
      stepNumber: step.index,
      exceptionCount: exLogs.length,
      summary,
    });
  }

  return targets;
}

/**
 * Transforms a PingOne AIC `JourneyBundle` and optional `JourneyTrace` (plus optional 0-based
 * `activeStepIndex` cursor) into React Flow `nodes` and `edges` preserving exact AIC coordinates.
 */
export function buildReactFlowGraph(
  journey: JourneyBundle,
  trace: JourneyTrace | null,
  activeStepIndex?: number | null,
  options?: BuildReactFlowGraphOptions,
): { nodes: JourneyFlowNode[]; edges: JourneyFlowEdge[] } {
  const treeJson = asRecord(journey.treeJson);
  const rawNodes = asRecord(treeJson.nodes);
  const rawStaticNodes = asRecord(treeJson.staticNodes);
  const nodesJson = asRecord(journey.nodesJson);
  const nestedTrees = journey.nestedTrees ?? {};

  let visibleSteps: JourneyTraceStep[] = [];
  let activeStep: JourneyTraceStep | null = null;

  if (trace && trace.steps.length > 0) {
    if (activeStepIndex === null || activeStepIndex === undefined) {
      visibleSteps = trace.steps;
      activeStep = null;
    } else if (activeStepIndex >= 0 && Number.isFinite(activeStepIndex)) {
      const clampedIndex = Math.min(Math.floor(activeStepIndex), trace.steps.length - 1);
      visibleSteps = trace.steps.slice(0, clampedIndex + 1);
      activeStep = trace.steps[clampedIndex] ?? null;
    }
  }

  const regularNodeIds = new Set(Object.keys(rawNodes));
  const staticNodeIds = new Set(Object.keys(rawStaticNodes));
  const allNodeIds = new Set<string>([...regularNodeIds, ...staticNodeIds]);

  const inferredCrash = inferCrashedNodeInBundle(
    options?.rootBundle ?? journey,
    trace,
  );
  const isCrashVisible = Boolean(
    inferredCrash &&
      (activeStepIndex === null ||
        activeStepIndex === undefined ||
        activeStepIndex >= inferredCrash.failureStepIndex),
  );
  const resolvedFailure = resolveFailureTargetInBundle(
    options?.rootBundle ?? journey,
    trace,
  );
  const isRoutedFailureVisible = Boolean(
    resolvedFailure &&
      !resolvedFailure.isInferredCrash &&
      resolvedFailure.isRoutedFailure &&
      (activeStepIndex === null ||
        activeStepIndex === undefined ||
        activeStepIndex >= resolvedFailure.stepIndex),
  );

  const isRootTree =
    !trace ||
    !trace.run.treeName ||
    trace.run.treeName === 'Unknown' ||
    journey.treeName === trace.run.treeName;

  const hasTraversedRegularNode = visibleSteps.some((step) => regularNodeIds.has(step.nodeId));

  // Track which terminal static nodes were reached from traversed nodes in this tree
  const terminalReachedByEdge = new Set<string>();
  const stepsByNodeId = new Map<string, JourneyTraceStep[]>();
  const traversedEdges = new Map<
    string,
    { stepNumbers: number[]; isActive: boolean; isFailure: boolean }
  >();

  for (const step of visibleSteps) {
    const isTerminalStatic =
      step.nodeId === AIC_SUCCESS_NODE_ID || step.nodeId === AIC_FAILURE_NODE_ID;
    const allowMatch = isTerminalStatic ? isRootTree : true;
    if (allowMatch) {
      const bucket = stepsByNodeId.get(step.nodeId) ?? [];
      bucket.push(step);
      stepsByNodeId.set(step.nodeId, bucket);
    }

    if (step.nodeOutcome !== null && rawNodes[step.nodeId]) {
      const connections = extractConnections(asRecord(rawNodes[step.nodeId]));
      const targetId = connections[step.nodeOutcome];
      if (targetId && allNodeIds.has(targetId)) {
        if (targetId === AIC_SUCCESS_NODE_ID || targetId === AIC_FAILURE_NODE_ID) {
          terminalReachedByEdge.add(targetId);
        }
        const edgeId = `edge:${step.nodeId}:${step.nodeOutcome}->${targetId}`;
        const prev = traversedEdges.get(edgeId) ?? {
          stepNumbers: [],
          isActive: false,
          isFailure: false,
        };
        prev.stepNumbers.push(step.index);
        if (activeStep && activeStep.index === step.index) {
          prev.isActive = true;
        }
        if (step.isFailure || targetId === AIC_FAILURE_NODE_ID) {
          prev.isFailure = true;
        }
        traversedEdges.set(edgeId, prev);
      }
    }
  }

  // Precompute nested-tree node sets for InnerTreeEvaluatorNode summaries
  const nestedNodeSets = new Map<string, Set<string>>();
  const nestedExceptionNodeSets = new Map<string, Set<string>>();
  for (const [treeKey, nestedBundle] of Object.entries(nestedTrees)) {
    nestedNodeSets.set(treeKey, collectNestedNodeIds(nestedBundle));
    nestedExceptionNodeSets.set(treeKey, collectNestedNodeAndCollectorIds(nestedBundle));
  }

  const nodes: JourneyFlowNode[] = [];

  for (const [nodeId, rawStatic] of Object.entries(rawStaticNodes)) {
    const staticMeta = asRecord(rawStatic);
    const descriptor = getStaticNodeDescriptor(nodeId);
    const matchedSteps = stepsByNodeId.get(nodeId) ?? [];
    const stepNumbers = matchedSteps.map((s) => s.index);
    const loopCount = matchedSteps.length;
    const durationMs =
      matchedSteps.length > 0
        ? matchedSteps.reduce((sum, s) => sum + Math.max(0, s.durationFromPrevMs), 0)
        : null;
    const lastStep = matchedSteps[matchedSteps.length - 1];
    const isCurrentStep =
      Boolean(activeStep && activeStep.nodeId === nodeId) &&
      (nodeId === 'startNode' || isRootTree);
    const hasFailure =
      descriptor.staticKind === 'failure'
        ? matchedSteps.length > 0 || (!isRootTree && terminalReachedByEdge.has(nodeId))
        : matchedSteps.some((s) => s.isFailure);

    let visualState: NodeVisualState = 'untraversed';
    if (isCurrentStep) {
      visualState = 'active';
    } else if (descriptor.staticKind === 'start') {
      const startReached =
        matchedSteps.length > 0 ||
        (visibleSteps.length > 0 && (isRootTree || hasTraversedRegularNode));
      visualState = startReached ? 'completed' : 'untraversed';
    } else if (matchedSteps.length > 0) {
      if (hasFailure) {
        visualState = 'failed';
      } else if (loopCount > 1) {
        visualState = 'retried';
      } else {
        visualState = 'completed';
      }
    } else if (!isRootTree && hasTraversedRegularNode && terminalReachedByEdge.has(nodeId)) {
      visualState = descriptor.staticKind === 'failure' ? 'failed' : 'completed';
    }

    nodes.push({
      id: nodeId,
      type: 'journeyNode',
      position: {
        x: toFiniteNumber(staticMeta.x),
        y: toFiniteNumber(staticMeta.y),
      },
      data: {
        nodeId,
        displayName: descriptor.displayName,
        nodeType: descriptor.nodeType,
        isStatic: true,
        staticKind: descriptor.staticKind,
        visualState,
        stepNumbers,
        loopCount,
        durationMs:
          visualState !== 'untraversed' && durationMs === null && descriptor.staticKind === 'start'
            ? 0
            : durationMs,
        lastOutcome: lastStep?.nodeOutcome ?? null,
        hasFailure,
        logExceptionCount: 0,
        nestedExceptionCount: 0,
        exceptionSummary: null,
        isCurrentStep,
        outcomes: [],
        pageChildren: [],
        innerTreeName: null,
        hasNestedTree: false,
        nestedStepNumbers: [],
      },
    });
  }

  for (const [nodeId, rawMeta] of Object.entries(rawNodes)) {
    const treeMeta = asRecord(rawMeta);
    const nodeConfig = asRecord(nodesJson[nodeId]);
    const nodeType = extractNodeType(treeMeta, nodeConfig);
    const displayName = extractDisplayName(nodeId, nodeType, treeMeta, nodeConfig);
    const connections = extractConnections(treeMeta);
    const outcomes = Object.keys(connections);
    const outcomeStates: Record<string, OutcomeVisualState> = {};
    for (const [outcomeKey, targetId] of Object.entries(connections)) {
      const edgeStats = traversedEdges.get(`edge:${nodeId}:${outcomeKey}->${targetId}`);
      if (edgeStats && edgeStats.stepNumbers.length > 0) {
        outcomeStates[outcomeKey] = edgeStats.isFailure
          ? 'failed'
          : edgeStats.isActive
            ? 'active'
            : 'traversed';
      }
    }
    const pageChildren =
      nodeType === 'PageNode' ? extractPageChildren(nodeConfig, nodesJson) : [];

    const innerTreeName =
      nodeType === 'InnerTreeEvaluatorNode'
        ? (typeof nodeConfig.tree === 'string' && nodeConfig.tree.trim()) ||
          (typeof treeMeta.tree === 'string' && treeMeta.tree.trim()) ||
          null
        : null;
    const hasNestedTree = Boolean(innerTreeName && nestedTrees[innerTreeName]);
    const nestedNodeSet = innerTreeName ? nestedNodeSets.get(innerTreeName) : undefined;
    const nestedStepNumbers = nestedNodeSet
      ? visibleSteps.filter((s) => nestedNodeSet.has(s.nodeId)).map((s) => s.index)
      : [];

    const matchedSteps = stepsByNodeId.get(nodeId) ?? [];
    const stepNumbers = matchedSteps.map((s) => s.index);
    const loopCount = matchedSteps.length;
    const durationMs =
      matchedSteps.length > 0
        ? matchedSteps.reduce((sum, s) => sum + Math.max(0, s.durationFromPrevMs), 0)
        : null;
    const lastStep = matchedSteps[matchedSteps.length - 1];
    const isCrashedTarget = Boolean(
      isCrashVisible &&
        inferredCrash &&
        journey.treeName === inferredCrash.treeName &&
        nodeId === inferredCrash.nodeId,
    );
    const isEnclosingCrashInnerTree = Boolean(
      isCrashVisible &&
        inferredCrash &&
        inferredCrash.enclosingInnerNodeIds.includes(nodeId),
    );
    const isRoutedFailureTarget = Boolean(
      isRoutedFailureVisible &&
        resolvedFailure &&
        journey.treeName === resolvedFailure.treeName &&
        nodeId === resolvedFailure.nodeId,
    );
    const isEnclosingRoutedFailureInnerTree = Boolean(
      isRoutedFailureVisible &&
        resolvedFailure &&
        resolvedFailure.enclosingInnerNodeIds.includes(nodeId),
    );
    const isPageChildCurrentStep = Boolean(
      activeStep && pageChildren.some((child) => child.id === activeStep.nodeId),
    );
    const isNestedCurrentStep = Boolean(
      activeStep && nestedNodeSet && nestedNodeSet.has(activeStep.nodeId),
    );
    const isCurrentStep =
      Boolean(activeStep && activeStep.nodeId === nodeId) ||
      isPageChildCurrentStep ||
      isNestedCurrentStep ||
      Boolean(
        isCrashedTarget &&
          inferredCrash &&
          activeStepIndex !== null &&
          activeStepIndex !== undefined &&
          activeStepIndex === inferredCrash.failureStepIndex,
      );
    const pageChildIdSet = new Set(pageChildren.map((c) => c.id));
    const matchedPageChildSteps =
      pageChildIdSet.size > 0
        ? visibleSteps.filter((s) => pageChildIdSet.has(s.nodeId))
        : [];
    const nestedExceptionSet = innerTreeName
      ? nestedExceptionNodeSets.get(innerTreeName)
      : undefined;
    const directExceptionLogs = [...matchedSteps, ...matchedPageChildSteps].flatMap(
      getStepExceptionLogs,
    );
    const nestedExceptionLogs = nestedExceptionSet
      ? visibleSteps
          .filter((s) => nestedExceptionSet.has(s.nodeId))
          .flatMap(getStepExceptionLogs)
      : [];
    const logExceptionCount = directExceptionLogs.length;
    const nestedExceptionCount = nestedExceptionLogs.length;
    const hasLogException = logExceptionCount > 0 || nestedExceptionCount > 0;
    const exceptionSummary = directExceptionLogs[0]
      ? summarizeExceptionLog(directExceptionLogs[0])
      : nestedExceptionLogs[0]
        ? summarizeExceptionLog(nestedExceptionLogs[0])
        : null;

    const hasFailure =
      matchedSteps.some((s) => s.isFailure) ||
      isCrashedTarget ||
      isEnclosingCrashInnerTree ||
      isRoutedFailureTarget ||
      isEnclosingRoutedFailureInnerTree;

    let visualState: NodeVisualState = 'untraversed';
    if (isCrashedTarget) {
      visualState =
        activeStepIndex !== null &&
        activeStepIndex !== undefined &&
        inferredCrash &&
        activeStepIndex === inferredCrash.failureStepIndex
          ? 'active'
          : 'failed';
    } else if (isCurrentStep) {
      visualState = 'active';
    } else if (isEnclosingCrashInnerTree || isEnclosingRoutedFailureInnerTree) {
      visualState = 'failed';
    } else if (matchedSteps.length > 0) {
      if (hasFailure) {
        visualState = 'failed';
      } else if (hasLogException) {
        visualState = 'exception';
      } else if (loopCount > 1) {
        visualState = 'retried';
      } else {
        visualState = 'completed';
      }
    } else if (hasLogException) {
      visualState = 'exception';
    }

    nodes.push({
      id: nodeId,
      type: 'journeyNode',
      position: {
        x: toFiniteNumber(treeMeta.x),
        y: toFiniteNumber(treeMeta.y),
      },
      data: {
        nodeId,
        displayName,
        nodeType,
        isStatic: false,
        visualState,
        stepNumbers,
        loopCount,
        durationMs,
        lastOutcome: lastStep?.nodeOutcome ?? null,
        hasFailure,
        isInferredCrash: isCrashedTarget,
        logExceptionCount,
        nestedExceptionCount,
        exceptionSummary,
        isCurrentStep,
        outcomes,
        outcomeStates,
        pageChildren,
        innerTreeName,
        hasNestedTree,
        nestedStepNumbers,
      },
    });
  }

  // Collect edges and count parallel edges between the same (source, target) pair
  interface PendingEdge {
    id: string;
    source: string;
    target: string;
    outcome: string | null;
    label?: string;
    traversed: boolean;
    isActive: boolean;
    isFailure: boolean;
    stepNumbers: number[];
  }

  const pendingEdges: PendingEdge[] = [];

  const entryNodeId =
    typeof treeJson.entryNodeId === 'string' && treeJson.entryNodeId.trim()
      ? treeJson.entryNodeId.trim()
      : null;

  if (staticNodeIds.has('startNode') && entryNodeId && allNodeIds.has(entryNodeId)) {
    const startTraversed = visibleSteps.length > 0 && (isRootTree || hasTraversedRegularNode);
    pendingEdges.push({
      id: `edge:startNode->${entryNodeId}`,
      source: 'startNode',
      target: entryNodeId,
      outcome: null,
      traversed: startTraversed,
      isActive: false,
      isFailure: false,
      stepNumbers: [],
    });
  }

  for (const [sourceId, rawMeta] of Object.entries(rawNodes)) {
    const connections = extractConnections(asRecord(rawMeta));
    for (const [outcomeKey, targetId] of Object.entries(connections)) {
      if (!allNodeIds.has(targetId)) {
        continue;
      }
      const edgeId = `edge:${sourceId}:${outcomeKey}->${targetId}`;
      const stats = traversedEdges.get(edgeId);
      pendingEdges.push({
        id: edgeId,
        source: sourceId,
        target: targetId,
        outcome: outcomeKey,
        label: outcomeKey,
        traversed: Boolean(stats && stats.stepNumbers.length > 0),
        isActive: Boolean(stats?.isActive),
        isFailure: Boolean(stats?.isFailure),
        stepNumbers: stats?.stepNumbers ?? [],
      });
    }
  }

  const pairCounts = new Map<string, number>();
  for (const edge of pendingEdges) {
    const key = `${edge.source}::${edge.target}`;
    pairCounts.set(key, (pairCounts.get(key) ?? 0) + 1);
  }

  const pairSeen = new Map<string, number>();
  const edges: JourneyFlowEdge[] = pendingEdges.map((edge) => {
    const pairKey = `${edge.source}::${edge.target}`;
    const parallelIndex = pairSeen.get(pairKey) ?? 0;
    pairSeen.set(pairKey, parallelIndex + 1);
    const parallelTotal = pairCounts.get(pairKey) ?? 1;
    const isSelfLoop = edge.source === edge.target;

    const stroke = edge.isFailure
      ? '#e11d48'
      : edge.isActive
        ? '#2563eb'
        : edge.traversed
          ? '#10b981'
          : '#64748b';

    const strokeWidth = edge.traversed ? (edge.isActive ? 2.75 : 2.25) : 1.5;

    return {
      id: edge.id,
      type: 'journeyEdge',
      source: edge.source,
      ...(edge.outcome !== null ? { sourceHandle: getOutcomeHandleId(edge.outcome) } : {}),
      target: edge.target,
      ...(edge.label !== undefined ? { label: edge.label } : {}),
      animated: edge.isActive || (edge.traversed && activeStep === null && isSelfLoop),
      markerEnd: {
        type: 'arrowclosed' as const,
        color: stroke,
        width: 18,
        height: 18,
      },
      style: {
        stroke,
        strokeWidth,
        opacity: trace && !edge.traversed ? 0.45 : 1,
        ...(isSelfLoop && !edge.traversed ? { strokeDasharray: '4 4' } : {}),
      },
      labelStyle: {
        fill: edge.isFailure
          ? '#fecdd3'
          : edge.traversed
            ? '#f8fafc'
            : '#94a3b8',
        fontSize: 11,
        fontWeight: edge.traversed ? 600 : 500,
      },
      labelShowBg: true,
      labelBgPadding: [6, 3] as [number, number],
      labelBgBorderRadius: 6,
      labelBgStyle: {
        fill: edge.isFailure
          ? '#881337'
          : edge.isActive
            ? '#1e40af'
            : edge.traversed
              ? '#065f46'
              : '#1e293b',
        fillOpacity: trace && !edge.traversed ? 0.65 : 0.92,
      },
      data: {
        outcome: edge.outcome,
        traversed: edge.traversed,
        isActive: edge.isActive,
        isFailure: edge.isFailure,
        isSelfLoop,
        stepNumbers: edge.stepNumbers,
        parallelIndex,
        parallelTotal,
      },
    };
  });

  return { nodes, edges };
}

export interface ResolvedInspectorNodeContext {
  bundle: JourneyBundle;
  treeName: string;
  nodeId: string;
  displayName: string;
  nodeType: string;
  isStatic: boolean;
  treeMeta: Record<string, unknown>;
  nodeConfig: Record<string, unknown>;
  outcomes: Array<[string, string]>;
  pageChildren: Array<{
    id: string;
    nodeType: string;
    displayName: string;
    config: Record<string, unknown>;
  }>;
  innerTreeName: string | null;
  hasNestedTree: boolean;
  scriptId: string | null;
  decodedScript: DecodedScript | null;
}

function hasRegularNodeInBundle(bundle: JourneyBundle, nodeId: string): boolean {
  const treeNodes = asRecord(bundle.treeJson.nodes);
  const nodesJson = asRecord(bundle.nodesJson);
  return Boolean(treeNodes[nodeId] || nodesJson[nodeId]);
}

function hasStaticNodeInBundle(bundle: JourneyBundle, nodeId: string): boolean {
  const staticNodes = asRecord(bundle.treeJson.staticNodes);
  return Boolean(staticNodes[nodeId]);
}

function findOwnerBundleRecursive(
  bundle: JourneyBundle,
  predicate: (candidate: JourneyBundle) => boolean,
  visited = new Set<string>(),
): JourneyBundle | null {
  if (visited.has(bundle.treeName)) {
    return null;
  }
  visited.add(bundle.treeName);

  if (predicate(bundle)) {
    return bundle;
  }

  for (const nested of Object.values(bundle.nestedTrees ?? {})) {
    const found = findOwnerBundleRecursive(nested, predicate, visited);
    if (found) {
      return found;
    }
  }
  return null;
}

/**
 * Resolves the owning `JourneyBundle`, node metadata, outcomes, `PageNode` children,
 * `InnerTreeEvaluatorNode` target, and decoded script for `nodeId` by searching
 * `activeBundle` first and then recursively searching `rootBundle.nestedTrees`.
 */
export function resolveNodeContextInBundle(
  rootBundle: JourneyBundle | null,
  activeBundle: JourneyBundle | null,
  nodeId: string,
  matchingSteps: JourneyTraceStep[] = [],
): ResolvedInspectorNodeContext | null {
  const fallbackBundle = activeBundle ?? rootBundle;
  if (!fallbackBundle || !nodeId) {
    return null;
  }

  let owner: JourneyBundle | null = null;

  if (activeBundle && hasRegularNodeInBundle(activeBundle, nodeId)) {
    owner = activeBundle;
  } else if (rootBundle) {
    owner = findOwnerBundleRecursive(rootBundle, (b) => hasRegularNodeInBundle(b, nodeId));
  }

  if (!owner) {
    if (activeBundle && hasStaticNodeInBundle(activeBundle, nodeId)) {
      owner = activeBundle;
    } else if (rootBundle) {
      owner = findOwnerBundleRecursive(rootBundle, (b) => hasStaticNodeInBundle(b, nodeId));
    }
  }

  const resolvedBundle = owner ?? fallbackBundle;
  const treeNodes = asRecord(resolvedBundle.treeJson.nodes);
  const staticNodes = asRecord(resolvedBundle.treeJson.staticNodes);
  const nodesJson = asRecord(resolvedBundle.nodesJson);
  const scriptsJson = asRecord(resolvedBundle.scriptsJson);

  const treeMeta = asRecord(treeNodes[nodeId]);
  const isStatic = Boolean(staticNodes[nodeId]) && !treeNodes[nodeId];
  const nodeConfig = asRecord(nodesJson[nodeId]);
  const firstStep = matchingSteps[0];

  let nodeType: string;
  let displayName: string;

  if (isStatic) {
    const staticDesc = getStaticNodeDescriptor(nodeId);
    nodeType = staticDesc.nodeType;
    displayName = staticDesc.displayName;
  } else {
    const hasConfiguredType =
      (typeof treeMeta.nodeType === 'string' && treeMeta.nodeType.trim().length > 0) ||
      (typeof nodeConfig.nodeType === 'string' && nodeConfig.nodeType.trim().length > 0) ||
      (typeof asRecord(nodeConfig._type)._id === 'string' &&
        String(asRecord(nodeConfig._type)._id).trim().length > 0);

    nodeType = hasConfiguredType
      ? extractNodeType(treeMeta, nodeConfig)
      : firstStep?.nodeType?.trim() || 'UnknownNode';

    const hasConfiguredName =
      (typeof treeMeta.displayName === 'string' && treeMeta.displayName.trim().length > 0) ||
      (typeof nodeConfig.displayName === 'string' && nodeConfig.displayName.trim().length > 0) ||
      (typeof asRecord(nodeConfig._type).name === 'string' &&
        String(asRecord(nodeConfig._type).name).trim().length > 0);

    displayName = hasConfiguredName
      ? extractDisplayName(nodeId, nodeType, treeMeta, nodeConfig)
      : firstStep?.displayName?.trim() || nodeType;
  }

  const connections = extractConnections(treeMeta);
  const outcomes = Object.entries(connections);

  const pageChildren = Array.isArray(nodeConfig.nodes)
    ? nodeConfig.nodes
        .map((raw) => {
          const c = asRecord(raw);
          const cid =
            (typeof c._id === 'string' && c._id.trim()) ||
            (typeof c.id === 'string' && c.id.trim()) ||
            '';
          if (!cid) return null;
          const cConfig = asRecord(nodesJson[cid]);
          return {
            id: cid,
            nodeType:
              (typeof c.nodeType === 'string' && c.nodeType.trim()) ||
              (typeof cConfig.nodeType === 'string' && cConfig.nodeType.trim()) ||
              (typeof asRecord(cConfig._type)._id === 'string'
                ? String(asRecord(cConfig._type)._id).trim()
                : '') ||
              'Node',
            displayName:
              (typeof c.displayName === 'string' && c.displayName.trim()) ||
              (typeof cConfig.displayName === 'string' && cConfig.displayName.trim()) ||
              cid,
            config: cConfig,
          };
        })
        .filter((item): item is NonNullable<typeof item> => item !== null)
    : [];

  const innerTreeName =
    nodeType === 'InnerTreeEvaluatorNode'
      ? (typeof nodeConfig.tree === 'string' && nodeConfig.tree.trim()) ||
        (typeof treeMeta.tree === 'string' && treeMeta.tree.trim()) ||
        null
      : null;

  const hasNestedTree = Boolean(
    innerTreeName &&
      (resolvedBundle.nestedTrees?.[innerTreeName] || rootBundle?.nestedTrees?.[innerTreeName]),
  );

  const scriptId =
    typeof nodeConfig.script === 'string' &&
    nodeConfig.script.trim() &&
    nodeConfig.script.trim() !== '[none]'
      ? nodeConfig.script.trim()
      : null;

  const decodedScript =
    scriptId && scriptsJson[scriptId] && typeof scriptsJson[scriptId] === 'object'
      ? (scriptsJson[scriptId] as DecodedScript)
      : null;

  return {
    bundle: resolvedBundle,
    treeName: resolvedBundle.treeName,
    nodeId,
    displayName,
    nodeType,
    isStatic,
    treeMeta,
    nodeConfig,
    outcomes,
    pageChildren,
    innerTreeName,
    hasNestedTree,
    scriptId,
    decodedScript,
  };
}

/** Finds the breadcrumb sub-tree path from `rootBundle` to `targetTreeName`, or `null` if absent. */
export function findSubTreePath(
  rootBundle: JourneyBundle | null,
  targetTreeName: string,
  visited = new Set<string>(),
): string[] | null {
  if (!rootBundle || visited.has(rootBundle.treeName)) {
    return null;
  }
  visited.add(rootBundle.treeName);

  if (rootBundle.treeName === targetTreeName) {
    return [];
  }

  for (const [childName, childBundle] of Object.entries(rootBundle.nestedTrees ?? {})) {
    if (childName === targetTreeName || childBundle.treeName === targetTreeName) {
      return [childName];
    }
    const subPath = findSubTreePath(childBundle, targetTreeName, visited);
    if (subPath !== null) {
      return [childName, ...subPath];
    }
  }
  return null;
}
