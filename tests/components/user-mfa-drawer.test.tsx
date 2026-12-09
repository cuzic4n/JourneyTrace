import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { UserMfaSnapshotView } from '@/components/replay/UserMfaDrawer';
import type { UserSnapshot } from '@/lib/aic/users';
import type { JourneyTrace } from '@/lib/logs/provider';

function makeSnapshot(overrides: Partial<UserSnapshot> = {}): UserSnapshot {
  return {
    id: 'adc0c808-d62d-4039-8cc5-be82ac63c8b4',
    userName: 'admin@hertz.com',
    mail: 'admin@hertz.com',
    accountStatus: 'active',
    isLocked: false,
    isExpired: false,
    lockoutUntil: null,
    accountExpiresAt: null,
    fetchedAt: '2026-12-08T22:00:00.000Z',
    devices: [
      {
        id: '321fa05c-6c37-4c8f-a7d6-cbb70fddeeb4',
        factor: 'webauthn',
        deviceName: 'New Security Key',
        createdAt: '2026-12-08T21:19:00.000Z',
        lastUsedAt: '2026-12-08T21:21:00.000Z',
      },
      {
        id: '3e41c2f8-7041-4141-bba0-3369e0632f9a',
        factor: 'push',
        deviceName: 'Push Device',
        createdAt: '2026-12-08T21:31:00.000Z',
        lastUsedAt: '2026-12-08T21:31:00.000Z',
      },
    ],
    ...overrides,
  };
}

function makeTrace(overrides: Partial<JourneyTrace> = {}): JourneyTrace {
  return {
    run: {
      trackingId: '75ad9e9e-4040-4c6f-a3be-c7d6f53fb9c8-387072',
      treeName: 'OrgLogin_EmailDomain',
      principal: 'admin@hertz.com',
      startTime: '2026-12-08T21:31:44.163Z',
      endTime: '2026-12-08T21:31:57.275Z',
      durationMs: 13112,
      status: 'failure',
      lastNodeId: 'node-push-verifier',
      lastNodeDisplayName: 'Push Result Verifier Node',
      transactionIds: ['tx-1'],
      ...overrides.run,
    },
    steps: overrides.steps ?? [],
    redactedForRole: overrides.redactedForRole ?? 'iam_engineer',
    queriedDebugSources: overrides.queriedDebugSources ?? ['am-everything'],
  };
}

describe('UserMfaSnapshotView', () => {
  it('renders MFA Activity in Current Run, step jump link, and Failed in this run row badge', () => {
    const trace = makeTrace({
      steps: [
        {
          index: 21,
          timestamp: '2026-12-08T21:31:50.000Z',
          durationFromPrevMs: 100,
          nodeId: 'push-send',
          displayName: 'Push Sender',
          nodeType: 'PushAuthenticationSenderNode',
          nodeOutcome: 'sent',
          transactionId: 'tx-1',
          loopCount: 1,
          isFailure: false,
          debugLogs: [
            {
              timestamp: '2026-12-08T21:31:50.000Z',
              level: 'INFO',
              source: 'audit',
              logSource: 'am-everything',
              transactionId: 'tx-1',
              message: 'Dispatched push to 3e41c2f8-7041-4141-bba0-3369e0632f9a',
            },
          ],
        },
        {
          index: 23,
          timestamp: '2026-12-08T21:31:55.000Z',
          durationFromPrevMs: 5000,
          nodeId: 'push-verify',
          displayName: 'Push Result Verifier Node',
          nodeType: 'PushResultVerifierNode',
          nodeOutcome: 'FALSE',
          transactionId: 'tx-1',
          loopCount: 1,
          isFailure: true,
          debugLogs: [],
        },
      ],
    });

    const html = renderToStaticMarkup(
      <UserMfaSnapshotView
        snapshot={makeSnapshot()}
        trace={trace}
        onJumpToStep={vi.fn()}
      />,
    );

    expect(html).toContain('MFA Activity in Current Run');
    expect(html).toContain('Push Result Verifier Node');
    expect(html).toContain('FALSE');
    expect(html).toContain('Step #23');
    expect(html).toContain('Failed in this run');
    expect(html).toContain('Device ID in Step #21 · failed at Step #23');
    // Matched Push Device should be reordered before New Security Key
    expect(html.indexOf('Push Device')).toBeLessThan(html.indexOf('New Security Key'));
  });

  it('renders Used in this run badge for timestamp-matched authentication runs', () => {
    const trace = makeTrace({
      run: {
        trackingId: 'trk-passkey-ok',
        treeName: 'OrgLogin_EmailDomain',
        principal: 'admin@hertz.com',
        startTime: '2026-12-08T21:20:45.000Z',
        endTime: '2026-12-08T21:21:05.000Z',
        durationMs: 20000,
        status: 'success',
        lastNodeId: null,
        lastNodeDisplayName: 'Success',
        transactionIds: ['tx-1'],
      },
      steps: [
        {
          index: 9,
          timestamp: '2026-12-08T21:21:00.000Z',
          durationFromPrevMs: 1200,
          nodeId: 'webauthn-auth',
          displayName: 'WebAuthn Passkey',
          nodeType: 'WebAuthnAuthenticationNode',
          nodeOutcome: 'true',
          transactionId: 'tx-1',
          loopCount: 1,
          isFailure: false,
          debugLogs: [],
        },
      ],
    });

    const html = renderToStaticMarkup(
      <UserMfaSnapshotView snapshot={makeSnapshot()} trace={trace} />,
    );

    expect(html).toContain('Used in this run');
    expect(html).toContain('Last-used timestamp matches run · Step #9');
  });

  it('renders an enrollment mismatch alert when the journey tries an MFA factor with 0 enrolled devices', () => {
    const trace = makeTrace({
      steps: [
        {
          index: 14,
          timestamp: '2026-12-08T21:31:50.000Z',
          durationFromPrevMs: 50,
          nodeId: 'oath-verify',
          displayName: 'Verify TOTP',
          nodeType: 'OathTokenVerifierNode',
          nodeOutcome: 'not_registered',
          transactionId: 'tx-1',
          loopCount: 1,
          isFailure: false,
          debugLogs: [],
        },
      ],
    });

    const html = renderToStaticMarkup(
      <UserMfaSnapshotView snapshot={makeSnapshot()} trace={trace} />,
    );

    expect(html).toContain('Enrollment mismatch:');
    expect(html).toContain('OATH TOTP');
    expect(html).toContain('Step #14');
    expect(html).toContain('0 OATH TOTP devices enrolled');
  });

  it('hides run correlation and shows a notice when inspecting a different user than trace principal', () => {
    const trace = makeTrace({
      run: {
        trackingId: 'trk-other',
        treeName: 'OrgLogin_EmailDomain',
        principal: 'other.user@hertz.com',
        startTime: '2026-12-08T21:31:44.163Z',
        endTime: '2026-12-08T21:31:57.275Z',
        durationMs: 13112,
        status: 'failure',
        lastNodeId: null,
        lastNodeDisplayName: null,
        transactionIds: [],
      },
      steps: [
        {
          index: 5,
          timestamp: '2026-12-08T21:31:50.000Z',
          durationFromPrevMs: 50,
          nodeId: 'push-verify',
          displayName: 'Push Result Verifier Node',
          nodeType: 'PushResultVerifierNode',
          nodeOutcome: 'FALSE',
          transactionId: 'tx-1',
          loopCount: 1,
          isFailure: true,
          debugLogs: [],
        },
      ],
    });

    const html = renderToStaticMarkup(
      <UserMfaSnapshotView snapshot={makeSnapshot()} trace={trace} />,
    );

    expect(html).toContain('journey run correlation is hidden because the active trace belongs to');
    expect(html).toContain('other.user@hertz.com');
    expect(html).not.toContain('MFA Activity in Current Run');
    expect(html).not.toContain('Failed in this run');
  });

  it('renders Directory Context (Read-Only) section when organizations, roles, groups, profile attributes, and session count exist', () => {
    const html = renderToStaticMarkup(
      <UserMfaSnapshotView
        snapshot={makeSnapshot({
          displayName: 'Admin User',
          organizations: [{ id: 'org-1', name: 'Hertz Corp' }],
          roles: [{ id: 'role-1', name: 'IAM Admin' }],
          groups: [{ id: 'grp-1', name: 'Passkey Pilot' }],
          profileAttributes: { department: 'Platform Security', city: 'Austin' },
          activeSessionCount: 3,
        })}
      />,
    );

    expect(html).toContain('Directory Context (Read-Only)');
    expect(html).toContain('Active AM Sessions: 3');
    expect(html).toContain('Hertz Corp');
    expect(html).toContain('IAM Admin');
    expect(html).toContain('Passkey Pilot');
    expect(html).toContain('Platform Security');
  });
});
