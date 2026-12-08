import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { NodeInspector } from '@/components/replay/NodeInspector';
import { ReplayScrubber } from '@/components/replay/ReplayScrubber';
import type { JourneyBundle } from '@/lib/aic/journeys';
import { AIC_FAILURE_NODE_ID, AIC_SUCCESS_NODE_ID } from '@/lib/logs/correlator';
import type { JourneyTrace } from '@/lib/logs/provider';

function buildSuccessWithExceptionData(): {
  root: JourneyBundle;
  subTree: JourneyBundle;
  trace: JourneyTrace;
} {
  const subTree: JourneyBundle = {
    treeName: 'Baseline-CaptureActivity',
    realm: 'alpha',
    rev: '1',
    syncedAt: '2026-12-08T20:00:00.000Z',
    treeJson: {
      entryNodeId: 'node-save-login',
      staticNodes: {
        startNode: { x: 40, y: 120 },
        [AIC_SUCCESS_NODE_ID]: { x: 520, y: 120 },
        [AIC_FAILURE_NODE_ID]: { x: 520, y: 260 },
      },
      nodes: {
        'node-save-login': {
          displayName: 'Save Login',
          nodeType: 'ScriptedDecisionNode',
          x: 260,
          y: 120,
          connections: {
            true: AIC_SUCCESS_NODE_ID,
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
        script: 'var attribute = "fr-attr-imulti99";\noutcome = "true";',
      },
    },
    nestedTrees: {},
  };

  const root: JourneyBundle = {
    treeName: 'Baseline-Start',
    realm: 'alpha',
    rev: '1',
    syncedAt: '2026-12-08T20:00:00.000Z',
    treeJson: {
      entryNodeId: 'node-capture-activity',
      staticNodes: {
        startNode: { x: 40, y: 120 },
        [AIC_SUCCESS_NODE_ID]: { x: 520, y: 120 },
        [AIC_FAILURE_NODE_ID]: { x: 520, y: 260 },
      },
      nodes: {
        'node-capture-activity': {
          displayName: 'Capture Activity',
          nodeType: 'InnerTreeEvaluatorNode',
          x: 260,
          y: 120,
          connections: {
            true: AIC_SUCCESS_NODE_ID,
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
    queriedDebugSources: ['am-everything', 'idm-everything'],
    run: {
      trackingId: 'trk-baseline-warn-ex',
      treeName: 'Baseline-Start',
      principal: 'cuzic4n@gmail.com',
      startTime: '2026-12-08T20:12:19.187Z',
      endTime: '2026-12-08T20:12:21.894Z',
      durationMs: 2707,
      status: 'success',
      lastNodeId: AIC_SUCCESS_NODE_ID,
      lastNodeDisplayName: 'Success',
      transactionIds: ['tx-4'],
    },
    steps: [
      {
        index: 20,
        timestamp: '2026-12-08T20:12:21.828Z',
        durationFromPrevMs: 10,
        nodeId: 'node-save-login',
        displayName: 'Save Login',
        nodeType: 'ScriptedDecisionNode',
        nodeOutcome: 'true',
        transactionId: 'tx-4',
        loopCount: 1,
        isFailure: false,
        debugLogs: [
          {
            timestamp: '2026-12-08T20:12:21.827Z',
            level: 'WARN',
            source: 'org.forgerock.openam.scripting.api.identity.ScriptedIdentity',
            logSource: 'am-core',
            transactionId: 'tx-4',
            message:
              'Exception persisting attribute\nMessage:Illegal arguments: One or more required arguments is null or empty\n\n\tat org.forgerock.openam.idrepo.ldap.DJLDAPv3Repo.newIdRepoException(DJLDAPv3Repo.java:3207)',
          },
        ],
      },
      {
        index: 22,
        timestamp: '2026-12-08T20:12:21.860Z',
        durationFromPrevMs: 32,
        nodeId: 'node-capture-activity',
        displayName: 'Capture Activity',
        nodeType: 'InnerTreeEvaluatorNode',
        nodeOutcome: 'true',
        transactionId: 'tx-4',
        loopCount: 1,
        isFailure: false,
        debugLogs: [],
      },
    ],
  };

  return { root, subTree, trace };
}

describe('exception callout rendering', () => {
  it('renders log exception count and Jump to Exception button on ReplayScrubber even when run succeeded', () => {
    const { trace } = buildSuccessWithExceptionData();
    const html = renderToStaticMarkup(
      <ReplayScrubber
        trace={trace}
        activeStepIndex={null}
        onChangeStepIndex={vi.fn()}
        exceptionTargetLabel="Save Login"
        exceptionTargetCount={1}
        onJumpToException={vi.fn()}
      />,
    );

    expect(html).toContain('1 Log Exception');
    expect(html).toContain('Jump to Exception (Save Login)');
  });

  it('renders high-priority exception callout and EXCEPTION log badge on NodeInspector for the affected node and its enclosing inner tree', () => {
    const { root, subTree, trace } = buildSuccessWithExceptionData();

    const saveLoginHtml = renderToStaticMarkup(
      <NodeInspector
        rootBundle={root}
        activeBundle={subTree}
        trace={trace}
        selectedNodeId="node-save-login"
        activeStepIndex={0}
        userRole="iam_engineer"
      />,
    );

    expect(saveLoginHtml).toContain('data-testid="node-log-exception-callout"');
    expect(saveLoginHtml).toContain('High-Priority Log Exception (1)');
    expect(saveLoginHtml).toContain('1 Exception');
    expect(saveLoginHtml).toContain('EXCEPTION');
    expect(saveLoginHtml).toContain('Exception persisting attribute');

    const captureActivityHtml = renderToStaticMarkup(
      <NodeInspector
        rootBundle={root}
        activeBundle={root}
        trace={trace}
        selectedNodeId="node-capture-activity"
        activeStepIndex={null}
        userRole="iam_engineer"
      />,
    );

    expect(captureActivityHtml).toContain('data-testid="inner-log-exception-callout"');
    expect(captureActivityHtml).toContain('Inner Sub-Tree / Collector Log Exception (1)');
    expect(captureActivityHtml).toContain('Save Login (Step #20)');
  });

  it('highlights routed-to-Failure decision nodes on ReplayScrubber and NodeInspector', () => {
    const pushSubTree: JourneyBundle = {
      treeName: 'RegisterOrUsePush',
      realm: 'alpha',
      rev: '1',
      syncedAt: '2026-12-08T21:30:00.000Z',
      treeJson: {
        entryNodeId: 'node-push-verifier',
        staticNodes: {
          startNode: { x: 40, y: 120 },
          [AIC_SUCCESS_NODE_ID]: { x: 520, y: 120 },
          [AIC_FAILURE_NODE_ID]: { x: 520, y: 260 },
        },
        nodes: {
          'node-push-verifier': {
            displayName: 'Push Result Verifier Node',
            nodeType: 'PushResultVerifierNode',
            x: 260,
            y: 120,
            connections: {
              TRUE: AIC_SUCCESS_NODE_ID,
              FALSE: AIC_FAILURE_NODE_ID,
            },
          },
        },
      },
      nodesJson: {
        'node-push-verifier': { _id: 'node-push-verifier', nodeType: 'PushResultVerifierNode' },
      },
      scriptsJson: {},
      nestedTrees: {},
    };

    const root: JourneyBundle = {
      treeName: 'OrgLogin_EmailDomain',
      realm: 'alpha',
      rev: '1',
      syncedAt: '2026-12-08T21:30:00.000Z',
      treeJson: {
        entryNodeId: 'node-org-login',
        staticNodes: {
          startNode: { x: 40, y: 120 },
          [AIC_SUCCESS_NODE_ID]: { x: 520, y: 120 },
          [AIC_FAILURE_NODE_ID]: { x: 520, y: 260 },
        },
        nodes: {
          'node-org-login': {
            displayName: 'Organization Login',
            nodeType: 'InnerTreeEvaluatorNode',
            x: 260,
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
          tree: 'RegisterOrUsePush',
        },
      },
      scriptsJson: {},
      nestedTrees: {
        RegisterOrUsePush: pushSubTree,
      },
    };

    const trace: JourneyTrace = {
      redactedForRole: 'iam_engineer',
      run: {
        trackingId: '75ad9e9e-4040-4c6f-a3be-c7d6f53fb9c8-387072',
        treeName: 'OrgLogin_EmailDomain',
        principal: 'admin@hertz.com',
        startTime: '2026-12-08T21:31:44.163Z',
        endTime: '2026-12-08T21:31:57.275Z',
        durationMs: 13112,
        status: 'failure',
        lastNodeId: 'node-org-login',
        lastNodeDisplayName: 'Organization Login',
        transactionIds: ['tx-push'],
      },
      steps: [
        {
          index: 23,
          timestamp: '2026-12-08T21:31:57.267Z',
          durationFromPrevMs: 4,
          nodeId: 'node-push-verifier',
          displayName: 'Push Result Verifier Node',
          nodeType: 'PushResultVerifierNode',
          nodeOutcome: 'FALSE',
          transactionId: 'tx-push',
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
          transactionId: 'tx-push',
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
          transactionId: 'tx-push',
          loopCount: 1,
          isFailure: true,
          debugLogs: [],
        },
      ],
    };

    const scrubberHtml = renderToStaticMarkup(
      <ReplayScrubber
        trace={trace}
        activeStepIndex={0}
        onChangeStepIndex={vi.fn()}
        failureTargetLabel="Push Result Verifier Node"
        failureStepIndex={0}
        onJumpToFailure={vi.fn()}
      />,
    );
    expect(scrubberHtml).toContain('Jump to Failure (Push Result Verifier Node)');
    expect(scrubberHtml).toContain('bg-rose-100 text-rose-800');

    const verifierHtml = renderToStaticMarkup(
      <NodeInspector
        rootBundle={root}
        activeBundle={pushSubTree}
        trace={trace}
        selectedNodeId="node-push-verifier"
        activeStepIndex={0}
        userRole="iam_engineer"
      />,
    );
    expect(verifierHtml).toContain('data-testid="routed-failure-callout"');
    expect(verifierHtml).toContain('Journey Failure Point');
    expect(verifierHtml).toContain('FALSE');

    const orgLoginHtml = renderToStaticMarkup(
      <NodeInspector
        rootBundle={root}
        activeBundle={root}
        trace={trace}
        selectedNodeId="node-org-login"
        activeStepIndex={1}
        userRole="iam_engineer"
      />,
    );
    expect(orgLoginHtml).toContain('data-testid="inner-routed-failure-callout"');
    expect(orgLoginHtml).toContain('Inner Sub-Tree Failure:');
    expect(orgLoginHtml).toContain('Push Result Verifier Node');
  });
});
