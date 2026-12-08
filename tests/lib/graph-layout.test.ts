import { describe, expect, it } from 'vitest';
import { getDemoJourney } from '@/lib/fixtures/fixture-provider';
import { AIC_FAILURE_NODE_ID, AIC_SUCCESS_NODE_ID } from '@/lib/logs/correlator';
import { buildReactFlowGraph, type JourneyFlowNode } from '@/lib/graph/builder';
import {
  computeEdgeAvoidanceOffset,
  computeReadableNodePositions,
  estimateNodeDimensions,
  formatOutcomeLabel,
} from '@/lib/graph/layout';

function applyPositions(nodes: JourneyFlowNode[]): JourneyFlowNode[] {
  const positions = computeReadableNodePositions(nodes);
  return nodes.map((n) => ({
    ...n,
    position: positions.get(n.id) ?? n.position,
  }));
}

function assertNoOverlaps(nodes: JourneyFlowNode[]) {
  for (let i = 0; i < nodes.length; i++) {
    const a = nodes[i];
    const aDim = estimateNodeDimensions(a);
    for (let j = i + 1; j < nodes.length; j++) {
      const b = nodes[j];
      const bDim = estimateNodeDimensions(b);

      const overlapX =
        Math.min(a.position.x + aDim.width, b.position.x + bDim.width) -
        Math.max(a.position.x, b.position.x);
      const overlapY =
        Math.min(a.position.y + aDim.height, b.position.y + bDim.height) -
        Math.max(a.position.y, b.position.y);

      expect(overlapX <= 0 || overlapY <= 0).toBe(true);
    }
  }
}

describe('graph layout and obstacle-aware edge routing', () => {
  it('spaces ComplexLoginJourney nodes without overlaps while preserving left-to-right order', () => {
    const journey = getDemoJourney('ComplexLoginJourney', 'iam_engineer');
    expect(journey).not.toBeNull();

    const { nodes } = buildReactFlowGraph(journey!, null);
    const spaced = applyPositions(nodes);
    const byId = new Map(spaced.map((n) => [n.id, n]));

    assertNoOverlaps(spaced);

    const xStart = byId.get('startNode')!.position.x;
    const xLogin = byId.get('node-page-login')!.position.x;
    const xDs = byId.get('node-datastore-auth')!.position.x;
    const xRisk = byId.get('node-script-device-risk')!.position.x;
    const xInner = byId.get('node-inner-mfa-chooser')!.position.x;
    const xSuccess = byId.get(AIC_SUCCESS_NODE_ID)!.position.x;
    const xFailure = byId.get(AIC_FAILURE_NODE_ID)!.position.x;

    expect(xStart).toBeLessThan(xLogin);
    expect(xLogin).toBeLessThan(xDs);
    expect(xDs).toBeLessThan(xRisk);
    expect(xRisk).toBeLessThan(xInner);
    expect(xInner).toBeLessThan(xSuccess);
    expect(xInner).toBeLessThan(xFailure);

    const loginWidth = estimateNodeDimensions(byId.get('node-page-login')!).width;
    const dsWidth = estimateNodeDimensions(byId.get('node-datastore-auth')!).width;
    expect(xDs - (xLogin + loginWidth)).toBeGreaterThanOrEqual(100);
    expect(xRisk - (xDs + dsWidth)).toBeGreaterThanOrEqual(100);
  });

  it('spaces MFA_Chooser_SubTree nodes with zero bounding-box overlaps', () => {
    const root = getDemoJourney('ComplexLoginJourney', 'iam_engineer');
    const subTree = root!.nestedTrees.MFA_Chooser_SubTree;
    expect(subTree).toBeDefined();

    const { nodes } = buildReactFlowGraph(subTree, null);
    const spaced = applyPositions(nodes);

    assertNoOverlaps(spaced);
  });

  it('separates synthetic stacked cards cleanly when two nodes share coordinates', () => {
    const root = getDemoJourney('ComplexLoginJourney', 'iam_engineer')!;
    const { nodes } = buildReactFlowGraph(root, null);
    const template = nodes.find((n) => n.id === 'node-datastore-auth')!;

    const stacked: JourneyFlowNode[] = [
      { ...template, id: 'stacked-a', position: { x: 100, y: 100 } },
      { ...template, id: 'stacked-b', position: { x: 100, y: 100 } },
    ];

    const spaced = applyPositions(stacked);
    assertNoOverlaps(spaced);
  });

  it('computes obstacle avoidance offsets for spanning edges while returning 0 for clear direct edges', () => {
    const journey = getDemoJourney('ComplexLoginJourney', 'iam_engineer')!;
    const { nodes } = buildReactFlowGraph(journey, null);
    const spaced = applyPositions(nodes);
    const byId = new Map(spaced.map((n) => [n.id, n]));

    // Adjacent direct edge with no intervening card -> 0
    expect(computeEdgeAvoidanceOffset('node-page-login', 'node-datastore-auth', spaced)).toBe(0);

    // Spanning edge: CheckDeviceRiskAndRoute -> Failure crosses MFA Chooser SubTree
    const riskToFailOffset = computeEdgeAvoidanceOffset(
      'node-script-device-risk',
      AIC_FAILURE_NODE_ID,
      spaced,
    );
    expect(riskToFailOffset).not.toBe(0);

    const riskNode = byId.get('node-script-device-risk')!;
    const failNode = byId.get(AIC_FAILURE_NODE_ID)!;
    const innerNode = byId.get('node-inner-mfa-chooser')!;
    const riskDim = estimateNodeDimensions(riskNode);
    const failDim = estimateNodeDimensions(failNode);
    const innerDim = estimateNodeDimensions(innerNode);

    const straightMidY =
      (riskNode.position.y + riskDim.height / 2 + (failNode.position.y + failDim.height / 2)) / 2;
    const routedMidY = straightMidY + riskToFailOffset;
    const innerTop = innerNode.position.y;
    const innerBottom = innerNode.position.y + innerDim.height;

    expect(routedMidY < innerTop || routedMidY > innerBottom).toBe(true);

    // Spanning edge: Data Store Decision -> Failure crosses intermediate cards
    const dsToFailOffset = computeEdgeAvoidanceOffset(
      'node-datastore-auth',
      AIC_FAILURE_NODE_ID,
      spaced,
    );
    expect(dsToFailOffset).not.toBe(0);
  });

  it('strips leading PageNode child UUID prefixes from outcome labels while preserving normal outcomes', () => {
    expect(formatOutcomeLabel('9ba5ab98-b1dc-4152-b3a9-cbf90ebe0140-outcome')).toBe('outcome');
    expect(formatOutcomeLabel('9ba5ab98-b1dc-4152-b3a9-cbf90ebe0140:TRUE')).toBe('TRUE');
    expect(formatOutcomeLabel('9ba5ab98-b1dc-4152-b3a9-cbf90ebe0140-')).toBe(
      '9ba5ab98-b1dc-4152-b3a9-cbf90ebe0140-',
    );
    expect(formatOutcomeLabel('TRUE')).toBe('TRUE');
    expect(formatOutcomeLabel('low_risk')).toBe('low_risk');
  });
});
