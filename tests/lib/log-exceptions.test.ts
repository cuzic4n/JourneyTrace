import { describe, expect, it } from 'vitest';
import {
  countTraceExceptionLogs,
  getStepExceptionLogs,
  isExceptionDebugLog,
  summarizeExceptionLog,
} from '@/lib/logs/exceptions';
import type { CorrelatedDebugLog, JourneyTrace, JourneyTraceStep } from '@/lib/logs/provider';

const WARN_PERSIST_EXCEPTION_LOG: CorrelatedDebugLog = {
  timestamp: '2026-12-08T20:12:21.827Z',
  level: 'WARN',
  source: 'org.forgerock.openam.scripting.api.identity.ScriptedIdentity',
  logSource: 'am-core',
  transactionId: '245a796d-2b5f-40b0-9e5d-12de85ef025f-request-4/0',
  message:
    'Exception persisting attribute\nMessage:Illegal arguments: One or more required arguments is null or empty\n\n\tat org.forgerock.openam.idrepo.ldap.DJLDAPv3Repo.newIdRepoException(DJLDAPv3Repo.java:3207)\n\tat org.forgerock.openam.idrepo.ldap.DJLDAPv3Repo.setAttributes(DJLDAPv3Repo.java:1456)',
};

const NORMAL_AUDIT_LOG: CorrelatedDebugLog = {
  timestamp: '2026-12-08T20:12:21.828Z',
  level: 'INFO',
  source: 'audit',
  logSource: 'am-authentication',
  transactionId: '245a796d-2b5f-40b0-9e5d-12de85ef025f-request-4/0',
  message: 'AM-NODE-LOGIN-COMPLETED',
};

describe('log exception detection and summarization', () => {
  it('detects WARN-level Java/scripting exceptions and stack traces', () => {
    expect(isExceptionDebugLog(WARN_PERSIST_EXCEPTION_LOG)).toBe(true);
    expect(
      isExceptionDebugLog({
        timestamp: '2026-12-08T20:12:21.827Z',
        level: 'WARN',
        source: 'am-core',
        transactionId: 'tx-1',
        message: 'Caught IdRepoException while updating fr-attr-imulti99',
      }),
    ).toBe(true);
    expect(
      isExceptionDebugLog({
        timestamp: '2026-12-08T20:12:21.827Z',
        level: 'WARN',
        source: 'am-core',
        transactionId: 'tx-2',
        message:
          'Internal execution error [Stack trace redacted for Tier-2 support]',
      }),
    ).toBe(true);
  });

  it('detects ERROR, FATAL, and SEVERE logs regardless of message wording', () => {
    for (const level of ['ERROR', 'FATAL', 'SEVERE']) {
      expect(
        isExceptionDebugLog({
          timestamp: '2026-12-08T20:12:21.827Z',
          level,
          source: 'am-everything',
          transactionId: 'tx-err',
          message: 'Attribute write failed',
        }),
      ).toBe(true);
    }
  });

  it('ignores normal INFO/WARN audit logs and benign "no exceptions" messages', () => {
    expect(isExceptionDebugLog(NORMAL_AUDIT_LOG)).toBe(false);
    expect(
      isExceptionDebugLog({
        timestamp: '2026-12-08T20:12:21.827Z',
        level: 'INFO',
        source: 'am-everything',
        transactionId: 'tx-ok',
        message: 'Script finished cleanly with no exceptions',
      }),
    ).toBe(false);
    expect(
      isExceptionDebugLog({
        timestamp: '2026-12-08T20:12:21.827Z',
        level: 'WARN',
        source: 'am-core',
        transactionId: 'tx-warn',
        message: 'Found an action result from scripted node, but it was not an Action object',
      }),
    ).toBe(false);
  });

  it('summarizes multi-line exceptions cleanly without stack frame noise', () => {
    expect(summarizeExceptionLog(WARN_PERSIST_EXCEPTION_LOG, 200)).toBe(
      'Exception persisting attribute — Illegal arguments: One or more required arguments is null or empty',
    );
  });

  it('counts affected steps and exception logs across a trace', () => {
    const stepOk: JourneyTraceStep = {
      index: 1,
      timestamp: '2026-12-08T20:12:19.187Z',
      durationFromPrevMs: 0,
      nodeId: 'node-1',
      displayName: 'Identify User',
      nodeType: 'IdentifyExistingUserNode',
      nodeOutcome: 'true',
      transactionId: 'tx-1',
      loopCount: 1,
      isFailure: false,
      debugLogs: [NORMAL_AUDIT_LOG],
    };
    const stepWithEx: JourneyTraceStep = {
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
      debugLogs: [WARN_PERSIST_EXCEPTION_LOG, NORMAL_AUDIT_LOG],
    };

    const trace: JourneyTrace = {
      redactedForRole: 'iam_engineer',
      run: {
        trackingId: 'trk-ex-1',
        treeName: 'Baseline-Start',
        principal: 'alice',
        startTime: '2026-12-08T20:12:19.187Z',
        endTime: '2026-12-08T20:12:21.894Z',
        durationMs: 2707,
        status: 'success',
        lastNodeId: 'success',
        lastNodeDisplayName: 'Success',
        transactionIds: ['tx-1', 'tx-4'],
      },
      steps: [stepOk, stepWithEx],
    };

    expect(getStepExceptionLogs(stepWithEx)).toEqual([WARN_PERSIST_EXCEPTION_LOG]);
    const counted = countTraceExceptionLogs(trace);
    expect(counted.totalExceptions).toBe(1);
    expect(counted.affectedSteps).toEqual([stepWithEx]);
  });
});
