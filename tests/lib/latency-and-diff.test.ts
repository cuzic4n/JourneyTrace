import { describe, expect, it } from 'vitest';
import type { JourneyTrace } from '@/lib/logs/provider';
import { analyzeTraceLatency, classifyLatencyTier } from '@/lib/replay/latency';
import { compareJourneyTraces } from '@/lib/replay/run-diff';

function makeBaseTrace(overrides: Partial<JourneyTrace> = {}): JourneyTrace {
  return {
    run: {
      trackingId: 'trk-a',
      treeName: 'OrgLogin_EmailDomain',
      principal: 'admin@hertz.com',
      startTime: '2026-12-08T21:30:00.000Z',
      endTime: '2026-12-08T21:30:04.000Z',
      durationMs: 4000,
      status: 'success',
      lastNodeId: 'success',
      lastNodeDisplayName: 'Success',
      transactionIds: ['tx-1'],
      ...overrides.run,
    },
    steps: overrides.steps ?? [
      {
        index: 1,
        timestamp: '2026-12-08T21:30:00.000Z',
        durationFromPrevMs: 0,
        nodeId: 'n1',
        displayName: 'Email',
        nodeType: 'AttributeCollectorNode',
        nodeOutcome: 'outcome',
        transactionId: 'tx-1',
        loopCount: 1,
        isFailure: false,
        debugLogs: [],
      },
      {
        index: 2,
        timestamp: '2026-12-08T21:30:00.600Z',
        durationFromPrevMs: 600,
        nodeId: 'n2',
        displayName: 'Check Org',
        nodeType: 'ScriptedDecisionNode',
        nodeOutcome: 'true',
        transactionId: 'tx-1',
        loopCount: 1,
        isFailure: false,
        debugLogs: [],
      },
      {
        index: 3,
        timestamp: '2026-12-08T21:30:03.200Z',
        durationFromPrevMs: 2600,
        nodeId: 'n3',
        displayName: 'Push Result Verifier',
        nodeType: 'PushResultVerifierNode',
        nodeOutcome: 'TRUE',
        transactionId: 'tx-1',
        loopCount: 1,
        isFailure: false,
        debugLogs: [],
      },
    ],
    redactedForRole: 'iam_engineer',
  };
}

describe('analyzeTraceLatency', () => {
  it('ranks slowest steps and assigns node latency tiers', () => {
    expect(classifyLatencyTier(50)).toBe('fast');
    expect(classifyLatencyTier(200)).toBe('moderate');
    expect(classifyLatencyTier(750)).toBe('slow');
    expect(classifyLatencyTier(2500)).toBe('critical');

    const analysis = analyzeTraceLatency(makeBaseTrace(), 2);
    expect(analysis.maxStepDurationMs).toBe(2600);
    expect(analysis.nodeLatencyTier.n3).toBe('critical');
    expect(analysis.nodeLatencyTier.n2).toBe('slow');
    expect(analysis.slowestSteps).toHaveLength(2);
    expect(analysis.slowestSteps[0]).toMatchObject({
      stepNumber: 3,
      nodeId: 'n3',
      durationMs: 2600,
      pctOfTotal: 65,
      tier: 'critical',
    });
  });
});

describe('compareJourneyTraces', () => {
  it('identifies outcome divergence and path split between baseline and failing target', () => {
    const baseline = makeBaseTrace();
    const target = makeBaseTrace({
      run: {
        trackingId: 'trk-b',
        treeName: 'OrgLogin_EmailDomain',
        principal: 'admin@hertz.com',
        startTime: '2026-12-08T21:31:00.000Z',
        endTime: '2026-12-08T21:31:06.000Z',
        durationMs: 6000,
        status: 'failure',
        lastNodeId: 'n3',
        lastNodeDisplayName: 'Push Result Verifier',
        transactionIds: ['tx-2'],
      },
      steps: [
        baseline.steps[0]!,
        baseline.steps[1]!,
        {
          ...baseline.steps[2]!,
          durationFromPrevMs: 4200,
          nodeOutcome: 'FALSE',
          isFailure: true,
        },
        {
          index: 4,
          timestamp: '2026-12-08T21:31:06.000Z',
          durationFromPrevMs: 50,
          nodeId: 'fail-node',
          displayName: 'Failure',
          nodeType: 'Failure',
          nodeOutcome: 'FAILED',
          transactionId: 'tx-2',
          loopCount: 1,
          isFailure: true,
          debugLogs: [],
        },
      ],
    });

    const diff = compareJourneyTraces(baseline, target);
    expect(diff.sameTree).toBe(true);
    expect(diff.durationDeltaMs).toBe(2000);
    expect(diff.stepCountDelta).toBe(1);
    expect(diff.firstDivergenceIndex).toBe(2);
    expect(diff.firstDivergenceSummary).toContain('Step #3');
    expect(diff.firstDivergenceSummary).toContain('TRUE');
    expect(diff.firstDivergenceSummary).toContain('FALSE');
    expect(diff.rows[2]?.kind).toBe('outcome_changed');
    expect(diff.rows[3]?.kind).toBe('only_target');
  });
});
