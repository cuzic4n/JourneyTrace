import { describe, expect, it } from 'vitest';
import { getDemoJourney, FixtureLogProvider } from '@/lib/fixtures/fixture-provider';
import { AIC_FAILURE_NODE_ID, AIC_SUCCESS_NODE_ID } from '@/lib/logs/correlator';
import {
  buildReactFlowGraph,
  findSubTreePath,
  getOutcomeHandleId,
  resolveNodeContextInBundle,
  type JourneyNodeData,
} from '@/lib/graph/builder';

describe('buildReactFlowGraph', () => {
  it('preserves exact (x, y) coordinates from treeJson.nodes and staticNodes and marks untraversed when trace is null', () => {
    const journey = getDemoJourney('ComplexLoginJourney', 'iam_engineer');
    expect(journey).not.toBeNull();

    const { nodes, edges } = buildReactFlowGraph(journey!, null);
    const byId = new Map(nodes.map((node) => [node.id, node]));

    // Static nodes exact coordinates
    expect(byId.get('startNode')?.position).toEqual({ x: 40, y: 200 });
    expect(byId.get(AIC_SUCCESS_NODE_ID)?.position).toEqual({ x: 1420, y: 100 });
    expect(byId.get(AIC_FAILURE_NODE_ID)?.position).toEqual({ x: 1420, y: 340 });

    // Regular nodes exact coordinates
    expect(byId.get('node-page-login')?.position).toEqual({ x: 260, y: 180 });
    expect(byId.get('node-datastore-auth')?.position).toEqual({ x: 540, y: 180 });
    expect(byId.get('node-script-device-risk')?.position).toEqual({ x: 820, y: 180 });
    expect(byId.get('node-inner-mfa-chooser')?.position).toEqual({ x: 1120, y: 220 });

    // All nodes untraversed when trace is null
    for (const node of nodes) {
      const data = node.data as JourneyNodeData;
      expect(data.visualState).toBe('untraversed');
      expect(data.stepNumbers).toEqual([]);
      expect(data.loopCount).toBe(0);
      expect(data.durationMs).toBeNull();
    }

    // PageNode child badges & InnerTreeEvaluatorNode metadata
    const pageData = byId.get('node-page-login')?.data as JourneyNodeData;
    expect(pageData.pageChildren.map((c) => c.nodeType)).toEqual([
      'ValidatedUsernameNode',
      'ValidatedPasswordNode',
    ]);

    const innerData = byId.get('node-inner-mfa-chooser')?.data as JourneyNodeData;
    expect(innerData.innerTreeName).toBe('MFA_Chooser_SubTree');
    expect(innerData.hasNestedTree).toBe(true);

    // Start edge + connection outcome labels preserved verbatim
    const startEdge = edges.find((e) => e.source === 'startNode');
    expect(startEdge?.target).toBe('node-page-login');

    const scriptEdges = edges.filter((e) => e.source === 'node-script-device-risk');
    expect(scriptEdges).toHaveLength(3);
    expect(scriptEdges.map((e) => ({ label: e.label, target: e.target }))).toEqual(
      expect.arrayContaining([
        { label: 'low_risk', target: AIC_SUCCESS_NODE_ID },
        { label: 'step_up_mfa', target: 'node-inner-mfa-chooser' },
        { label: 'error', target: AIC_FAILURE_NODE_ID },
      ]),
    );
    const scriptNodeOutcomes = (byId.get('node-script-device-risk')?.data as JourneyNodeData)
      .outcomes;
    for (const edge of scriptEdges) {
      expect(edge.sourceHandle).toBe(getOutcomeHandleId(String(edge.label)));
      expect(scriptNodeOutcomes).toContain(String(edge.label));
    }
  });

  it('labels all connection edges verbatim including parallel outcomes to same target and self-loops', () => {
    const root = getDemoJourney('ComplexLoginJourney', 'iam_engineer');
    const subTree = root!.nestedTrees.MFA_Chooser_SubTree;
    expect(subTree).toBeDefined();

    const { nodes, edges } = buildReactFlowGraph(subTree, null);
    const byId = new Map(nodes.map((node) => [node.id, node]));

    expect(byId.get('startNode')?.position).toEqual({ x: 40, y: 240 });
    expect(byId.get('node-mfa-push-wait')?.position).toEqual({ x: 860, y: 230 });

    // WebAuthnAuthenticationNode has both `failure` and `error` targeting Failure node
    const webauthnEdges = edges.filter((e) => e.source === 'node-mfa-webauthn');
    expect(webauthnEdges).toHaveLength(4);
    expect(new Set(webauthnEdges.map((e) => e.id)).size).toBe(4);
    expect(webauthnEdges.map((e) => e.label)).toEqual(
      expect.arrayContaining(['success', 'failure', 'unsupported', 'error']),
    );

    // PollingWaitNode self-loop WAITING edge
    const waitSelfLoop = edges.find(
      (e) => e.source === 'node-mfa-push-wait' && e.target === 'node-mfa-push-wait',
    );
    expect(waitSelfLoop).toBeDefined();
    expect(waitSelfLoop?.label).toBe('WAITING');
  });

  it('marks full trace stepNumbers, loopCount, durationMs, and visualState across failed and retried runs', async () => {
    const provider = new FixtureLogProvider();
    const journey = getDemoJourney('ComplexLoginJourney', 'iam_engineer')!;

    // Run 1: script failure
    const failTrace = await provider.getRunTrace({
      trackingId: 'trk-demo-script-fail-001',
      role: 'iam_engineer',
    });
    const failGraph = buildReactFlowGraph(journey, failTrace, null);
    const failNodes = new Map(failGraph.nodes.map((n) => [n.id, n.data as JourneyNodeData]));

    expect(failNodes.get('startNode')?.visualState).toBe('completed');
    expect(failNodes.get('node-page-login')).toMatchObject({
      visualState: 'completed',
      stepNumbers: [1],
      loopCount: 1,
    });
    expect(failNodes.get('node-datastore-auth')).toMatchObject({
      visualState: 'completed',
      stepNumbers: [2],
      loopCount: 1,
    });
    expect(failNodes.get('node-script-device-risk')).toMatchObject({
      visualState: 'failed',
      stepNumbers: [3],
      loopCount: 1,
      hasFailure: true,
    });
    expect(failNodes.get(AIC_FAILURE_NODE_ID)).toMatchObject({
      visualState: 'failed',
      stepNumbers: [4],
      loopCount: 1,
    });
    expect(failNodes.get('node-inner-mfa-chooser')).toMatchObject({
      visualState: 'untraversed',
      stepNumbers: [],
      loopCount: 0,
      durationMs: null,
    });

    // Opening untraversed nested tree on Run 1 must NOT falsely light up Failure inside MFA_Chooser_SubTree
    const untraversedSubGraph = buildReactFlowGraph(
      journey.nestedTrees.MFA_Chooser_SubTree,
      failTrace,
      null,
    );
    for (const node of untraversedSubGraph.nodes) {
      expect((node.data as JourneyNodeData).visualState).toBe('untraversed');
    }

    // Run 2 inside MFA_Chooser_SubTree: PollingWaitNode retried twice (steps #7, #8)
    const pushTrace = await provider.getRunTrace({
      trackingId: 'trk-demo-push-abandoned-002',
      role: 'iam_engineer',
    });
    const subGraph = buildReactFlowGraph(
      journey.nestedTrees.MFA_Chooser_SubTree,
      pushTrace,
      null,
    );
    const subNodes = new Map(subGraph.nodes.map((n) => [n.id, n.data as JourneyNodeData]));

    expect(subNodes.get('node-mfa-choice')).toMatchObject({
      visualState: 'completed',
      stepNumbers: [5],
      loopCount: 1,
    });
    expect(subNodes.get('node-mfa-push-sender')).toMatchObject({
      visualState: 'completed',
      stepNumbers: [6],
      loopCount: 1,
    });
    expect(subNodes.get('node-mfa-push-wait')).toMatchObject({
      visualState: 'retried',
      stepNumbers: [7, 8],
      loopCount: 2,
      durationMs: 45000,
    });
    expect(subNodes.get('node-mfa-webauthn')?.visualState).toBe('untraversed');

    const waitLoopEdge = subGraph.edges.find(
      (e) => e.source === 'node-mfa-push-wait' && e.label === 'WAITING',
    );
    expect(waitLoopEdge?.data?.traversed).toBe(true);
    expect(subNodes.get('node-mfa-push-wait')?.outcomeStates).toEqual({
      WAITING: 'traversed',
    });

    // Failed run highlights traversed failed outcome on source node
    const failRiskNode = failNodes.get('node-script-device-risk');
    expect(failRiskNode?.outcomeStates).toEqual({ error: 'failed' });
  });

  it('respects activeStepIndex when scrubbing forward and backward', async () => {
    const provider = new FixtureLogProvider();
    const journey = getDemoJourney('ComplexLoginJourney', 'iam_engineer')!;
    const pushTrace = await provider.getRunTrace({
      trackingId: 'trk-demo-push-abandoned-002',
      role: 'iam_engineer',
    });

    // Scrub to 0-based index 1 (step #2: Data Store Decision)
    const step2Graph = buildReactFlowGraph(journey, pushTrace, 1);
    const step2Nodes = new Map(step2Graph.nodes.map((n) => [n.id, n.data as JourneyNodeData]));

    expect(step2Nodes.get('node-page-login')?.visualState).toBe('completed');
    expect(step2Nodes.get('node-datastore-auth')).toMatchObject({
      visualState: 'active',
      stepNumbers: [2],
      loopCount: 1,
      isCurrentStep: true,
    });
    expect(step2Nodes.get('node-script-device-risk')).toMatchObject({
      visualState: 'untraversed',
      stepNumbers: [],
      loopCount: 0,
    });

    // Scrub inside sub-tree to 0-based index 6 (step #7: first PollingWaitNode visit)
    const waitFirstGraph = buildReactFlowGraph(
      journey.nestedTrees.MFA_Chooser_SubTree,
      pushTrace,
      6,
    );
    const waitFirstNodes = new Map(
      waitFirstGraph.nodes.map((n) => [n.id, n.data as JourneyNodeData]),
    );
    expect(waitFirstNodes.get('node-mfa-push-wait')).toMatchObject({
      visualState: 'active',
      stepNumbers: [7],
      loopCount: 1,
      durationMs: 15000,
      isCurrentStep: true,
    });

    // Scrub forward to 0-based index 7 (step #8: second PollingWaitNode visit)
    const waitSecondGraph = buildReactFlowGraph(
      journey.nestedTrees.MFA_Chooser_SubTree,
      pushTrace,
      7,
    );
    const waitSecondNodes = new Map(
      waitSecondGraph.nodes.map((n) => [n.id, n.data as JourneyNodeData]),
    );
    expect(waitSecondNodes.get('node-mfa-push-wait')).toMatchObject({
      visualState: 'active',
      stepNumbers: [7, 8],
      loopCount: 2,
      durationMs: 45000,
      isCurrentStep: true,
    });
  });
});

describe('resolveNodeContextInBundle', () => {
  it('resolves nested-tree nodes like node-mfa-push-wait when viewing the root ComplexLoginJourney bundle', async () => {
    const provider = new FixtureLogProvider();
    const rootBundle = getDemoJourney('ComplexLoginJourney', 'iam_engineer')!;
    const pushTrace = await provider.getRunTrace({
      trackingId: 'trk-demo-push-abandoned-002',
      role: 'iam_engineer',
    });

    const matchingSteps = pushTrace.steps.filter((s) => s.nodeId === 'node-mfa-push-wait');
    const resolved = resolveNodeContextInBundle(
      rootBundle,
      rootBundle,
      'node-mfa-push-wait',
      matchingSteps,
    );

    expect(resolved).not.toBeNull();
    expect(resolved!.treeName).toBe('MFA_Chooser_SubTree');
    expect(resolved!.displayName).toBe('Wait for Push Approval');
    expect(resolved!.nodeType).toBe('PollingWaitNode');
    expect(resolved!.nodeConfig).toMatchObject({
      _id: 'node-mfa-push-wait',
      nodeType: 'PollingWaitNode',
      secondsToWait: 15,
    });
    expect(resolved!.outcomes).toEqual(
      expect.arrayContaining([
        ['WAITING', 'node-mfa-push-wait'],
        ['DONE', AIC_SUCCESS_NODE_ID],
        ['EXPIRED', AIC_FAILURE_NODE_ID],
      ]),
    );
  });

  it('resolves parent-tree scripted nodes with decodedScript even when activeBundle is a nested sub-tree', async () => {
    const provider = new FixtureLogProvider();
    const rootBundle = getDemoJourney('ComplexLoginJourney', 'iam_engineer')!;
    const subBundle = rootBundle.nestedTrees.MFA_Chooser_SubTree;
    const failTrace = await provider.getRunTrace({
      trackingId: 'trk-demo-script-fail-001',
      role: 'iam_engineer',
    });

    const matchingSteps = failTrace.steps.filter((s) => s.nodeId === 'node-script-device-risk');
    const resolved = resolveNodeContextInBundle(
      rootBundle,
      subBundle,
      'node-script-device-risk',
      matchingSteps,
    );

    expect(resolved).not.toBeNull();
    expect(resolved!.treeName).toBe('ComplexLoginJourney');
    expect(resolved!.nodeType).toBe('ScriptedDecisionNode');
    expect(resolved!.decodedScript?.name).toBe('CheckDeviceRiskAndRoute');
    expect(resolved!.decodedScript?.script).toContain('deviceProfile.trustScore');
  });

  it('prefers activeBundle for static nodes and falls back to matching step metadata for unconfigured nodes', () => {
    const rootBundle = getDemoJourney('ComplexLoginJourney', 'iam_engineer')!;
    const subBundle = rootBundle.nestedTrees.MFA_Chooser_SubTree;

    const staticResolved = resolveNodeContextInBundle(
      rootBundle,
      subBundle,
      AIC_SUCCESS_NODE_ID,
      [],
    );
    expect(staticResolved).not.toBeNull();
    expect(staticResolved!.treeName).toBe('MFA_Chooser_SubTree');
    expect(staticResolved!.isStatic).toBe(true);
    expect(staticResolved!.nodeType).toBe('Success');

    const fallbackResolved = resolveNodeContextInBundle(
      rootBundle,
      rootBundle,
      'node-removed-from-tree',
      [
        {
          index: 1,
          timestamp: '2026-12-07T08:00:00.000Z',
          durationFromPrevMs: 25,
          nodeId: 'node-removed-from-tree',
          displayName: 'Legacy Custom Node',
          nodeType: 'LegacyDecisionNode',
          nodeOutcome: 'true',
          transactionId: 'tx-1',
          loopCount: 1,
          isFailure: false,
          debugLogs: [],
        },
      ],
    );

    expect(fallbackResolved).not.toBeNull();
    expect(fallbackResolved!.displayName).toBe('Legacy Custom Node');
    expect(fallbackResolved!.nodeType).toBe('LegacyDecisionNode');

    expect(findSubTreePath(rootBundle, 'ComplexLoginJourney')).toEqual([]);
    expect(findSubTreePath(rootBundle, 'MFA_Chooser_SubTree')).toEqual(['MFA_Chooser_SubTree']);
    expect(findSubTreePath(rootBundle, 'MissingTree')).toBeNull();
  });
});
