import { describe, expect, it } from 'vitest';
import type { JourneyTrace } from '@/lib/logs/provider';
import {
  buildWorkbenchDeepLinkUrl,
  parseWorkbenchDeepLink,
} from '@/lib/replay/deep-link';
import { buildTicketSummaryMarkdown } from '@/lib/replay/ticket-summary';

describe('deep-link helpers', () => {
  it('parses valid tenant, realm, run, 1-based step, and window preset parameters', () => {
    expect(
      parseWorkbenchDeepLink(
        '?tenant=t-123&realm=bravo&run=75ad9e9e-387072&step=23&window=6h',
      ),
    ).toEqual({
      tenantId: 't-123',
      realm: 'bravo',
      trackingId: '75ad9e9e-387072',
      step: 23,
      preset: '6h',
    });

    // Ignores invalid step / invalid preset
    expect(parseWorkbenchDeepLink('?step=0&window=99d&run=trk-1')).toEqual({
      trackingId: 'trk-1',
    });
  });

  it('builds clean relative and absolute URLs without empty params', () => {
    expect(
      buildWorkbenchDeepLinkUrl('/replay', {
        tenantId: 't-1',
        trackingId: 'trk-9',
        step: 5,
        preset: '15m',
      }),
    ).toBe('/replay?tenant=t-1&run=trk-9&step=5&window=15m');

    expect(
      buildWorkbenchDeepLinkUrl('https://jt.example.com/?old=1', {
        tenantId: 't-2',
        realm: 'bravo',
      }),
    ).toBe('https://jt.example.com/?tenant=t-2&realm=bravo');
  });
});

describe('buildTicketSummaryMarkdown', () => {
  it('formats redacted incident summary with failure, exceptions, MFA, and slowest steps', () => {
    const trace: JourneyTrace = {
      run: {
        trackingId: 'trk-push-deny-1',
        treeName: 'OrgLogin_EmailDomain',
        principal: 'admin@hertz.com',
        startTime: '2026-12-08T21:31:44.163Z',
        endTime: '2026-12-08T21:31:57.275Z',
        durationMs: 13112,
        status: 'failure',
        lastNodeId: 'push-verify',
        lastNodeDisplayName: 'Push Result Verifier',
        transactionIds: ['tx-1'],
      },
      steps: [
        {
          index: 1,
          timestamp: '2026-12-08T21:31:44.163Z',
          durationFromPrevMs: 0,
          nodeId: 'email-1',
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
          timestamp: '2026-12-08T21:31:57.275Z',
          durationFromPrevMs: 6500,
          nodeId: 'push-verify',
          displayName: 'Push Result Verifier',
          nodeType: 'PushResultVerifierNode',
          nodeOutcome: 'FALSE',
          transactionId: 'tx-1',
          loopCount: 1,
          isFailure: true,
          debugLogs: [
            {
              timestamp: '2026-12-08T21:31:57.275Z',
              level: 'ERROR',
              source: 'am-everything',
              transactionId: 'tx-1',
              message: 'Push challenge rejected by user device',
            },
          ],
        },
      ],
      redactedForRole: 'tier2_support',
      queriedDebugSources: ['am-everything'],
    };

    const md = buildTicketSummaryMarkdown({
      tenantName: 'openam-chico',
      realm: 'alpha',
      trace,
      failureTarget: {
        displayName: 'Push Result Verifier',
        nodeType: 'PushResultVerifierNode',
        outcome: 'FALSE',
        stepIndex: 1,
      },
      deepLinkUrl: 'https://jt.example.com/?tenant=t-1&run=trk-push-deny-1&step=2',
    });

    expect(md).toContain('### JourneyTrace Incident Summary — `OrgLogin_EmailDomain`');
    expect(md).toContain('openam-chico (`alpha`)');
    expect(md).toContain('**Status:** `FAILURE`');
    expect(md).toContain('**Step #2:** **Push Result Verifier** (`PushResultVerifierNode`) → outcome `FALSE`');
    expect(md).toContain('Runtime Exceptions (1 across 1 step)');
    expect(md).toContain('MFA Activity');
    expect(md).toContain('PingOne Push');
    expect(md).toContain('Top Latency Contributors');
    expect(md).toContain('https://jt.example.com/?tenant=t-1&run=trk-push-deny-1&step=2');
  });
});
