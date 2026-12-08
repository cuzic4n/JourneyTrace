import { describe, expect, it } from 'vitest';
import type { SafeMfaDevice, UserSnapshot } from '@/lib/aic/users';
import { FixtureLogProvider, getDemoUserSnapshot } from '@/lib/fixtures/fixture-provider';
import type { JourneyTrace, JourneyTraceStep } from '@/lib/logs/provider';
import {
  classifyMfaNodeType,
  classifyMfaStepStatus,
  correlateUserMfaWithTrace,
  deviceMatchKey,
  doesSnapshotMatchTracePrincipal,
} from '@/lib/replay/mfa-correlation';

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

function makeStep(overrides: Partial<JourneyTraceStep> = {}): JourneyTraceStep {
  return {
    index: 1,
    timestamp: '2026-12-08T21:31:50.000Z',
    durationFromPrevMs: 100,
    nodeId: 'node-1',
    displayName: 'Step Node',
    nodeType: 'ScriptedDecisionNode',
    nodeOutcome: 'outcome',
    transactionId: 'tx-1',
    loopCount: 1,
    isFailure: false,
    debugLogs: [],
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
      lastNodeId: '1ffafc50-849e-4514-9aa6-a52490241ab5',
      lastNodeDisplayName: 'Organization Login',
      transactionIds: ['tx-1'],
      ...overrides.run,
    },
    steps: overrides.steps ?? [],
    redactedForRole: overrides.redactedForRole ?? 'iam_engineer',
    queriedDebugSources: overrides.queriedDebugSources ?? ['am-everything'],
  };
}

describe('classifyMfaNodeType', () => {
  it('classifies WebAuthn, Push, OATH, and Bound Device node types accurately', () => {
    expect(classifyMfaNodeType('WebAuthnAuthenticationNode')).toEqual({
      factor: 'webauthn',
      kind: 'auth',
    });
    expect(classifyMfaNodeType('WebAuthnRegistrationNode')).toEqual({
      factor: 'webauthn',
      kind: 'registration',
    });
    expect(classifyMfaNodeType('WebAuthnDeviceStorageNode')).toEqual({
      factor: 'webauthn',
      kind: 'registration',
    });

    expect(classifyMfaNodeType('PushAuthenticationSenderNode')).toEqual({
      factor: 'push',
      kind: 'auth',
    });
    expect(classifyMfaNodeType('PushSenderNode')).toEqual({
      factor: 'push',
      kind: 'auth',
    });
    expect(classifyMfaNodeType('PushWaitNode')).toEqual({
      factor: 'push',
      kind: 'auth',
    });
    expect(classifyMfaNodeType('PushResultVerifierNode')).toEqual({
      factor: 'push',
      kind: 'auth',
    });
    expect(classifyMfaNodeType('PushRegistrationNode')).toEqual({
      factor: 'push',
      kind: 'registration',
    });

    expect(classifyMfaNodeType('OathTokenVerifierNode')).toEqual({
      factor: 'oath',
      kind: 'auth',
    });
    expect(classifyMfaNodeType('OathRegistrationNode')).toEqual({
      factor: 'oath',
      kind: 'registration',
    });

    expect(classifyMfaNodeType('DeviceBindingNode')).toEqual({
      factor: 'bound',
      kind: 'registration',
    });
    expect(classifyMfaNodeType('DeviceSigningVerifierNode')).toEqual({
      factor: 'bound',
      kind: 'auth',
    });

    expect(classifyMfaNodeType('ScriptedDecisionNode')).toBeNull();
    expect(classifyMfaNodeType('IdentifyExistingUserNode')).toBeNull();
    expect(classifyMfaNodeType('')).toBeNull();
  });
});

describe('classifyMfaStepStatus', () => {
  it('classifies failed, succeeded, and neutral step outcomes', () => {
    expect(classifyMfaStepStatus(makeStep({ nodeOutcome: 'FALSE' }))).toBe('failed');
    expect(classifyMfaStepStatus(makeStep({ nodeOutcome: 'timeout' }))).toBe('failed');
    expect(classifyMfaStepStatus(makeStep({ nodeOutcome: 'outcome', isFailure: true }))).toBe(
      'failed',
    );
    expect(classifyMfaStepStatus(makeStep({ nodeOutcome: 'true' }))).toBe('succeeded');
    expect(classifyMfaStepStatus(makeStep({ nodeOutcome: 'sent' }))).toBe('succeeded');
    expect(classifyMfaStepStatus(makeStep({ nodeOutcome: 'waiting' }))).toBe('neutral');
  });
});

describe('doesSnapshotMatchTracePrincipal', () => {
  it('matches case-insensitively across userName, mail, and id', () => {
    const snapshot = makeSnapshot({
      id: 'usr-001',
      userName: 'Alice.Admin',
      mail: 'alice@Example.COM',
    });
    expect(doesSnapshotMatchTracePrincipal(snapshot, 'alice.admin')).toBe(true);
    expect(doesSnapshotMatchTracePrincipal(snapshot, 'ALICE@example.com')).toBe(true);
    expect(doesSnapshotMatchTracePrincipal(snapshot, 'USR-001')).toBe(true);
    expect(doesSnapshotMatchTracePrincipal(snapshot, 'bob@example.com')).toBe(false);
    expect(doesSnapshotMatchTracePrincipal(snapshot, null)).toBe(false);
  });
});

describe('correlateUserMfaWithTrace', () => {
  it('returns no_trace when trace is null and different_user when principal mismatches', () => {
    const snapshot = makeSnapshot();

    const noTrace = correlateUserMfaWithTrace(null, snapshot);
    expect(noTrace.appliesToSnapshot).toBe(false);
    expect(noTrace.mismatchReason).toBe('no_trace');
    expect(noTrace.deviceMatches).toEqual({});

    const otherTrace = makeTrace({
      run: {
        trackingId: 'trk-other',
        treeName: 'OtherJourney',
        principal: 'other@hertz.com',
        startTime: '2026-12-08T21:31:44.163Z',
        endTime: '2026-12-08T21:31:57.275Z',
        durationMs: 1000,
        status: 'success',
        lastNodeId: null,
        lastNodeDisplayName: null,
        transactionIds: [],
      },
      steps: [
        makeStep({
          index: 1,
          nodeType: 'PushResultVerifierNode',
          nodeOutcome: 'true',
        }),
      ],
    });
    const diffUser = correlateUserMfaWithTrace(otherTrace, snapshot);
    expect(diffUser.appliesToSnapshot).toBe(false);
    expect(diffUser.mismatchReason).toBe('different_user');
    expect(diffUser.runPrincipal).toBe('other@hertz.com');
    expect(diffUser.deviceMatches).toEqual({});
  });

  it('matches Tier 1 exact_log UUID in Push Deny scenario and points to failing Step #23', () => {
    const siblingPush: SafeMfaDevice = {
      id: '9999aaaa-7041-4141-bba0-3369e0632f9a',
      factor: 'push',
      deviceName: 'Old Tablet',
      createdAt: '2026-11-01T10:00:00.000Z',
      lastUsedAt: '2026-11-01T10:00:00.000Z',
    };
    const snapshot = makeSnapshot({
      devices: [
        ...makeSnapshot().devices,
        siblingPush,
      ],
    });

    const steps: JourneyTraceStep[] = [];
    for (let i = 1; i <= 20; i += 1) {
      steps.push(makeStep({ index: i, nodeId: `node-${i}`, displayName: `Step ${i}` }));
    }
    steps.push(
      makeStep({
        index: 21,
        nodeId: 'push-send',
        displayName: 'Push Sender',
        nodeType: 'PushAuthenticationSenderNode',
        nodeOutcome: 'sent',
        debugLogs: [
          {
            timestamp: '2026-12-08T21:31:51.000Z',
            level: 'INFO',
            source: 'audit',
            logSource: 'am-everything',
            transactionId: 'tx-1',
            message:
              'Sent push notification to Push Device (3E41C2F8-7041-4141-BBA0-3369E0632F9A)',
          },
        ],
      }),
    );
    steps.push(
      makeStep({
        index: 22,
        nodeId: 'push-wait',
        displayName: 'Push Wait',
        nodeType: 'PushWaitNode',
        nodeOutcome: 'done',
      }),
    );
    steps.push(
      makeStep({
        index: 23,
        nodeId: 'push-verify',
        displayName: 'Push Result Verifier Node',
        nodeType: 'PushResultVerifierNode',
        nodeOutcome: 'FALSE',
        isFailure: true,
      }),
    );

    const trace = makeTrace({ steps });
    const result = correlateUserMfaWithTrace(trace, snapshot);

    expect(result.appliesToSnapshot).toBe(true);
    expect(result.mfaSteps).toHaveLength(3);
    expect(result.missingFactors).toEqual([]);

    const matchedPush = result.deviceMatches['push:3e41c2f8-7041-4141-bba0-3369e0632f9a'];
    expect(matchedPush).toEqual({
      confidence: 'exact_log',
      action: 'failed',
      badgeLabel: 'Failed in this run',
      detail: 'Device ID in Step #21 · failed at Step #23',
      stepArrayIndex: 22,
      stepNumber: 23,
      stepDisplayName: 'Push Result Verifier Node',
      ambiguousMultipleDevices: true,
    });

    // Passkey and sibling tablet should remain unhighlighted
    expect(
      result.deviceMatches['webauthn:321fa05c-6c37-4c8f-a7d6-cbb70fddeeb4'],
    ).toBeUndefined();
    expect(result.deviceMatches[deviceMatchKey(siblingPush)]).toBeUndefined();
  });

  it('matches Tier 1 exact_log from rawPayload JSON when omitted from log message', () => {
    const snapshot = makeSnapshot();
    const trace = makeTrace({
      run: {
        trackingId: 'trk-raw',
        treeName: 'OrgLogin_EmailDomain',
        principal: 'admin@hertz.com',
        startTime: '2026-12-08T21:20:45.000Z',
        endTime: '2026-12-08T21:21:23.000Z',
        durationMs: 38000,
        status: 'success',
        lastNodeId: null,
        lastNodeDisplayName: 'Success',
        transactionIds: ['tx-1'],
      },
      steps: [
        makeStep({
          index: 10,
          displayName: 'WebAuthn Auth',
          nodeType: 'WebAuthnAuthenticationNode',
          nodeOutcome: 'success',
          debugLogs: [
            {
              timestamp: '2026-12-08T21:21:00.000Z',
              level: 'DEBUG',
              source: 'am-core',
              transactionId: 'tx-1',
              message: 'WebAuthn assertion succeeded',
              rawPayload: {
                credentialId: '321fa05c-6c37-4c8f-a7d6-cbb70fddeeb4',
              },
            },
          ],
        }),
      ],
    });

    const result = correlateUserMfaWithTrace(trace, snapshot);
    expect(result.deviceMatches['webauthn:321fa05c-6c37-4c8f-a7d6-cbb70fddeeb4']).toMatchObject({
      confidence: 'exact_log',
      action: 'used',
      badgeLabel: 'Used in this run',
      stepArrayIndex: 0,
      stepNumber: 10,
    });
  });

  it('matches Tier 2 timestamp_factor on lastUsedAt and registration createdAt without highlighting sibling', () => {
    const olderKey: SafeMfaDevice = {
      id: 'aaaa1111-6c37-4c8f-a7d6-cbb70fddeeb4',
      factor: 'webauthn',
      deviceName: 'Backup Key',
      createdAt: '2026-10-01T10:00:00.000Z',
      lastUsedAt: '2026-10-05T10:00:00.000Z',
    };
    const snapshot = makeSnapshot({
      devices: [...makeSnapshot().devices, olderKey],
    });

    const authTrace = makeTrace({
      run: {
        trackingId: 'trk-ts-auth',
        treeName: 'OrgLogin_EmailDomain',
        principal: 'admin@hertz.com',
        startTime: '2026-12-08T21:20:45.000Z',
        endTime: '2026-12-08T21:20:55.000Z',
        durationMs: 10000,
        status: 'success',
        lastNodeId: null,
        lastNodeDisplayName: 'Success',
        transactionIds: ['tx-1'],
      },
      steps: [
        makeStep({
          index: 8,
          displayName: 'Passkey Verify',
          nodeType: 'WebAuthnAuthenticationNode',
          nodeOutcome: 'true',
        }),
      ],
    });

    // Security Key lastUsedAt is 21:21:00Z -> within +10s of 21:20:55Z endTime
    const authRes = correlateUserMfaWithTrace(authTrace, snapshot);
    expect(authRes.deviceMatches['webauthn:321fa05c-6c37-4c8f-a7d6-cbb70fddeeb4']).toMatchObject({
      confidence: 'timestamp_factor',
      action: 'used',
      badgeLabel: 'Used in this run',
      stepArrayIndex: 0,
      stepNumber: 8,
    });
    expect(authRes.deviceMatches[deviceMatchKey(olderKey)]).toBeUndefined();

    // Registration timestamp check
    const regTrace = makeTrace({
      run: {
        trackingId: 'trk-ts-reg',
        treeName: 'OrgLogin_EmailDomain',
        principal: 'admin@hertz.com',
        startTime: '2026-12-08T21:18:50.000Z',
        endTime: '2026-12-08T21:19:15.000Z',
        durationMs: 25000,
        status: 'success',
        lastNodeId: null,
        lastNodeDisplayName: 'Success',
        transactionIds: ['tx-1'],
      },
      steps: [
        makeStep({
          index: 5,
          displayName: 'Register Security Key',
          nodeType: 'WebAuthnRegistrationNode',
          nodeOutcome: 'outcome',
        }),
      ],
    });
    const regRes = correlateUserMfaWithTrace(regTrace, snapshot);
    expect(regRes.deviceMatches['webauthn:321fa05c-6c37-4c8f-a7d6-cbb70fddeeb4']).toMatchObject({
      confidence: 'timestamp_factor',
      action: 'registered',
      badgeLabel: 'Registered in this run',
      stepNumber: 5,
    });
    expect(regRes.deviceMatches[deviceMatchKey(olderKey)]).toBeUndefined();
  });

  it('falls back to Tier 3 factor_only for historical runs, distinguishing single vs multiple devices', () => {
    const snapshot = makeSnapshot();

    // Single push device, historical run hours earlier where lastUsedAt was overwritten later
    const singleFactorTrace = makeTrace({
      run: {
        trackingId: 'trk-hist-1',
        treeName: 'OrgLogin_EmailDomain',
        principal: 'admin@hertz.com',
        startTime: '2026-12-08T15:00:00.000Z',
        endTime: '2026-12-08T15:00:15.000Z',
        durationMs: 15000,
        status: 'failure',
        lastNodeId: null,
        lastNodeDisplayName: 'Failure',
        transactionIds: ['tx-1'],
      },
      steps: [
        makeStep({
          index: 12,
          displayName: 'Push Result Verifier',
          nodeType: 'PushResultVerifierNode',
          nodeOutcome: 'FALSE',
        }),
      ],
    });
    const singleRes = correlateUserMfaWithTrace(singleFactorTrace, snapshot);
    expect(singleRes.deviceMatches['push:3e41c2f8-7041-4141-bba0-3369e0632f9a']).toMatchObject({
      confidence: 'factor_only',
      action: 'failed',
      badgeLabel: 'Factor failed in run',
      detail: 'Only enrolled device for this factor · Step #12',
      ambiguousMultipleDevices: false,
    });

    // Two push devices, historical run without device ID in logs
    const secondPush: SafeMfaDevice = {
      id: 'bbbb2222-7041-4141-bba0-3369e0632f9a',
      factor: 'push',
      deviceName: 'Work Phone',
      createdAt: '2026-12-01T10:00:00.000Z',
      lastUsedAt: '2026-12-08T19:00:00.000Z',
    };
    const multiSnapshot = makeSnapshot({
      devices: [...snapshot.devices, secondPush],
    });
    const multiRes = correlateUserMfaWithTrace(singleFactorTrace, multiSnapshot);
    expect(multiRes.deviceMatches['push:3e41c2f8-7041-4141-bba0-3369e0632f9a']).toMatchObject({
      confidence: 'factor_only',
      action: 'failed',
      badgeLabel: 'Factor failed in run',
      detail: 'Factor matched (multiple devices — device ID not in logs)',
      ambiguousMultipleDevices: true,
    });
    expect(multiRes.deviceMatches[deviceMatchKey(secondPush)]).toMatchObject({
      confidence: 'factor_only',
      ambiguousMultipleDevices: true,
    });
  });

  it('detects missing enrollment when the journey executes an MFA factor with 0 enrolled devices', () => {
    const snapshot = makeSnapshot(); // has webauthn and push, 0 oath devices
    const trace = makeTrace({
      steps: [
        makeStep({
          index: 14,
          displayName: 'Verify TOTP Code',
          nodeType: 'OathTokenVerifierNode',
          nodeOutcome: 'not_registered',
        }),
      ],
    });

    const result = correlateUserMfaWithTrace(trace, snapshot);
    expect(result.missingFactors).toEqual([
      {
        factor: 'oath',
        stepArrayIndex: 0,
        stepNumber: 14,
        displayName: 'Verify TOTP Code',
        nodeOutcome: 'not_registered',
      },
    ]);
    expect(result.deviceMatches).toEqual({});
  });

  it('correlates Demo Sandbox passkey run with webauthn-alice-001 at Tier 1 exact_log', async () => {
    const provider = new FixtureLogProvider();
    const trace = await provider.getRunTrace({
      trackingId: 'trk-demo-passkey-success-003',
      role: 'iam_engineer',
    });
    const snapshot = getDemoUserSnapshot('alice');
    expect(snapshot).not.toBeNull();

    const result = correlateUserMfaWithTrace(trace, snapshot!);
    expect(result.appliesToSnapshot).toBe(true);
    expect(result.deviceMatches['webauthn:webauthn-alice-001']).toMatchObject({
      confidence: 'exact_log',
      action: 'used',
      badgeLabel: 'Used in this run',
    });
    expect(Object.keys(result.deviceMatches)).toEqual(['webauthn:webauthn-alice-001']);
  });
});
