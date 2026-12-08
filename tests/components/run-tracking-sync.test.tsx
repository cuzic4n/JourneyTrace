import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { ReplayScrubber } from '@/components/replay/ReplayScrubber';
import { RunSearchPanel } from '@/components/replay/RunSearchPanel';
import type { JourneyRunSummary, JourneyTrace } from '@/lib/logs/provider';

const RUN_A: JourneyRunSummary = {
  trackingId: '75ad9e9e-4040-4c6f-a3be-c7d6f53fb9c8-376038',
  treeName: 'OrgLogin_EmailDomain',
  principal: 'admin@hertz.com',
  startTime: '2026-12-08T21:20:45.000Z',
  endTime: '2026-12-08T21:21:22.480Z',
  durationMs: 37480,
  status: 'success',
  lastNodeId: 'success',
  lastNodeDisplayName: 'Success',
  transactionIds: ['tx-a'],
};

const RUN_B: JourneyRunSummary = {
  trackingId: '75ad9e9e-4040-4c6f-a3be-c7d6f53fb9c8-375912',
  treeName: 'OrgLogin_EmailDomain',
  principal: 'admin@hertz.com',
  startTime: '2026-12-08T21:19:25.000Z',
  endTime: '2026-12-08T21:19:47.600Z',
  durationMs: 22600,
  status: 'success',
  lastNodeId: 'success',
  lastNodeDisplayName: 'Success',
  transactionIds: ['tx-b'],
};

const HIDDEN_INTERNAL_RUN: JourneyRunSummary = {
  trackingId: '75ad9e9e-4040-4c6f-a3be-c7d6f53fb9c8-406902',
  treeName: 'FRServiceAccountInternal',
  principal: 'b9bee807-1030-4360-9d09-2a7976cf3474',
  startTime: '2026-12-08T21:55:18.000Z',
  endTime: '2026-12-08T21:55:19.000Z',
  durationMs: 120,
  status: 'success',
  lastNodeId: 'success',
  lastNodeDisplayName: 'Success',
  transactionIds: ['tx-internal'],
};

describe('run tracking ID sync UI', () => {
  it('renders full trackingIds on RunSearchPanel and distinguishes Viewing vs Loading runs', () => {
    const idleHtml = renderToStaticMarkup(
      <RunSearchPanel
        tenantName="openam-chico"
        isDemo={false}
        runs={[HIDDEN_INTERNAL_RUN, RUN_A, RUN_B]}
        selectedTrackingId={RUN_A.trackingId}
        loadedTrackingId={RUN_A.trackingId}
        loadingRun={false}
        searching={false}
        searchError={null}
        hasSearched={true}
        onSearch={vi.fn()}
        onSelectRun={vi.fn()}
      />,
    );

    expect(idleHtml).not.toContain('FRServiceAccountInternal');
    expect(idleHtml).toContain('2 runs found');

    expect(idleHtml).toContain('User, Email, or Transaction ID');
    expect(idleHtml).not.toContain('value="trackingId"');
    expect(idleHtml).toContain('75ad9e9e-4040-4c6f-a3be-c7d6f53fb9c8-');
    expect(idleHtml).toContain('>376038</strong>');
    expect(idleHtml).toContain('>375912</strong>');
    expect(idleHtml).toContain('data-testid="run-viewing-badge"');
    expect(idleHtml).not.toContain('data-testid="run-loading-badge"');

    // While switching from RUN_A (still displayed) to RUN_B (currently loading)
    const switchingHtml = renderToStaticMarkup(
      <RunSearchPanel
        tenantName="openam-chico"
        isDemo={false}
        runs={[RUN_A, RUN_B]}
        selectedTrackingId={RUN_B.trackingId}
        loadedTrackingId={RUN_A.trackingId}
        loadingRun={true}
        searching={false}
        searchError={null}
        hasSearched={true}
        onSearch={vi.fn()}
        onSelectRun={vi.fn()}
      />,
    );

    expect(switchingHtml).toContain('data-testid="run-viewing-badge"');
    expect(switchingHtml).toContain('data-testid="run-loading-badge"');
    expect(switchingHtml).toContain('Loading…');
  });

  it('highlights the trackingId suffix on ReplayScrubber', () => {
    const trace: JourneyTrace = {
      redactedForRole: 'iam_engineer',
      run: RUN_A,
      steps: [],
    };

    const html = renderToStaticMarkup(
      <ReplayScrubber
        trace={trace}
        activeStepIndex={null}
        onChangeStepIndex={vi.fn()}
      />,
    );

    expect(html).toContain('data-testid="scrubber-tracking-id"');
    expect(html).toContain('75ad9e9e-4040-4c6f-a3be-c7d6f53fb9c8-');
    expect(html).toContain('>376038</strong>');
  });
});
