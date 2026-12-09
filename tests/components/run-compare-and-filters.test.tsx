import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { RunCompareContent } from '@/components/replay/RunCompareModal';
import { RunSearchPanel } from '@/components/replay/RunSearchPanel';
import type { JourneyRunSummary, JourneyTrace } from '@/lib/logs/provider';

function makeTrace(trackingId: string, status: 'success' | 'failure', outcome: string): JourneyTrace {
  return {
    run: {
      trackingId,
      treeName: 'OrgLogin_EmailDomain',
      principal: 'admin@hertz.com',
      startTime: '2026-12-08T21:30:00.000Z',
      endTime: '2026-12-08T21:30:05.000Z',
      durationMs: status === 'success' ? 4000 : 6500,
      status,
      lastNodeId: 'n2',
      lastNodeDisplayName: 'Push Result Verifier',
      transactionIds: ['tx-1'],
    },
    steps: [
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
        timestamp: '2026-12-08T21:30:05.000Z',
        durationFromPrevMs: status === 'success' ? 1200 : 3700,
        nodeId: 'n2',
        displayName: 'Push Result Verifier',
        nodeType: 'PushResultVerifierNode',
        nodeOutcome: outcome,
        transactionId: 'tx-1',
        loopCount: 1,
        isFailure: status === 'failure',
        debugLogs: [],
      },
    ],
    redactedForRole: 'iam_engineer',
  };
}

describe('RunCompareContent', () => {
  it('renders Run A and Run B cards, first divergence summary, and diff badges', () => {
    const html = renderToStaticMarkup(
      <RunCompareContent
        baseline={makeTrace('trk-success-100', 'success', 'TRUE')}
        target={makeTrace('trk-fail-200', 'failure', 'FALSE')}
      />,
    );

    expect(html).toContain('Run A (Current)');
    expect(html).toContain('Run B (Comparison)');
    expect(html).toContain('Diverged at Step #2');
    expect(html).toContain('Outcome Changed');
    expect(html).toContain('Match');
  });
});

describe('RunSearchPanel enhanced filters, live tail, saved views, and compare actions', () => {
  it('renders status filter pills, Live Tail, Error/Log Text field, Saved Views, and Compare action', () => {
    const runs: JourneyRunSummary[] = [
      {
        trackingId: 'trk-fail-1',
        treeName: 'OrgLogin_EmailDomain',
        principal: 'admin@hertz.com',
        startTime: '2026-12-08T21:31:00.000Z',
        endTime: '2026-12-08T21:31:10.000Z',
        durationMs: 10000,
        status: 'failure',
        lastNodeId: 'n2',
        lastNodeDisplayName: 'Push Result Verifier',
        transactionIds: [],
      },
      {
        trackingId: 'trk-ok-2',
        treeName: 'OrgLogin_EmailDomain',
        principal: 'admin@hertz.com',
        startTime: '2026-12-08T21:30:00.000Z',
        endTime: '2026-12-08T21:30:05.000Z',
        durationMs: 5000,
        status: 'success',
        lastNodeId: 'success',
        lastNodeDisplayName: 'Success',
        transactionIds: [],
      },
    ];

    const html = renderToStaticMarkup(
      <RunSearchPanel
        tenantName="openam-chico"
        tenantFqdn="openam-chico.forgeblocks.com"
        isDemo={false}
        runs={runs}
        selectedTrackingId="trk-fail-1"
        loadedTrackingId="trk-fail-1"
        searching={false}
        searchError={null}
        hasSearched={true}
        liveTailActive={true}
        onToggleLiveTail={vi.fn()}
        newRunTrackingIds={new Set(['trk-ok-2'])}
        savedQueries={[
          {
            id: 'sq-1',
            tenantId: 't-1',
            name: 'OrgLogin Failures',
            query: '',
            queryType: 'auto',
            preset: '1h',
            treeName: 'OrgLogin_EmailDomain',
            errorText: null,
            statusFilter: 'failure',
            isShared: true,
            createdBy: 'u-1',
            createdAt: '2026-12-08T21:00:00.000Z',
          },
        ]}
        onSaveQuery={vi.fn(async () => true)}
        onCompareRun={vi.fn()}
        onSearch={vi.fn()}
        onSelectRun={vi.fn()}
      />,
    );

    expect(html).toContain('Live Tail');
    expect(html).toContain('Error / Log Text (optional)');
    expect(html).toContain('Saved Views');
    expect(html).toContain('OrgLogin Failures');
    expect(html).toContain('Filter runs by status');
    expect(html).toContain('Failed');
    expect(html).toContain('Compare');
    expect(html).toContain('New');
  });
});
