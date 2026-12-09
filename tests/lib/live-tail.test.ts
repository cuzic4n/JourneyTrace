import { describe, expect, it } from 'vitest';
import type { JourneyRunSummary } from '@/lib/logs/provider';
import { mergeTailedRuns } from '@/lib/replay/live-tail';

const BASE_RUN: JourneyRunSummary = {
  trackingId: 'trk-old-1',
  treeName: 'OrgLogin_EmailDomain',
  principal: 'alice@example.com',
  startTime: '2026-12-08T21:00:00.000Z',
  endTime: '2026-12-08T21:00:08.000Z',
  durationMs: 8000,
  status: 'success',
  lastNodeId: 'n-success',
  lastNodeDisplayName: 'Success',
  transactionIds: ['tx-old-1'],
};

describe('mergeTailedRuns', () => {
  it('preserves existing runs on empty tail deltas', () => {
    const existing = [BASE_RUN];
    const result = mergeTailedRuns(existing, []);
    expect(result.runs).toBe(existing);
    expect(result.newTrackingIds).toEqual([]);
    expect(result.updatedTrackingIds).toEqual([]);
  });

  it('prepends arriving runs, flags them as new, and keeps newest-first ordering', () => {
    const incoming: JourneyRunSummary = {
      trackingId: 'trk-new-2',
      treeName: 'OrgLogin_EmailDomain',
      principal: 'bob@example.com',
      startTime: '2026-12-08T21:05:00.000Z',
      endTime: '2026-12-08T21:05:04.000Z',
      durationMs: 4000,
      status: 'failure',
      lastNodeId: 'n-push',
      lastNodeDisplayName: 'Push Result Verifier',
      transactionIds: ['tx-new-2'],
    };

    const result = mergeTailedRuns([BASE_RUN], [incoming]);
    expect(result.runs.map((r) => r.trackingId)).toEqual(['trk-new-2', 'trk-old-1']);
    expect(result.newTrackingIds).toEqual(['trk-new-2']);
    expect(result.updatedTrackingIds).toEqual([]);
  });

  it('merges a multi-poll in-progress run across tail polls without duplicating it', () => {
    const initialPartial: JourneyRunSummary = {
      trackingId: 'trk-live-3',
      treeName: 'OrgLogin_EmailDomain',
      principal: 'carol@example.com',
      startTime: '2026-12-08T21:10:00.000Z',
      endTime: '2026-12-08T21:10:02.000Z',
      durationMs: 2000,
      status: 'abandoned',
      lastNodeId: 'n-wait',
      lastNodeDisplayName: 'Push Wait Node',
      transactionIds: ['tx-live-1'],
    };

    const completedDelta: JourneyRunSummary = {
      trackingId: 'trk-live-3',
      treeName: 'OrgLogin_EmailDomain',
      principal: 'carol@example.com',
      startTime: '2026-12-08T21:10:09.000Z',
      endTime: '2026-12-08T21:10:12.500Z',
      durationMs: 3500,
      status: 'success',
      lastNodeId: 'n-done',
      lastNodeDisplayName: 'Success',
      transactionIds: ['tx-live-2'],
    };

    const result = mergeTailedRuns([initialPartial, BASE_RUN], [completedDelta]);
    expect(result.runs).toHaveLength(2);
    expect(result.newTrackingIds).toEqual([]);
    expect(result.updatedTrackingIds).toEqual(['trk-live-3']);

    const merged = result.runs[0]!;
    expect(merged.startTime).toBe('2026-12-08T21:10:00.000Z');
    expect(merged.endTime).toBe('2026-12-08T21:10:12.500Z');
    expect(merged.durationMs).toBe(12500);
    expect(merged.status).toBe('success');
    expect(merged.lastNodeDisplayName).toBe('Success');
    expect(merged.transactionIds).toEqual(['tx-live-1', 'tx-live-2']);
  });
});
