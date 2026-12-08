import type { Edge, Node } from '@xyflow/react';
import type { JourneyBundle } from '@/lib/aic/journeys';
import { AIC_FAILURE_NODE_ID, AIC_SUCCESS_NODE_ID } from '@/lib/aic/constants';
import type { JourneyTrace, JourneyTraceStep } from '@/lib/logs/provider';

export type NodeVisualState =
  | 'completed'
  | 'retried'
  | 'failed'
  | 'untraversed'
  | 'active';

export interface PageChildSummary {
  id: string;
  displayName: string;
  nodeType: string;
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
  isCurrentStep: boolean;
  outcomes: string[];
  pageChildren: PageChildSummary[];
  innerTreeName: string | null;
  hasNestedTree: boolean;
  nestedStepNumbers: number[];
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

/**
 * Transforms a PingOne AIC `JourneyBundle` and optional `JourneyTrace` (plus optional 0-based
 * `activeStepIndex` cursor) into React Flow `nodes` and `edges` preserving exact AIC coordinates.
 */
export function buildReactFlowGraph(
  journey: JourneyBundle,
  trace: JourneyTrace | null,
  activeStepIndex?: number | null,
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
  for (const [treeKey, nestedBundle] of Object.entries(nestedTrees)) {
    nestedNodeSets.set(treeKey, collectNestedNodeIds(nestedBundle));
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
    const isCurrentStep = Boolean(activeStep && activeStep.nodeId === nodeId);
    const hasFailure = matchedSteps.some((s) => s.isFailure);

    let visualState: NodeVisualState = 'untraversed';
    if (isCurrentStep) {
      visualState = 'active';
    } else if (matchedSteps.length > 0) {
      if (hasFailure) {
        visualState = 'failed';
      } else if (loopCount > 1) {
        visualState = 'retried';
      } else {
        visualState = 'completed';
      }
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
        isCurrentStep,
        outcomes,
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
