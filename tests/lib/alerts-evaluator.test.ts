import { describe, expect, it } from 'vitest';
import { evaluateAlertRuns } from '@/lib/alerts/evaluator';
import type { JourneyRunSummary } from '@/lib/logs/provider';
import { validateOutboundHttpsUrl } from '@/lib/security/ssrf';

function makeRun(
  trackingId: string,
  status: JourneyRunSummary['status'],
  treeName = 'OrgLogin_EmailDomain',
): JourneyRunSummary {
  return {
    trackingId,
    treeName,
    principal: 'alice@example.com',
    startTime: '2026-12-08T21:00:00.000Z',
    endTime: '2026-12-08T21:00:05.000Z',
    durationMs: 5000,
    status,
    lastNodeId: null,
    lastNodeDisplayName: null,
    transactionIds: [],
  };
}

describe('evaluateAlertRuns', () => {
  it('triggers only when both minRuns and failureRateThresholdPct are met', () => {
    const rule = {
      id: 'rule-1',
      name: 'OrgLogin Spike',
      tenantName: 'openam-chico',
      treeName: 'OrgLogin_EmailDomain',
      windowMinutes: 15,
      failureRateThresholdPct: 40,
      minRuns: 4,
    };

    // Too few runs even at 100% failure
    const tooFew = evaluateAlertRuns(rule, [makeRun('1', 'failure'), makeRun('2', 'failure')]);
    expect(tooFew.triggered).toBe(false);
    expect(tooFew.failureRatePct).toBe(100);

    // Enough runs, threshold breached (2/4 = 50% >= 40%)
    const spike = evaluateAlertRuns(rule, [
      makeRun('1', 'failure'),
      makeRun('2', 'failure'),
      makeRun('3', 'success'),
      makeRun('4', 'success'),
      makeRun('5', 'failure', 'OtherJourney'),
    ]);
    expect(spike.totalRuns).toBe(4);
    expect(spike.failedRuns).toBe(2);
    expect(spike.failureRatePct).toBe(50);
    expect(spike.triggered).toBe(true);
    expect(spike.webhookPayload.sampleFailedTrackingIds).toEqual(['1', '2']);
    expect(spike.webhookPayload.text).toContain('[JourneyTrace Spike Alert]');
  });
});

describe('validateOutboundHttpsUrl SSRF guards', () => {
  it('rejects non-HTTPS, metadata IPs, and private networks while allowing public HTTPS', async () => {
    await expect(validateOutboundHttpsUrl('http://hooks.slack.com/services/abc')).rejects.toThrow();
    await expect(validateOutboundHttpsUrl('https://169.254.169.254/latest')).rejects.toThrow();
    await expect(validateOutboundHttpsUrl('https://localhost/webhook')).rejects.toThrow();
    await expect(
      validateOutboundHttpsUrl('https://internal.webhook.com/hook', {
        resolveAddresses: async () => ['10.0.0.5'],
      }),
    ).rejects.toThrow();

    const valid = await validateOutboundHttpsUrl('https://hooks.slack.com/services/T/B/X', {
      resolveAddresses: async () => ['54.210.1.2'],
    });
    expect(valid.hostname).toBe('hooks.slack.com');
  });
});
