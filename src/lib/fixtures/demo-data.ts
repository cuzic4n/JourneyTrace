import type { DecodedScript, JourneyBundle } from '@/lib/aic/journeys';
import type { UserSnapshot } from '@/lib/aic/users';
import {
  AIC_FAILURE_NODE_ID,
  AIC_SUCCESS_NODE_ID,
  DEMO_SCHEDULE_STATUS,
  DEMO_TENANT_ID,
} from '@/lib/aic/constants';
import type { RawAicLogEvent } from '@/lib/logs/correlator';
import { DEFAULT_DEBUG_LOG_SOURCES } from '@/lib/logs/sources';
import type { SafeTenant } from '@/lib/tenants/repository';

export { DEMO_SCHEDULE_STATUS, DEMO_TENANT_ID };
export const COMPLEX_LOGIN_TREE_NAME = 'ComplexLoginJourney';
export const MFA_CHOOSER_TREE_NAME = 'MFA_Chooser_SubTree';

export const DEMO_SAFE_TENANT: SafeTenant = {
  id: DEMO_TENANT_ID,
  name: 'Demo Sandbox (Synthetic)',
  fqdn: 'demo-sandbox.forgeblocks.local',
  realm: 'alpha',
  serviceAccountId: 'sa-demo-sandbox',
  hasServiceAccountJwk: false,
  logApiKey: 'demo-log-key',
  hasLogApiSecret: false,
  managedUserObject: 'alpha_user',
  usernameAttribute: 'userName',
  emailAttribute: 'mail',
  isActive: true,
  schedule: null,
  logSources: [...DEFAULT_DEBUG_LOG_SOURCES],
  createdBy: null,
  createdAt: new Date('2026-12-07T00:00:00.000Z'),
  updatedAt: new Date('2026-12-07T00:00:00.000Z'),
  isDemo: true,
};

export const DEMO_ALICE_USER = {
  id: 'usr-alice-001',
  userName: 'alice',
  mail: 'alice@example.com',
} as const;

export const CHECK_DEVICE_RISK_SCRIPT_ID = 'script-check-device-risk';

// Line 18 intentionally accesses `deviceProfile.trustScore` without a null guard to match
// Run 1's `in <eval> at line number 18` TypeError exception trace.
export const CHECK_DEVICE_RISK_SOURCE = [
  '/*',
  ' * PingOne AIC ScriptedDecisionNode: CheckDeviceRiskAndRoute',
  ' * Evaluates device trust score & geo risk from nodeState before routing to MFA.',
  ' */',
  'var logger = org.forgerock.openam.scripting.api.ScriptLogger.getLogger("CheckDeviceRiskAndRoute");',
  'var RiskOutcome = {',
  '  LOW_RISK: "low_risk",',
  '  STEP_UP_MFA: "step_up_mfa",',
  '  ERROR: "error"',
  '};',
  '',
  'function evaluateRisk() {',
  '  var username = nodeState.get("username");',
  '  var deviceProfile = nodeState.get("deviceProfile");',
  '  var ipReputation = nodeState.get("ipReputation") || "unknown";',
  '',
  '  // BUG: Missing null check when incognito or private session omits deviceProfile',
  '  var trustScore = deviceProfile.trustScore;',
  '  logger.message("Device risk score for " + username + ": " + trustScore + " (" + ipReputation + ")");',
  '',
  '  if (trustScore >= 85 && ipReputation === "clean") {',
  '    return RiskOutcome.LOW_RISK;',
  '  }',
  '  return RiskOutcome.STEP_UP_MFA;',
  '}',
  '',
  'try {',
  '  outcome = evaluateRisk();',
  '} catch (err) {',
  '  logger.error("CheckDeviceRiskAndRoute exception: " + err);',
  '  outcome = RiskOutcome.ERROR;',
  '}',
].join('\n');

const CHECK_DEVICE_RISK_DECODED: DecodedScript = {
  id: CHECK_DEVICE_RISK_SCRIPT_ID,
  name: 'CheckDeviceRiskAndRoute',
  language: 'JAVASCRIPT',
  context: 'AUTHENTICATION_TREE_DECISION_NODE',
  description: 'Evaluates device trust score and routes to low-risk bypass or step-up MFA.',
  script: CHECK_DEVICE_RISK_SOURCE,
};

const MFA_CHOOSER_BUNDLE: JourneyBundle = {
  treeName: MFA_CHOOSER_TREE_NAME,
  realm: 'alpha',
  rev: '7',
  syncedAt: '2026-12-07T08:00:00.000Z',
  treeJson: {
    _id: MFA_CHOOSER_TREE_NAME,
    _rev: '7',
    entryNodeId: 'node-mfa-choice',
    description: 'Allows the user to select WebAuthn passkey, PingOne Push, or OATH TOTP.',
    nodes: {
      'node-mfa-choice': {
        displayName: 'Select MFA Method',
        nodeType: 'ChoiceCollectorNode',
        x: 240,
        y: 220,
        connections: {
          'Passkey (WebAuthn)': 'node-mfa-webauthn',
          'PingOne Push': 'node-mfa-push-sender',
          'Authenticator App (OATH)': 'node-mfa-oath',
        },
      },
      'node-mfa-webauthn': {
        displayName: 'WebAuthn Passkey Auth',
        nodeType: 'WebAuthnAuthenticationNode',
        x: 560,
        y: 60,
        connections: {
          success: AIC_SUCCESS_NODE_ID,
          failure: AIC_FAILURE_NODE_ID,
          unsupported: 'node-mfa-choice',
          error: AIC_FAILURE_NODE_ID,
        },
      },
      'node-mfa-push-sender': {
        displayName: 'Send Push Notification',
        nodeType: 'PushSenderNode',
        x: 560,
        y: 230,
        connections: {
          sent: 'node-mfa-push-wait',
          error: AIC_FAILURE_NODE_ID,
        },
      },
      'node-mfa-push-wait': {
        displayName: 'Wait for Push Approval',
        nodeType: 'PollingWaitNode',
        x: 860,
        y: 230,
        connections: {
          WAITING: 'node-mfa-push-wait',
          DONE: AIC_SUCCESS_NODE_ID,
          EXPIRED: AIC_FAILURE_NODE_ID,
        },
      },
      'node-mfa-oath': {
        displayName: 'Verify OATH OTP',
        nodeType: 'OathTokenVerifierNode',
        x: 560,
        y: 400,
        connections: {
          true: AIC_SUCCESS_NODE_ID,
          false: AIC_FAILURE_NODE_ID,
        },
      },
    },
    staticNodes: {
      startNode: { x: 40, y: 240 },
      [AIC_SUCCESS_NODE_ID]: { x: 1180, y: 120 },
      [AIC_FAILURE_NODE_ID]: { x: 1180, y: 360 },
    },
  },
  nodesJson: {
    'node-mfa-choice': {
      _id: 'node-mfa-choice',
      _type: { _id: 'ChoiceCollectorNode', name: 'Choice Collector', collection: true },
      nodeType: 'ChoiceCollectorNode',
      prompt: 'Choose your verification method',
      choices: ['Passkey (WebAuthn)', 'PingOne Push', 'Authenticator App (OATH)'],
      defaultChoice: 'Passkey (WebAuthn)',
    },
    'node-mfa-webauthn': {
      _id: 'node-mfa-webauthn',
      _type: {
        _id: 'WebAuthnAuthenticationNode',
        name: 'WebAuthn Authentication Node',
        collection: true,
      },
      nodeType: 'WebAuthnAuthenticationNode',
      userVerificationRequirement: 'PREFERRED',
      timeout: 60,
      asymmetricEncryptionAlgorithm: ['ES256', 'RS256'],
      isRecoveryCodeAllowed: false,
    },
    'node-mfa-push-sender': {
      _id: 'node-mfa-push-sender',
      _type: { _id: 'PushSenderNode', name: 'MFA Push Sender', collection: true },
      nodeType: 'PushSenderNode',
      contextMessage: 'Confirm sign-in to PingOne AIC',
      ttl: 120,
    },
    'node-mfa-push-wait': {
      _id: 'node-mfa-push-wait',
      _type: { _id: 'PollingWaitNode', name: 'Polling Wait Node', collection: true },
      nodeType: 'PollingWaitNode',
      waitingMessage: { en: 'Waiting for push approval on your mobile device...' },
      secondsToWait: 15,
      spamDetectionEnabled: false,
    },
    'node-mfa-oath': {
      _id: 'node-mfa-oath',
      _type: { _id: 'OathTokenVerifierNode', name: 'OATH Token Verifier', collection: true },
      nodeType: 'OathTokenVerifierNode',
      totpTimeStepInterval: 30,
      totpTimeStepsInWindow: 2,
      minSharedSecretLength: 16,
    },
  },
  scriptsJson: {},
  nestedTrees: {},
};

const COMPLEX_LOGIN_BUNDLE: JourneyBundle = {
  treeName: COMPLEX_LOGIN_TREE_NAME,
  realm: 'alpha',
  rev: '12',
  syncedAt: '2026-12-07T08:00:00.000Z',
  treeJson: {
    _id: COMPLEX_LOGIN_TREE_NAME,
    _rev: '12',
    identityResource: 'managed/alpha_user',
    entryNodeId: 'node-page-login',
    description:
      'Adaptive login journey with PageNode, DataStore verification, scripted device risk evaluation, and nested MFA chooser.',
    nodes: {
      'node-page-login': {
        displayName: 'Username & Password',
        nodeType: 'PageNode',
        x: 260,
        y: 180,
        connections: {
          outcome: 'node-datastore-auth',
        },
      },
      'node-datastore-auth': {
        displayName: 'Data Store Decision',
        nodeType: 'DataStoreDecisionNode',
        x: 540,
        y: 180,
        connections: {
          true: 'node-script-device-risk',
          false: AIC_FAILURE_NODE_ID,
        },
      },
      'node-script-device-risk': {
        displayName: 'CheckDeviceRiskAndRoute',
        nodeType: 'ScriptedDecisionNode',
        x: 820,
        y: 180,
        connections: {
          low_risk: AIC_SUCCESS_NODE_ID,
          step_up_mfa: 'node-inner-mfa-chooser',
          error: AIC_FAILURE_NODE_ID,
        },
      },
      'node-inner-mfa-chooser': {
        displayName: 'MFA Chooser SubTree',
        nodeType: 'InnerTreeEvaluatorNode',
        x: 1120,
        y: 220,
        connections: {
          true: AIC_SUCCESS_NODE_ID,
          false: AIC_FAILURE_NODE_ID,
        },
      },
    },
    staticNodes: {
      startNode: { x: 40, y: 200 },
      [AIC_SUCCESS_NODE_ID]: { x: 1420, y: 100 },
      [AIC_FAILURE_NODE_ID]: { x: 1420, y: 340 },
    },
  },
  nodesJson: {
    'node-page-login': {
      _id: 'node-page-login',
      _type: { _id: 'PageNode', name: 'Page Node', collection: true },
      nodeType: 'PageNode',
      pageHeader: { en: 'Sign in' },
      nodes: [
        {
          _id: 'node-child-username',
          nodeType: 'ValidatedUsernameNode',
          displayName: 'Platform Username',
        },
        {
          _id: 'node-child-password',
          nodeType: 'ValidatedPasswordNode',
          displayName: 'Platform Password',
        },
      ],
    },
    'node-child-username': {
      _id: 'node-child-username',
      _type: { _id: 'ValidatedUsernameNode', name: 'Platform Username', collection: true },
      nodeType: 'ValidatedUsernameNode',
      usernameAttribute: 'userName',
      validateInput: false,
    },
    'node-child-password': {
      _id: 'node-child-password',
      _type: { _id: 'ValidatedPasswordNode', name: 'Platform Password', collection: true },
      nodeType: 'ValidatedPasswordNode',
      passwordAttribute: 'password',
      validateInput: false,
    },
    'node-datastore-auth': {
      _id: 'node-datastore-auth',
      _type: { _id: 'DataStoreDecisionNode', name: 'Data Store Decision', collection: true },
      nodeType: 'DataStoreDecisionNode',
    },
    'node-script-device-risk': {
      _id: 'node-script-device-risk',
      _type: { _id: 'ScriptedDecisionNode', name: 'Scripted Decision', collection: true },
      nodeType: 'ScriptedDecisionNode',
      script: CHECK_DEVICE_RISK_SCRIPT_ID,
      outcomes: ['low_risk', 'step_up_mfa', 'error'],
      inputs: ['*'],
      outputs: ['*'],
    },
    'node-inner-mfa-chooser': {
      _id: 'node-inner-mfa-chooser',
      _type: { _id: 'InnerTreeEvaluatorNode', name: 'Inner Tree Evaluator', collection: true },
      nodeType: 'InnerTreeEvaluatorNode',
      tree: MFA_CHOOSER_TREE_NAME,
    },
  },
  scriptsJson: {
    [CHECK_DEVICE_RISK_SCRIPT_ID]: CHECK_DEVICE_RISK_DECODED,
  },
  nestedTrees: {
    [MFA_CHOOSER_TREE_NAME]: MFA_CHOOSER_BUNDLE,
  },
};

const DEMO_JOURNEY_MAP: Record<string, JourneyBundle> = {
  [COMPLEX_LOGIN_TREE_NAME]: COMPLEX_LOGIN_BUNDLE,
  [MFA_CHOOSER_TREE_NAME]: MFA_CHOOSER_BUNDLE,
};

const DEMO_ANCHOR_TTL_MS = 5 * 60 * 1000;
let cachedAnchorMs: number | null = null;

/**
 * Anchors synthetic demo timestamps within the last hour (refreshing at most every 5 minutes)
 * so `1h`/`24h` searches always include all 3 runs while staying deterministic across
 * back-to-back search and trace lookups.
 */
export function resolveDemoAnchorMs(): number {
  const now = Date.now();
  if (cachedAnchorMs === null || Math.abs(now - cachedAnchorMs) > DEMO_ANCHOR_TTL_MS) {
    cachedAnchorMs = now;
  }
  return cachedAnchorMs;
}

/** Returns the unredacted synthetic `JourneyBundle` for a known demo tree name, or `null`. */
export function getRawDemoJourneyBundle(treeName: string): JourneyBundle | null {
  return DEMO_JOURNEY_MAP[treeName] ?? null;
}

/** Builds Alice's synthetic ephemeral user account and sanitized 2FA device snapshot. */
export function buildDemoUserSnapshot(nowMs: number = resolveDemoAnchorMs()): UserSnapshot {
  const passkeyLastUsedMs = nowMs - 47 * 60_000 + 6500;
  const stalePushLastUsedMs = nowMs - 420 * 24 * 60 * 60 * 1000;

  return {
    id: DEMO_ALICE_USER.id,
    userName: DEMO_ALICE_USER.userName,
    mail: DEMO_ALICE_USER.mail,
    displayName: 'Alice Mercer',
    accountStatus: 'active',
    isLocked: false,
    isExpired: false,
    lockoutUntil: null,
    accountExpiresAt: null,
    fetchedAt: new Date().toISOString(),
    organizations: [
      { id: 'org-acme-corp', name: 'Acme Corp' },
      { id: 'org-iam-engineering', name: 'IAM Engineering' },
    ],
    roles: [
      { id: 'role-employee', name: 'Employee' },
      { id: 'role-mfa-enrolled', name: 'MFA Enrolled' },
    ],
    groups: [{ id: 'grp-okta-migration', name: 'Passkey Pilot Users' }],
    profileAttributes: {
      department: 'Identity & Access Management',
      title: 'Staff IAM Engineer',
      city: 'San Francisco',
    },
    activeSessionCount: 2,
    devices: [
      {
        id: 'webauthn-alice-001',
        factor: 'webauthn',
        deviceName: 'MacBook Pro Touch ID',
        createdAt: '2026-08-14T16:20:00.000Z',
        lastUsedAt: new Date(passkeyLastUsedMs).toISOString(),
      },
      {
        id: 'oath-alice-001',
        factor: 'oath',
        deviceName: 'Authenticator App (TOTP)',
        createdAt: '2025-11-03T09:15:00.000Z',
        lastUsedAt: '2026-10-19T14:05:00.000Z',
      },
      {
        id: 'push-alice-001',
        factor: 'push',
        deviceName: 'iPhone 12 Mini (Legacy Push)',
        createdAt: '2024-05-11T12:00:00.000Z',
        lastUsedAt: new Date(stalePushLastUsedMs).toISOString(),
      },
    ],
  };
}

function iso(ms: number): string {
  return new Date(ms).toISOString();
}

function makeAuthEvent(params: {
  id: string;
  timestampMs: number;
  eventName: 'AM-TREE-LOGIN-STARTED' | 'AM-NODE-LOGIN-COMPLETED' | 'AM-TREE-LOGIN-COMPLETED';
  transactionId: string;
  trackingId: string;
  principal?: string;
  treeName: string;
  nodeId?: string;
  displayName?: string;
  nodeType?: string;
  nodeOutcome?: string;
  result?: string;
}): RawAicLogEvent {
  const ts = iso(params.timestampMs);
  return {
    timestamp: ts,
    source: 'am-authentication',
    payload: {
      _id: params.id,
      timestamp: ts,
      eventName: params.eventName,
      transactionId: params.transactionId,
      trackingIds: [params.trackingId],
      ...(params.principal ? { principal: [params.principal] } : {}),
      ...(params.result ? { result: params.result } : {}),
      entries: [
        {
          moduleId: params.nodeType ?? params.treeName,
          info: {
            treeName: params.treeName,
            ...(params.nodeId ? { nodeId: params.nodeId } : {}),
            ...(params.displayName ? { displayName: params.displayName } : {}),
            ...(params.nodeType ? { nodeType: params.nodeType } : {}),
            ...(params.nodeOutcome !== undefined ? { nodeOutcome: params.nodeOutcome } : {}),
          },
        },
      ],
    },
  };
}

/**
 * Generates the raw `am-authentication` and `am-everything` synthetic event dataset for
 * the 3 demo runs on `ComplexLoginJourney` (script failure, push timeout, passkey success).
 */
export function getDemoRawLogDataset(anchorMs: number = resolveDemoAnchorMs()): {
  authEvents: RawAicLogEvent[];
  debugEvents: RawAicLogEvent[];
} {
  // Run 1: ScriptedDecisionNode failure (-8m)
  const r1 = anchorMs - 8 * 60_000;
  // Run 2: Abandoned Push MFA timeout inside MFA_Chooser_SubTree (-24m)
  const r2 = anchorMs - 24 * 60_000;
  // Run 3: Passkey WebAuthn success inside MFA_Chooser_SubTree (-47m)
  const r3 = anchorMs - 47 * 60_000;

  const authEvents: RawAicLogEvent[] = [
    // --- Run 1: trk-demo-script-fail-001 ---
    makeAuthEvent({
      id: 'evt-demo-001-start',
      timestampMs: r1,
      eventName: 'AM-TREE-LOGIN-STARTED',
      transactionId: 'tx-demo-001-1',
      trackingId: 'trk-demo-script-fail-001',
      treeName: COMPLEX_LOGIN_TREE_NAME,
    }),
    makeAuthEvent({
      id: 'evt-demo-001-page',
      timestampMs: r1 + 180,
      eventName: 'AM-NODE-LOGIN-COMPLETED',
      transactionId: 'tx-demo-001-1',
      trackingId: 'trk-demo-script-fail-001',
      treeName: COMPLEX_LOGIN_TREE_NAME,
      nodeId: 'node-page-login',
      displayName: 'Username & Password',
      nodeType: 'PageNode',
      nodeOutcome: 'outcome',
    }),
    makeAuthEvent({
      id: 'evt-demo-001-ds',
      timestampMs: r1 + 3400,
      eventName: 'AM-NODE-LOGIN-COMPLETED',
      transactionId: 'tx-demo-001-2',
      trackingId: 'trk-demo-script-fail-001',
      principal: DEMO_ALICE_USER.userName,
      treeName: COMPLEX_LOGIN_TREE_NAME,
      nodeId: 'node-datastore-auth',
      displayName: 'Data Store Decision',
      nodeType: 'DataStoreDecisionNode',
      nodeOutcome: 'true',
    }),
    makeAuthEvent({
      id: 'evt-demo-001-script',
      timestampMs: r1 + 3580,
      eventName: 'AM-NODE-LOGIN-COMPLETED',
      transactionId: 'tx-demo-001-2',
      trackingId: 'trk-demo-script-fail-001',
      principal: DEMO_ALICE_USER.userName,
      treeName: COMPLEX_LOGIN_TREE_NAME,
      nodeId: 'node-script-device-risk',
      displayName: 'CheckDeviceRiskAndRoute',
      nodeType: 'ScriptedDecisionNode',
      nodeOutcome: 'error',
    }),
    makeAuthEvent({
      id: 'evt-demo-001-end',
      timestampMs: r1 + 3610,
      eventName: 'AM-TREE-LOGIN-COMPLETED',
      transactionId: 'tx-demo-001-2',
      trackingId: 'trk-demo-script-fail-001',
      principal: DEMO_ALICE_USER.userName,
      treeName: COMPLEX_LOGIN_TREE_NAME,
      result: 'FAILED',
    }),

    // --- Run 2: trk-demo-push-abandoned-002 ---
    makeAuthEvent({
      id: 'evt-demo-002-start',
      timestampMs: r2,
      eventName: 'AM-TREE-LOGIN-STARTED',
      transactionId: 'tx-demo-002-1',
      trackingId: 'trk-demo-push-abandoned-002',
      treeName: COMPLEX_LOGIN_TREE_NAME,
    }),
    makeAuthEvent({
      id: 'evt-demo-002-page',
      timestampMs: r2 + 200,
      eventName: 'AM-NODE-LOGIN-COMPLETED',
      transactionId: 'tx-demo-002-1',
      trackingId: 'trk-demo-push-abandoned-002',
      treeName: COMPLEX_LOGIN_TREE_NAME,
      nodeId: 'node-page-login',
      displayName: 'Username & Password',
      nodeType: 'PageNode',
      nodeOutcome: 'outcome',
    }),
    makeAuthEvent({
      id: 'evt-demo-002-ds',
      timestampMs: r2 + 3100,
      eventName: 'AM-NODE-LOGIN-COMPLETED',
      transactionId: 'tx-demo-002-2',
      trackingId: 'trk-demo-push-abandoned-002',
      principal: DEMO_ALICE_USER.userName,
      treeName: COMPLEX_LOGIN_TREE_NAME,
      nodeId: 'node-datastore-auth',
      displayName: 'Data Store Decision',
      nodeType: 'DataStoreDecisionNode',
      nodeOutcome: 'true',
    }),
    makeAuthEvent({
      id: 'evt-demo-002-script',
      timestampMs: r2 + 3240,
      eventName: 'AM-NODE-LOGIN-COMPLETED',
      transactionId: 'tx-demo-002-2',
      trackingId: 'trk-demo-push-abandoned-002',
      principal: DEMO_ALICE_USER.userName,
      treeName: COMPLEX_LOGIN_TREE_NAME,
      nodeId: 'node-script-device-risk',
      displayName: 'CheckDeviceRiskAndRoute',
      nodeType: 'ScriptedDecisionNode',
      nodeOutcome: 'step_up_mfa',
    }),
    makeAuthEvent({
      id: 'evt-demo-002-inner',
      timestampMs: r2 + 3310,
      eventName: 'AM-NODE-LOGIN-COMPLETED',
      transactionId: 'tx-demo-002-3',
      trackingId: 'trk-demo-push-abandoned-002',
      principal: DEMO_ALICE_USER.userName,
      treeName: COMPLEX_LOGIN_TREE_NAME,
      nodeId: 'node-inner-mfa-chooser',
      displayName: 'MFA Chooser SubTree',
      nodeType: 'InnerTreeEvaluatorNode',
    }),
    makeAuthEvent({
      id: 'evt-demo-002-choice',
      timestampMs: r2 + 6100,
      eventName: 'AM-NODE-LOGIN-COMPLETED',
      transactionId: 'tx-demo-002-3',
      trackingId: 'trk-demo-push-abandoned-002',
      principal: DEMO_ALICE_USER.userName,
      treeName: MFA_CHOOSER_TREE_NAME,
      nodeId: 'node-mfa-choice',
      displayName: 'Select MFA Method',
      nodeType: 'ChoiceCollectorNode',
      nodeOutcome: 'PingOne Push',
    }),
    makeAuthEvent({
      id: 'evt-demo-002-push-send',
      timestampMs: r2 + 6420,
      eventName: 'AM-NODE-LOGIN-COMPLETED',
      transactionId: 'tx-demo-002-4',
      trackingId: 'trk-demo-push-abandoned-002',
      principal: DEMO_ALICE_USER.userName,
      treeName: MFA_CHOOSER_TREE_NAME,
      nodeId: 'node-mfa-push-sender',
      displayName: 'Send Push Notification',
      nodeType: 'PushSenderNode',
      nodeOutcome: 'sent',
    }),
    makeAuthEvent({
      id: 'evt-demo-002-push-wait-1',
      timestampMs: r2 + 21420,
      eventName: 'AM-NODE-LOGIN-COMPLETED',
      transactionId: 'tx-demo-002-5',
      trackingId: 'trk-demo-push-abandoned-002',
      principal: DEMO_ALICE_USER.userName,
      treeName: MFA_CHOOSER_TREE_NAME,
      nodeId: 'node-mfa-push-wait',
      displayName: 'Wait for Push Approval',
      nodeType: 'PollingWaitNode',
      nodeOutcome: 'WAITING',
    }),
    makeAuthEvent({
      id: 'evt-demo-002-push-wait-2',
      timestampMs: r2 + 51420,
      eventName: 'AM-NODE-LOGIN-COMPLETED',
      transactionId: 'tx-demo-002-6',
      trackingId: 'trk-demo-push-abandoned-002',
      principal: DEMO_ALICE_USER.userName,
      treeName: MFA_CHOOSER_TREE_NAME,
      nodeId: 'node-mfa-push-wait',
      displayName: 'Wait for Push Approval',
      nodeType: 'PollingWaitNode',
      nodeOutcome: 'WAITING',
    }),

    // --- Run 3: trk-demo-passkey-success-003 ---
    makeAuthEvent({
      id: 'evt-demo-003-start',
      timestampMs: r3,
      eventName: 'AM-TREE-LOGIN-STARTED',
      transactionId: 'tx-demo-003-1',
      trackingId: 'trk-demo-passkey-success-003',
      treeName: COMPLEX_LOGIN_TREE_NAME,
    }),
    makeAuthEvent({
      id: 'evt-demo-003-page',
      timestampMs: r3 + 160,
      eventName: 'AM-NODE-LOGIN-COMPLETED',
      transactionId: 'tx-demo-003-1',
      trackingId: 'trk-demo-passkey-success-003',
      treeName: COMPLEX_LOGIN_TREE_NAME,
      nodeId: 'node-page-login',
      displayName: 'Username & Password',
      nodeType: 'PageNode',
      nodeOutcome: 'outcome',
    }),
    makeAuthEvent({
      id: 'evt-demo-003-ds',
      timestampMs: r3 + 2800,
      eventName: 'AM-NODE-LOGIN-COMPLETED',
      transactionId: 'tx-demo-003-2',
      trackingId: 'trk-demo-passkey-success-003',
      principal: DEMO_ALICE_USER.userName,
      treeName: COMPLEX_LOGIN_TREE_NAME,
      nodeId: 'node-datastore-auth',
      displayName: 'Data Store Decision',
      nodeType: 'DataStoreDecisionNode',
      nodeOutcome: 'true',
    }),
    makeAuthEvent({
      id: 'evt-demo-003-script',
      timestampMs: r3 + 2920,
      eventName: 'AM-NODE-LOGIN-COMPLETED',
      transactionId: 'tx-demo-003-2',
      trackingId: 'trk-demo-passkey-success-003',
      principal: DEMO_ALICE_USER.userName,
      treeName: COMPLEX_LOGIN_TREE_NAME,
      nodeId: 'node-script-device-risk',
      displayName: 'CheckDeviceRiskAndRoute',
      nodeType: 'ScriptedDecisionNode',
      nodeOutcome: 'step_up_mfa',
    }),
    makeAuthEvent({
      id: 'evt-demo-003-choice',
      timestampMs: r3 + 4900,
      eventName: 'AM-NODE-LOGIN-COMPLETED',
      transactionId: 'tx-demo-003-3',
      trackingId: 'trk-demo-passkey-success-003',
      principal: DEMO_ALICE_USER.userName,
      treeName: MFA_CHOOSER_TREE_NAME,
      nodeId: 'node-mfa-choice',
      displayName: 'Select MFA Method',
      nodeType: 'ChoiceCollectorNode',
      nodeOutcome: 'Passkey (WebAuthn)',
    }),
    makeAuthEvent({
      id: 'evt-demo-003-webauthn',
      timestampMs: r3 + 6500,
      eventName: 'AM-NODE-LOGIN-COMPLETED',
      transactionId: 'tx-demo-003-4',
      trackingId: 'trk-demo-passkey-success-003',
      principal: DEMO_ALICE_USER.userName,
      treeName: MFA_CHOOSER_TREE_NAME,
      nodeId: 'node-mfa-webauthn',
      displayName: 'WebAuthn Passkey Auth',
      nodeType: 'WebAuthnAuthenticationNode',
      nodeOutcome: 'success',
    }),
    makeAuthEvent({
      id: 'evt-demo-003-inner',
      timestampMs: r3 + 6530,
      eventName: 'AM-NODE-LOGIN-COMPLETED',
      transactionId: 'tx-demo-003-4',
      trackingId: 'trk-demo-passkey-success-003',
      principal: DEMO_ALICE_USER.userName,
      treeName: COMPLEX_LOGIN_TREE_NAME,
      nodeId: 'node-inner-mfa-chooser',
      displayName: 'MFA Chooser SubTree',
      nodeType: 'InnerTreeEvaluatorNode',
      nodeOutcome: 'true',
    }),
    makeAuthEvent({
      id: 'evt-demo-003-end',
      timestampMs: r3 + 6560,
      eventName: 'AM-TREE-LOGIN-COMPLETED',
      transactionId: 'tx-demo-003-4',
      trackingId: 'trk-demo-passkey-success-003',
      principal: DEMO_ALICE_USER.userName,
      treeName: COMPLEX_LOGIN_TREE_NAME,
      result: 'SUCCESSFUL',
    }),
  ];

  const debugEvents: RawAicLogEvent[] = [
    // Run 1 debug logs
    {
      timestamp: iso(r1 + 3380),
      source: 'am-everything',
      payload: {
        timestamp: iso(r1 + 3380),
        level: 'INFO',
        logger: 'org.forgerock.openam.auth.nodes.DataStoreDecisionNode',
        transactionId: 'tx-demo-001-2',
        message: 'Verified credentials for managed user usr-alice-001 in realm alpha.',
      },
    },
    {
      timestamp: iso(r1 + 3550),
      source: 'am-everything',
      payload: {
        timestamp: iso(r1 + 3550),
        level: 'ERROR',
        logger: 'org.forgerock.openam.auth.nodes.ScriptedDecisionNode',
        transactionId: 'tx-demo-001-2',
        scriptId: CHECK_DEVICE_RISK_SCRIPT_ID,
        scriptName: 'CheckDeviceRiskAndRoute',
        message: "Script 'CheckDeviceRiskAndRoute' failed with TypeError: Cannot read property 'trustScore' of null",
        exception:
          "javax.script.ScriptException: TypeError: Cannot read property 'trustScore' of null in <eval> at line number 18\n\tat org.forgerock.openam.scripting.StandardScriptEngine.eval(StandardScriptEngine.java:142)\n\tat com.sun.identity.authentication.spi.AMLoginModule.process(AMLoginModule.java:318)",
        nodeStateSnapshot: {
          username: 'alice',
          deviceProfile: null,
          ipReputation: 'clean',
          internalDiagnosticToken: 'demo-diag-ctx-9f3a',
        },
      },
    },
    {
      timestamp: iso(r1 + 3500),
      source: 'idm-everything',
      payload: {
        timestamp: iso(r1 + 3500),
        level: 'WARN',
        eventName: 'AM-NODE-IDM-QUERY',
        logger: 'org.forgerock.openidm.managed.ManagedObjectSet',
        transactionId: 'tx-demo-001-2/0',
        operation: 'READ',
        objectId: 'managed/alpha_user/usr-alice-001',
        message:
          "IDM managed object lookup for managed/alpha_user/usr-alice-001 returned no 'deviceProfile' attribute (attribute absent on user profile)",
        response: {
          status: 'SUCCESSFUL',
          statusCode: 200,
        },
      },
    },

    // Run 2 debug logs
    {
      timestamp: iso(r2 + 3210),
      source: 'am-everything',
      payload: {
        timestamp: iso(r2 + 3210),
        level: 'INFO',
        logger: 'CheckDeviceRiskAndRoute',
        transactionId: 'tx-demo-002-2',
        message: 'Device risk score for alice: 54 (clean) -> routing to step_up_mfa',
      },
    },
    {
      timestamp: iso(r2 + 6390),
      source: 'am-everything',
      payload: {
        timestamp: iso(r2 + 6390),
        level: 'INFO',
        logger: 'org.forgerock.openam.auth.nodes.PushSenderNode',
        transactionId: 'tx-demo-002-4',
        message:
          "Dispatched MFA push challenge to device push-alice-001 ('iPhone 12 Mini (Legacy Push)')",
        deviceId: 'push-alice-001',
      },
    },
    {
      timestamp: iso(r2 + 51400),
      source: 'am-everything',
      payload: {
        timestamp: iso(r2 + 51400),
        level: 'WARN',
        logger: 'org.forgerock.openam.auth.nodes.PollingWaitNode',
        transactionId: 'tx-demo-002-6',
        message:
          "Push challenge still pending after 45s on device push-alice-001 ('iPhone 12 Mini (Legacy Push)' last used >14 months ago; session abandoned before user approval)",
        deviceId: 'push-alice-001',
        elapsedWaitMs: 45000,
      },
    },

    // Run 3 debug logs
    {
      timestamp: iso(r3 + 2900),
      source: 'am-everything',
      payload: {
        timestamp: iso(r3 + 2900),
        level: 'INFO',
        logger: 'CheckDeviceRiskAndRoute',
        transactionId: 'tx-demo-003-2',
        message: 'Device risk score for alice: 68 (clean) -> routing to step_up_mfa',
      },
    },
    {
      timestamp: iso(r3 + 6480),
      source: 'am-everything',
      payload: {
        timestamp: iso(r3 + 6480),
        level: 'INFO',
        logger: 'org.forgerock.openam.auth.nodes.WebAuthnAuthenticationNode',
        transactionId: 'tx-demo-003-4',
        message:
          "Verified FIDO2 WebAuthn assertion for passkey 'MacBook Pro Touch ID' (webauthn-alice-001)",
        deviceId: 'webauthn-alice-001',
        userVerified: true,
      },
    },
  ];

  return { authEvents, debugEvents };
}
