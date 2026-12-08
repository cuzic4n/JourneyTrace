import { describe, expect, it } from 'vitest';
import type { JourneyBundle } from '@/lib/aic/journeys';
import type { JourneyTrace } from '@/lib/logs/provider';
import { getDemoJourney, FixtureLogProvider } from '@/lib/fixtures/fixture-provider';
import { AIC_FAILURE_NODE_ID, AIC_SUCCESS_NODE_ID } from '@/lib/logs/correlator';
import {
  buildReactFlowGraph,
  findSubTreePath,
  getOutcomeHandleId,
  inferCrashedNodeInBundle,
  resolveFailureTargetInBundle,
  resolveLogExceptionTargetsInBundle,
  resolveNodeContextInBundle,
  resolveStepTargetInBundle,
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

function buildBaselineCrashFixture(): {
  root: JourneyBundle;
  subTree: JourneyBundle;
  trace: JourneyTrace;
} {
    const subTree: JourneyBundle = {
      treeName: 'Baseline-CaptureActivity',
      realm: 'alpha',
      rev: '1',
      syncedAt: '2026-12-08T18:00:00.000Z',
      treeJson: {
        entryNodeId: 'node-identify',
        staticNodes: {
          startNode: { x: 40, y: 120 },
          [AIC_SUCCESS_NODE_ID]: { x: 960, y: 100 },
          [AIC_FAILURE_NODE_ID]: { x: 520, y: 260 },
        },
        nodes: {
          'node-identify': {
            displayName: 'Identify Existing User',
            nodeType: 'IdentifyExistingUserNode',
            x: 180,
            y: 120,
            connections: {
              true: 'node-device-profile',
              false: AIC_FAILURE_NODE_ID,
            },
          },
          'node-device-profile': {
            displayName: 'Device Profile Collector',
            nodeType: 'DeviceProfileCollectorNode',
            x: 420,
            y: 120,
            connections: {
              outcome: 'node-save-login',
            },
          },
          'node-save-login': {
            displayName: 'Save Login',
            nodeType: 'ScriptedDecisionNode',
            x: 660,
            y: 120,
            connections: {
              true: 'node-increment-login',
            },
          },
          'node-increment-login': {
            displayName: 'Increment Login Count',
            nodeType: 'IncrementLoginCountNode',
            x: 860,
            y: 120,
            connections: {
              outcome: AIC_SUCCESS_NODE_ID,
            },
          },
        },
      },
      nodesJson: {
        'node-save-login': {
          _id: 'node-save-login',
          nodeType: 'ScriptedDecisionNode',
          script: 'script-save-login',
        },
      },
      scriptsJson: {
        'script-save-login': {
          id: 'script-save-login',
          name: 'SaveLogin',
          language: 'JAVASCRIPT',
          script: 'var x = profile.get("geoLocation").get("latitude");',
        },
      },
      nestedTrees: {},
    };

    const root: JourneyBundle = {
      treeName: 'Baseline-Start',
      realm: 'alpha',
      rev: '1',
      syncedAt: '2026-12-08T18:00:00.000Z',
      treeJson: {
        entryNodeId: 'node-capture-activity',
        staticNodes: {
          startNode: { x: 40, y: 120 },
          [AIC_SUCCESS_NODE_ID]: { x: 640, y: 100 },
          [AIC_FAILURE_NODE_ID]: { x: 640, y: 240 },
        },
        nodes: {
          'node-capture-activity': {
            displayName: 'Capture Activity',
            nodeType: 'InnerTreeEvaluatorNode',
            x: 300,
            y: 120,
            connections: {
              true: AIC_SUCCESS_NODE_ID,
              false: AIC_FAILURE_NODE_ID,
            },
          },
        },
      },
      nodesJson: {
        'node-capture-activity': {
          _id: 'node-capture-activity',
          nodeType: 'InnerTreeEvaluatorNode',
          tree: 'Baseline-CaptureActivity',
        },
      },
      scriptsJson: {},
      nestedTrees: {
        'Baseline-CaptureActivity': subTree,
      },
    };

    const trace: JourneyTrace = {
      redactedForRole: 'iam_engineer',
      run: {
        trackingId: 'trk-uncaught-crash-1',
        transactionIds: ['tx-abort-1'],
        treeName: 'Baseline-Start',
        principal: 'cuzic4n@gmail.com',
        status: 'failure',
        startTime: '2026-12-08T18:26:48.000Z',
        endTime: '2026-12-08T18:26:50.000Z',
        durationMs: 2000,
        lastNodeId: AIC_FAILURE_NODE_ID,
        lastNodeDisplayName: 'Failure',
      },
      steps: [
        {
          index: 1,
          timestamp: '2026-12-08T18:26:48.500Z',
          durationFromPrevMs: 500,
          nodeId: 'node-identify',
          displayName: 'Identify Existing User',
          nodeType: 'IdentifyExistingUserNode',
          nodeOutcome: 'true',
          transactionId: 'tx-abort-1',
          loopCount: 1,
          isFailure: false,
          debugLogs: [],
        },
        {
          index: 2,
          timestamp: '2026-12-08T18:26:49.200Z',
          durationFromPrevMs: 700,
          nodeId: 'node-device-profile',
          displayName: 'Device Profile Collector',
          nodeType: 'DeviceProfileCollectorNode',
          nodeOutcome: 'outcome',
          transactionId: 'tx-abort-1',
          loopCount: 1,
          isFailure: false,
          debugLogs: [],
        },
        {
          index: 3,
          timestamp: '2026-12-08T18:26:49.500Z',
          durationFromPrevMs: 300,
          nodeId: AIC_FAILURE_NODE_ID,
          displayName: 'Failure',
          nodeType: 'Failure',
          nodeOutcome: null,
          transactionId: 'tx-abort-1',
          loopCount: 1,
          isFailure: true,
          debugLogs: [
            {
              timestamp: '2026-12-08T18:26:49.400Z',
              level: 'ERROR',
              source: 'am-everything',
              logSource: 'am-everything',
              transactionId: 'tx-abort-1',
              message: 'javax.script.ScriptException: TypeError: Cannot call method "get" of null in SaveLogin at line number 1 at column number 0',
            },
          ],
        },
      ],
    };

    return { root, subTree, trace };
}

describe('uncaught node crash inference & failure target resolution', () => {

  it('infers crashed inner node Save Login and marks both Save Login and enclosing Capture Activity failed', () => {
    const { root, subTree, trace } = buildBaselineCrashFixture();

    const inferred = inferCrashedNodeInBundle(root, trace);
    expect(inferred).not.toBeNull();
    expect(inferred).toMatchObject({
      nodeId: 'node-save-login',
      displayName: 'Save Login',
      nodeType: 'ScriptedDecisionNode',
      treeName: 'Baseline-CaptureActivity',
      subTreePath: ['Baseline-CaptureActivity'],
      enclosingInnerNodeIds: ['node-capture-activity'],
      failureStepIndex: 2,
      failureStepNumber: 3,
      precedingStepIndex: 1,
      precedingStepNumber: 2,
      precedingNodeId: 'node-device-profile',
      precedingOutcome: 'outcome',
    });

    const target = resolveFailureTargetInBundle(root, trace);
    expect(target).toMatchObject({
      nodeId: 'node-save-login',
      displayName: 'Save Login',
      treeName: 'Baseline-CaptureActivity',
      subTreePath: ['Baseline-CaptureActivity'],
      stepIndex: 2,
      stepNumber: 3,
      isInferredCrash: true,
    });

    // Sub-tree canvas highlights Save Login red with isInferredCrash
    const subGraph = buildReactFlowGraph(subTree, trace, null, { rootBundle: root });
    const subNodes = new Map(subGraph.nodes.map((n) => [n.id, n.data as JourneyNodeData]));
    expect(subNodes.get('node-save-login')).toMatchObject({
      visualState: 'failed',
      hasFailure: true,
      isInferredCrash: true,
    });
    expect(subNodes.get('node-increment-login')).toMatchObject({
      visualState: 'untraversed',
      hasFailure: false,
      isInferredCrash: false,
    });

    // Root canvas highlights enclosing InnerTreeEvaluatorNode (Capture Activity) red
    const rootGraph = buildReactFlowGraph(root, trace, null, { rootBundle: root });
    const rootNodes = new Map(rootGraph.nodes.map((n) => [n.id, n.data as JourneyNodeData]));
    expect(rootNodes.get('node-capture-activity')).toMatchObject({
      visualState: 'failed',
      hasFailure: true,
      isInferredCrash: false,
    });

    // Scrubbing before the failure step does NOT prematurely highlight Save Login or Capture Activity
    const earlySubGraph = buildReactFlowGraph(subTree, trace, 1, { rootBundle: root });
    const earlySubNodes = new Map(
      earlySubGraph.nodes.map((n) => [n.id, n.data as JourneyNodeData]),
    );
    expect(earlySubNodes.get('node-save-login')).toMatchObject({
      visualState: 'untraversed',
      hasFailure: false,
      isInferredCrash: false,
    });
    const earlyRootGraph = buildReactFlowGraph(root, trace, 1, { rootBundle: root });
    const earlyRootNodes = new Map(
      earlyRootGraph.nodes.map((n) => [n.id, n.data as JourneyNodeData]),
    );
    expect(earlyRootNodes.get('node-capture-activity')).toMatchObject({
      visualState: 'active',
      hasFailure: false,
    });
  });

  it('returns null crash inference and resolves explicit failing node for caught script errors', async () => {
    const provider = new FixtureLogProvider();
    const demoJourney = getDemoJourney('ComplexLoginJourney', 'iam_engineer')!;
    const failTrace = await provider.getRunTrace({
      trackingId: 'trk-demo-script-fail-001',
      role: 'iam_engineer',
    });

    expect(inferCrashedNodeInBundle(demoJourney, failTrace)).toBeNull();
    expect(resolveFailureTargetInBundle(demoJourney, failTrace)).toMatchObject({
      nodeId: 'node-script-device-risk',
      displayName: 'CheckDeviceRiskAndRoute',
      treeName: 'ComplexLoginJourney',
      subTreePath: [],
      stepIndex: 2,
      stepNumber: 3,
      isInferredCrash: false,
    });
  });

  it('resolves caught failures inside a nested sub-tree with the owning subTreePath', () => {
    const demoJourney = getDemoJourney('ComplexLoginJourney', 'iam_engineer')!;
    const nestedFailTrace: JourneyTrace = {
      redactedForRole: 'iam_engineer',
      run: {
        trackingId: 'trk-nested-caught-fail',
        transactionIds: ['tx-nested-1'],
        treeName: 'ComplexLoginJourney',
        principal: 'alice',
        status: 'failure',
        startTime: '2026-12-08T18:00:00.000Z',
        endTime: '2026-12-08T18:00:02.000Z',
        durationMs: 2000,
        lastNodeId: AIC_FAILURE_NODE_ID,
        lastNodeDisplayName: 'Failure',
      },
      steps: [
        {
          index: 1,
          timestamp: '2026-12-08T18:00:01.000Z',
          durationFromPrevMs: 1000,
          nodeId: 'node-mfa-webauthn',
          displayName: 'WebAuthn Verification',
          nodeType: 'WebAuthnAuthenticationNode',
          nodeOutcome: 'failure',
          transactionId: 'tx-nested-1',
          loopCount: 1,
          isFailure: true,
          debugLogs: [],
        },
        {
          index: 2,
          timestamp: '2026-12-08T18:00:02.000Z',
          durationFromPrevMs: 1000,
          nodeId: AIC_FAILURE_NODE_ID,
          displayName: 'Failure',
          nodeType: 'Failure',
          nodeOutcome: null,
          transactionId: 'tx-nested-1',
          loopCount: 1,
          isFailure: true,
          debugLogs: [],
        },
      ],
    };

    expect(resolveFailureTargetInBundle(demoJourney, nestedFailTrace)).toMatchObject({
      nodeId: 'node-mfa-webauthn',
      displayName: 'WebAuthn Verification',
      treeName: 'MFA_Chooser_SubTree',
      subTreePath: ['MFA_Chooser_SubTree'],
      stepIndex: 0,
      stepNumber: 1,
      isInferredCrash: false,
    });
  });
});

describe('resolveStepTargetInBundle & playback inner-tree tracking', () => {
  it('drills into inner sub-trees and marks enclosing InnerTreeEvaluatorNode active during nested steps', async () => {
    const provider = new FixtureLogProvider();
    const demoJourney = getDemoJourney('ComplexLoginJourney', 'iam_engineer')!;
    const pushTrace = await provider.getRunTrace({
      trackingId: 'trk-demo-push-abandoned-002',
      role: 'iam_engineer',
    });

    expect(resolveStepTargetInBundle(demoJourney, pushTrace, 0)).toMatchObject({
      treeName: 'ComplexLoginJourney',
      subTreePath: [],
      canvasNodeId: 'node-page-login',
      stepNodeId: 'node-page-login',
      isInferredCrash: false,
    });

    expect(resolveStepTargetInBundle(demoJourney, pushTrace, 4)).toMatchObject({
      treeName: 'MFA_Chooser_SubTree',
      subTreePath: ['MFA_Chooser_SubTree'],
      canvasNodeId: 'node-mfa-choice',
      stepNodeId: 'node-mfa-choice',
      isInferredCrash: false,
    });

    expect(resolveStepTargetInBundle(demoJourney, pushTrace, 6)).toMatchObject({
      treeName: 'MFA_Chooser_SubTree',
      subTreePath: ['MFA_Chooser_SubTree'],
      canvasNodeId: 'node-mfa-push-wait',
      stepNodeId: 'node-mfa-push-wait',
      isInferredCrash: false,
    });

    // Peeking at the parent tree while active step is inside MFA_Chooser_SubTree marks enclosing InnerTreeEvaluatorNode active
    const parentGraphAtStep7 = buildReactFlowGraph(demoJourney, pushTrace, 6);
    const parentNodesAtStep7 = new Map(
      parentGraphAtStep7.nodes.map((n) => [n.id, n.data as JourneyNodeData]),
    );
    expect(parentNodesAtStep7.get('node-inner-mfa-chooser')).toMatchObject({
      visualState: 'active',
      isCurrentStep: true,
    });
  });

  it('resolves PageNode child collector steps to the parent PageNode and marks it active', () => {
    const demoJourney = getDemoJourney('ComplexLoginJourney', 'iam_engineer')!;
    const pageChildTrace: JourneyTrace = {
      redactedForRole: 'iam_engineer',
      run: {
        trackingId: 'trk-page-child-1',
        transactionIds: ['tx-page-1'],
        treeName: 'ComplexLoginJourney',
        principal: 'alice',
        status: 'success',
        startTime: '2026-12-08T18:00:00.000Z',
        endTime: '2026-12-08T18:00:01.000Z',
        durationMs: 1000,
        lastNodeId: 'node-child-username',
        lastNodeDisplayName: 'Platform Username',
      },
      steps: [
        {
          index: 1,
          timestamp: '2026-12-08T18:00:00.500Z',
          durationFromPrevMs: 500,
          nodeId: 'node-child-username',
          displayName: 'Platform Username',
          nodeType: 'ValidatedUsernameNode',
          nodeOutcome: 'outcome',
          transactionId: 'tx-page-1',
          loopCount: 1,
          isFailure: false,
          debugLogs: [],
        },
      ],
    };

    expect(resolveStepTargetInBundle(demoJourney, pageChildTrace, 0)).toMatchObject({
      treeName: 'ComplexLoginJourney',
      subTreePath: [],
      canvasNodeId: 'node-page-login',
      stepNodeId: 'node-child-username',
      isInferredCrash: false,
    });

    const graph = buildReactFlowGraph(demoJourney, pageChildTrace, 0);
    const nodesById = new Map(graph.nodes.map((n) => [n.id, n.data as JourneyNodeData]));
    expect(nodesById.get('node-page-login')).toMatchObject({
      visualState: 'active',
      isCurrentStep: true,
    });
  });

  it('keeps playback inside Baseline-CaptureActivity for inner steps and the final uncaught crash step', () => {
    const { root, trace } = buildBaselineCrashFixture();

    expect(resolveStepTargetInBundle(root, trace, 0)).toMatchObject({
      treeName: 'Baseline-CaptureActivity',
      subTreePath: ['Baseline-CaptureActivity'],
      canvasNodeId: 'node-identify',
      stepNodeId: 'node-identify',
      isInferredCrash: false,
    });

    expect(resolveStepTargetInBundle(root, trace, 2)).toMatchObject({
      treeName: 'Baseline-CaptureActivity',
      subTreePath: ['Baseline-CaptureActivity'],
      canvasNodeId: 'node-save-login',
      stepNodeId: AIC_FAILURE_NODE_ID,
      isInferredCrash: true,
    });
  });

  it('bubbles WARN-level log exceptions on successful nodes up to both the node and enclosing inner-tree card', () => {
    const { root, subTree } = buildBaselineCrashFixture();
    const successWithExceptionTrace: JourneyTrace = {
      redactedForRole: 'iam_engineer',
      run: {
        trackingId: 'trk-warn-exception-success',
        transactionIds: ['tx-ok-1'],
        treeName: 'Baseline-Start',
        principal: 'cuzic4n@gmail.com',
        status: 'success',
        startTime: '2026-12-08T20:12:19.187Z',
        endTime: '2026-12-08T20:12:21.894Z',
        durationMs: 2707,
        lastNodeId: AIC_SUCCESS_NODE_ID,
        lastNodeDisplayName: 'Success',
      },
      steps: [
        {
          index: 1,
          timestamp: '2026-12-08T20:12:19.206Z',
          durationFromPrevMs: 18,
          nodeId: 'node-identify',
          displayName: 'Identify Existing User',
          nodeType: 'IdentifyExistingUserNode',
          nodeOutcome: 'true',
          transactionId: 'tx-ok-1',
          loopCount: 1,
          isFailure: false,
          debugLogs: [],
        },
        {
          index: 2,
          timestamp: '2026-12-08T20:12:21.818Z',
          durationFromPrevMs: 121,
          nodeId: 'node-device-profile',
          displayName: 'Device Profile Collector',
          nodeType: 'DeviceProfileCollectorNode',
          nodeOutcome: 'outcome',
          transactionId: 'tx-ok-1',
          loopCount: 1,
          isFailure: false,
          debugLogs: [],
        },
        {
          index: 3,
          timestamp: '2026-12-08T20:12:21.828Z',
          durationFromPrevMs: 10,
          nodeId: 'node-save-login',
          displayName: 'Save Login',
          nodeType: 'ScriptedDecisionNode',
          nodeOutcome: 'true',
          transactionId: 'tx-ok-1',
          loopCount: 1,
          isFailure: false,
          debugLogs: [
            {
              timestamp: '2026-12-08T20:12:21.827Z',
              level: 'WARN',
              source: 'org.forgerock.openam.scripting.api.identity.ScriptedIdentity',
              logSource: 'am-core',
              transactionId: 'tx-ok-1',
              message:
                'Exception persisting attribute\nMessage:Illegal arguments: One or more required arguments is null or empty\n\n\tat org.forgerock.openam.idrepo.ldap.DJLDAPv3Repo.newIdRepoException(DJLDAPv3Repo.java:3207)',
            },
            {
              timestamp: '2026-12-08T20:12:21.828Z',
              level: 'INFO',
              source: 'audit',
              logSource: 'am-authentication',
              transactionId: 'tx-ok-1',
              message: 'AM-NODE-LOGIN-COMPLETED',
            },
          ],
        },
        {
          index: 4,
          timestamp: '2026-12-08T20:12:21.857Z',
          durationFromPrevMs: 29,
          nodeId: 'node-increment-login',
          displayName: 'Increment Login Count',
          nodeType: 'IncrementLoginCountNode',
          nodeOutcome: 'outcome',
          transactionId: 'tx-ok-1',
          loopCount: 1,
          isFailure: false,
          debugLogs: [],
        },
        {
          index: 5,
          timestamp: '2026-12-08T20:12:21.860Z',
          durationFromPrevMs: 3,
          nodeId: 'node-capture-activity',
          displayName: 'Capture Activity',
          nodeType: 'InnerTreeEvaluatorNode',
          nodeOutcome: 'true',
          transactionId: 'tx-ok-1',
          loopCount: 1,
          isFailure: false,
          debugLogs: [],
        },
        {
          index: 6,
          timestamp: '2026-12-08T20:12:21.894Z',
          durationFromPrevMs: 34,
          nodeId: AIC_SUCCESS_NODE_ID,
          displayName: 'Success',
          nodeType: 'Success',
          nodeOutcome: 'SUCCESSFUL',
          transactionId: 'tx-ok-1',
          loopCount: 1,
          isFailure: false,
          debugLogs: [],
        },
      ],
    };

    const subGraph = buildReactFlowGraph(subTree, successWithExceptionTrace, null, {
      rootBundle: root,
    });
    const subNodes = new Map(subGraph.nodes.map((n) => [n.id, n.data as JourneyNodeData]));
    expect(subNodes.get('node-save-login')).toMatchObject({
      visualState: 'exception',
      hasFailure: false,
      logExceptionCount: 1,
      nestedExceptionCount: 0,
    });
    expect(subNodes.get('node-save-login')?.exceptionSummary).toContain(
      'Exception persisting attribute',
    );

    const rootGraph = buildReactFlowGraph(root, successWithExceptionTrace, null, {
      rootBundle: root,
    });
    const rootNodes = new Map(rootGraph.nodes.map((n) => [n.id, n.data as JourneyNodeData]));
    expect(rootNodes.get('node-capture-activity')).toMatchObject({
      visualState: 'exception',
      hasFailure: false,
      logExceptionCount: 0,
      nestedExceptionCount: 1,
    });
    expect(rootNodes.get('node-capture-activity')?.exceptionSummary).toContain(
      'Exception persisting attribute',
    );

    // Scrubbing before the exception step does not prematurely mark Save Login or Capture Activity
    const earlySubGraph = buildReactFlowGraph(subTree, successWithExceptionTrace, 1, {
      rootBundle: root,
    });
    const earlySubNodes = new Map(
      earlySubGraph.nodes.map((n) => [n.id, n.data as JourneyNodeData]),
    );
    expect(earlySubNodes.get('node-save-login')?.visualState).toBe('untraversed');
    expect(earlySubNodes.get('node-save-login')?.logExceptionCount).toBe(0);

    const earlyRootGraph = buildReactFlowGraph(root, successWithExceptionTrace, 1, {
      rootBundle: root,
    });
    const earlyRootNodes = new Map(
      earlyRootGraph.nodes.map((n) => [n.id, n.data as JourneyNodeData]),
    );
    expect(earlyRootNodes.get('node-capture-activity')?.nestedExceptionCount).toBe(0);

    expect(resolveLogExceptionTargetsInBundle(root, successWithExceptionTrace)).toEqual([
      expect.objectContaining({
        nodeId: 'node-save-login',
        canvasNodeId: 'node-save-login',
        displayName: 'Save Login',
        treeName: 'Baseline-CaptureActivity',
        subTreePath: ['Baseline-CaptureActivity'],
        enclosingInnerNodeIds: ['node-capture-activity'],
        stepIndex: 2,
        stepNumber: 3,
        exceptionCount: 1,
      }),
    ]);
  });

  it('rolls up PageNode child collector exceptions onto the PageNode card and resolves canvasNodeId', () => {
    const demoJourney = getDemoJourney('ComplexLoginJourney', 'iam_engineer')!;
    const collectorExceptionTrace: JourneyTrace = {
      redactedForRole: 'iam_engineer',
      run: {
        trackingId: 'trk-collector-ex',
        transactionIds: ['tx-page-ex'],
        treeName: 'ComplexLoginJourney',
        principal: 'alice',
        status: 'success',
        startTime: '2026-12-08T18:00:00.000Z',
        endTime: '2026-12-08T18:00:01.000Z',
        durationMs: 1000,
        lastNodeId: AIC_SUCCESS_NODE_ID,
        lastNodeDisplayName: 'Success',
      },
      steps: [
        {
          index: 1,
          timestamp: '2026-12-08T18:00:00.500Z',
          durationFromPrevMs: 500,
          nodeId: 'node-child-username',
          displayName: 'Platform Username',
          nodeType: 'ValidatedUsernameNode',
          nodeOutcome: 'outcome',
          transactionId: 'tx-page-ex',
          loopCount: 1,
          isFailure: false,
          debugLogs: [
            {
              timestamp: '2026-12-08T18:00:00.495Z',
              level: 'WARN',
              source: 'am-core',
              logSource: 'am-core',
              transactionId: 'tx-page-ex',
              message: 'ValidationException: Invalid username format',
            },
          ],
        },
      ],
    };

    const graph = buildReactFlowGraph(demoJourney, collectorExceptionTrace, null);
    const nodesById = new Map(graph.nodes.map((n) => [n.id, n.data as JourneyNodeData]));
    expect(nodesById.get('node-page-login')).toMatchObject({
      visualState: 'exception',
      logExceptionCount: 1,
    });

    expect(resolveLogExceptionTargetsInBundle(demoJourney, collectorExceptionTrace)).toEqual([
      expect.objectContaining({
        nodeId: 'node-child-username',
        canvasNodeId: 'node-page-login',
        treeName: 'ComplexLoginJourney',
        subTreePath: [],
        stepIndex: 0,
        stepNumber: 1,
        exceptionCount: 1,
      }),
    ]);
  });

  it('unwinds routed-to-Failure outcomes through nested inner trees to PushResultVerifierNode', () => {
    const pushSubTree: JourneyBundle = {
      treeName: 'RegisterOrUsePush',
      realm: 'alpha',
      rev: '1',
      syncedAt: '2026-12-08T21:30:00.000Z',
      treeJson: {
        entryNodeId: 'node-push-wait',
        staticNodes: {
          startNode: { x: 40, y: 120 },
          [AIC_SUCCESS_NODE_ID]: { x: 760, y: 100 },
          [AIC_FAILURE_NODE_ID]: { x: 760, y: 260 },
        },
        nodes: {
          'node-push-wait': {
            displayName: 'Push Wait Node',
            nodeType: 'PushWaitNode',
            x: 240,
            y: 120,
            connections: {
              DONE: 'node-push-verifier',
              EXPIRED: AIC_FAILURE_NODE_ID,
            },
          },
          'node-push-verifier': {
            displayName: 'Push Result Verifier Node',
            nodeType: 'PushResultVerifierNode',
            x: 500,
            y: 120,
            connections: {
              TRUE: AIC_SUCCESS_NODE_ID,
              FALSE: AIC_FAILURE_NODE_ID,
            },
          },
        },
      },
      nodesJson: {
        'node-push-wait': { _id: 'node-push-wait', nodeType: 'PushWaitNode' },
        'node-push-verifier': { _id: 'node-push-verifier', nodeType: 'PushResultVerifierNode' },
      },
      scriptsJson: {},
      nestedTrees: {},
    };

    const orgLoginTree: JourneyBundle = {
      treeName: 'OrgLogin',
      realm: 'alpha',
      rev: '1',
      syncedAt: '2026-12-08T21:30:00.000Z',
      treeJson: {
        entryNodeId: 'node-push-auth',
        staticNodes: {
          startNode: { x: 40, y: 120 },
          [AIC_SUCCESS_NODE_ID]: { x: 560, y: 100 },
          [AIC_FAILURE_NODE_ID]: { x: 560, y: 240 },
        },
        nodes: {
          'node-push-auth': {
            displayName: 'Push Auth',
            nodeType: 'InnerTreeEvaluatorNode',
            x: 280,
            y: 120,
            connections: {
              true: AIC_SUCCESS_NODE_ID,
              false: AIC_FAILURE_NODE_ID,
            },
          },
        },
      },
      nodesJson: {
        'node-push-auth': {
          _id: 'node-push-auth',
          nodeType: 'InnerTreeEvaluatorNode',
          tree: 'RegisterOrUsePush',
        },
      },
      scriptsJson: {},
      nestedTrees: {
        RegisterOrUsePush: pushSubTree,
      },
    };

    const rootTree: JourneyBundle = {
      treeName: 'OrgLogin_EmailDomain',
      realm: 'alpha',
      rev: '1',
      syncedAt: '2026-12-08T21:30:00.000Z',
      treeJson: {
        entryNodeId: 'node-org-login',
        staticNodes: {
          startNode: { x: 40, y: 120 },
          [AIC_SUCCESS_NODE_ID]: { x: 560, y: 100 },
          [AIC_FAILURE_NODE_ID]: { x: 560, y: 240 },
        },
        nodes: {
          'node-org-login': {
            displayName: 'Organization Login',
            nodeType: 'InnerTreeEvaluatorNode',
            x: 280,
            y: 120,
            connections: {
              true: AIC_SUCCESS_NODE_ID,
              false: AIC_FAILURE_NODE_ID,
            },
          },
        },
      },
      nodesJson: {
        'node-org-login': {
          _id: 'node-org-login',
          nodeType: 'InnerTreeEvaluatorNode',
          tree: 'OrgLogin',
        },
      },
      scriptsJson: {},
      nestedTrees: {
        OrgLogin: orgLoginTree,
      },
    };

    const pushDeniedTrace: JourneyTrace = {
      redactedForRole: 'iam_engineer',
      run: {
        trackingId: '75ad9e9e-4040-4c6f-a3be-c7d6f53fb9c8-387072',
        transactionIds: ['tx-push-deny'],
        treeName: 'OrgLogin_EmailDomain',
        principal: 'admin@hertz.com',
        status: 'failure',
        startTime: '2026-12-08T21:31:44.163Z',
        endTime: '2026-12-08T21:31:57.275Z',
        durationMs: 13112,
        lastNodeId: 'node-org-login',
        lastNodeDisplayName: 'Organization Login',
      },
      steps: [
        {
          index: 22,
          timestamp: '2026-12-08T21:31:57.263Z',
          durationFromPrevMs: 5139,
          nodeId: 'node-push-wait',
          displayName: 'Push Wait Node',
          nodeType: 'PushWaitNode',
          nodeOutcome: 'DONE',
          transactionId: 'tx-push-deny',
          loopCount: 1,
          isFailure: false,
          debugLogs: [],
        },
        {
          index: 23,
          timestamp: '2026-12-08T21:31:57.267Z',
          durationFromPrevMs: 4,
          nodeId: 'node-push-verifier',
          displayName: 'Push Result Verifier Node',
          nodeType: 'PushResultVerifierNode',
          nodeOutcome: 'FALSE',
          transactionId: 'tx-push-deny',
          loopCount: 1,
          isFailure: false,
          debugLogs: [],
        },
        {
          index: 24,
          timestamp: '2026-12-08T21:31:57.267Z',
          durationFromPrevMs: 0,
          nodeId: 'node-push-auth',
          displayName: 'Push Auth',
          nodeType: 'InnerTreeEvaluatorNode',
          nodeOutcome: 'false',
          transactionId: 'tx-push-deny',
          loopCount: 1,
          isFailure: false,
          debugLogs: [],
        },
        {
          index: 25,
          timestamp: '2026-12-08T21:31:57.275Z',
          durationFromPrevMs: 0,
          nodeId: 'node-org-login',
          displayName: 'Organization Login',
          nodeType: 'InnerTreeEvaluatorNode',
          nodeOutcome: 'false',
          transactionId: 'tx-push-deny',
          loopCount: 1,
          isFailure: false,
          debugLogs: [],
        },
        {
          index: 26,
          timestamp: '2026-12-08T21:31:57.275Z',
          durationFromPrevMs: 8,
          nodeId: AIC_FAILURE_NODE_ID,
          displayName: 'Failure',
          nodeType: 'Failure',
          nodeOutcome: 'FAILED',
          transactionId: 'tx-push-deny',
          loopCount: 1,
          isFailure: true,
          debugLogs: [],
        },
      ],
    };

    expect(inferCrashedNodeInBundle(rootTree, pushDeniedTrace)).toBeNull();
    expect(resolveFailureTargetInBundle(rootTree, pushDeniedTrace)).toMatchObject({
      nodeId: 'node-push-verifier',
      displayName: 'Push Result Verifier Node',
      treeName: 'RegisterOrUsePush',
      subTreePath: ['OrgLogin', 'RegisterOrUsePush'],
      enclosingInnerNodeIds: ['node-org-login', 'node-push-auth'],
      stepIndex: 1,
      stepNumber: 23,
      outcome: 'FALSE',
      isInferredCrash: false,
      isRoutedFailure: true,
    });

    const leafGraph = buildReactFlowGraph(pushSubTree, pushDeniedTrace, null, {
      rootBundle: rootTree,
    });
    const leafNodes = new Map(leafGraph.nodes.map((n) => [n.id, n.data as JourneyNodeData]));
    expect(leafNodes.get('node-push-verifier')).toMatchObject({
      visualState: 'failed',
      hasFailure: true,
    });
    expect(leafNodes.get('node-push-wait')).toMatchObject({
      visualState: 'completed',
      hasFailure: false,
    });

    const midGraph = buildReactFlowGraph(orgLoginTree, pushDeniedTrace, null, {
      rootBundle: rootTree,
    });
    const midNodes = new Map(midGraph.nodes.map((n) => [n.id, n.data as JourneyNodeData]));
    expect(midNodes.get('node-push-auth')).toMatchObject({
      visualState: 'failed',
      hasFailure: true,
    });

    const rootGraph = buildReactFlowGraph(rootTree, pushDeniedTrace, null, {
      rootBundle: rootTree,
    });
    const rootNodes = new Map(rootGraph.nodes.map((n) => [n.id, n.data as JourneyNodeData]));
    expect(rootNodes.get('node-org-login')).toMatchObject({
      visualState: 'failed',
      hasFailure: true,
    });

    // Scrubbing to stepIndex 0 (Push Wait Node, before Push Result Verifier Node) must not mark failed yet
    const earlyLeafGraph = buildReactFlowGraph(pushSubTree, pushDeniedTrace, 0, {
      rootBundle: rootTree,
    });
    const earlyLeafNodes = new Map(
      earlyLeafGraph.nodes.map((n) => [n.id, n.data as JourneyNodeData]),
    );
    expect(earlyLeafNodes.get('node-push-verifier')?.visualState).toBe('untraversed');
    expect(earlyLeafNodes.get('node-push-verifier')?.hasFailure).toBe(false);
  });
});
