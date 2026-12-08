import { describe, expect, it } from 'vitest';
import {
  reconstructRunTrace,
  redactTraceForRole,
  summarizeRunsFromAuthEvents,
  type RawAicLogEvent,
} from '@/lib/logs/correlator';

describe('log correlator & trace reconstructor (Review Focus #2 & #4)', () => {
  it('stitches multi-transactionId steps, recovers pre-username nodes, computes deltas, detects failure, and correlates mixed plaintext + JSON am-everything logs', () => {
    const authEvents = [
      // Deliberately provide out of order to ensure chronological ordering
      {
        timestamp: '2026-12-07T10:00:02.500Z',
        source: 'am-authentication',
        payload: {
          timestamp: '2026-12-07T10:00:02.500Z',
          eventName: 'AM-NODE-LOGIN-COMPLETED',
          transactionId: 'tx-3',
          trackingIds: ['trk-1'],
          principal: ['alice'],
          entries: [
            {
              moduleId: 'ScriptedDecisionNode',
              info: {
                treeName: 'ComplexLoginJourney',
                nodeId: 'node-script-1',
                displayName: 'CheckDeviceRisk',
                nodeType: 'ScriptedDecisionNode',
                nodeOutcome: 'Error',
              },
            },
          ],
        },
      },
      {
        timestamp: '2026-12-07T10:00:00.000Z',
        source: 'am-authentication',
        payload: {
          timestamp: '2026-12-07T10:00:00.000Z',
          eventName: 'AM-NODE-LOGIN-COMPLETED',
          transactionId: 'tx-1',
          trackingIds: ['trk-1'],
          // Pre-username node omits principal
          entries: [
            {
              moduleId: 'PageNode',
              info: {
                treeName: 'ComplexLoginJourney',
                nodeId: 'node-page-1',
                displayName: 'Username & Password',
                nodeType: 'PageNode',
                nodeOutcome: 'outcome',
              },
            },
          ],
        },
      },
      {
        timestamp: '2026-12-07T10:00:03.000Z',
        source: 'am-authentication',
        payload: {
          timestamp: '2026-12-07T10:00:03.000Z',
          eventName: 'AM-TREE-LOGIN-COMPLETED',
          transactionId: 'tx-4',
          trackingIds: ['trk-1'],
          principal: ['alice'],
          result: 'FAILED',
          entries: [
            {
              moduleId: 'ComplexLoginJourney',
              info: {
                treeName: 'ComplexLoginJourney',
              },
            },
          ],
        },
      },
      {
        timestamp: '2026-12-07T10:00:01.200Z',
        source: 'am-authentication',
        payload: {
          timestamp: '2026-12-07T10:00:01.200Z',
          eventName: 'AM-NODE-LOGIN-COMPLETED',
          transactionId: 'tx-2',
          trackingIds: ['trk-1'],
          principal: 'alice',
          entries: [
            {
              moduleId: 'DataStoreDecisionNode',
              info: {
                treeName: 'ComplexLoginJourney',
                nodeId: 'node-ds-1',
                displayName: 'Data Store Decision',
                nodeType: 'DataStoreDecisionNode',
                nodeOutcome: 'true',
              },
            },
          ],
        },
      },
    ];

    const debugEvents = [
      // Plaintext am-everything entry matching tx-3
      {
        timestamp: '2026-12-07T10:00:02.400Z',
        type: 'text/plain',
        source: 'am-everything',
        payload:
          'amAuth:12/07/2026 10:00:02:400 AM UTC: Thread[http-nio-8080-exec-3]: TransactionId[tx-3] ERROR: Script CheckDeviceRisk threw exception\n\tat org.forgerock.openam.scripting.StandardScriptEngine.eval(StandardScriptEngine.java:142)\n\tat java.base/java.lang.Thread.run(Thread.java:833)',
      },
      // Structured JSON am-everything entry matching tx-3
      {
        timestamp: '2026-12-07T10:00:02.450Z',
        type: 'application/json',
        source: 'am-everything',
        payload: {
          timestamp: '2026-12-07T10:00:02.450Z',
          level: 'ERROR',
          logger: 'org.forgerock.openam.auth.nodes.ScriptedDecisionNode',
          transactionId: 'tx-3',
          message: "TypeError: Cannot read property 'deviceScore' of null",
          exception:
            "javax.script.ScriptException: TypeError: Cannot read property 'deviceScore' of null in <eval> at line number 27\n\tat org.forgerock.openam.auth.nodes.ScriptedDecisionNode.process(ScriptedDecisionNode.java:99)",
        },
      },
      // Noise from another transaction
      {
        timestamp: '2026-12-07T10:00:02.490Z',
        type: 'application/json',
        source: 'am-everything',
        payload: {
          timestamp: '2026-12-07T10:00:02.490Z',
          level: 'INFO',
          transactionId: 'tx-unrelated',
          message: 'Unrelated event',
        },
      },
    ];

    const trace = reconstructRunTrace(authEvents, debugEvents, { trackingId: 'trk-1' });

    expect(trace.run.trackingId).toBe('trk-1');
    expect(trace.run.treeName).toBe('ComplexLoginJourney');
    expect(trace.run.principal).toBe('alice');
    expect(trace.run.status).toBe('failure');
    expect(trace.run.startTime).toBe('2026-12-07T10:00:00.000Z');
    expect(trace.run.endTime).toBe('2026-12-07T10:00:03.000Z');
    expect(trace.run.durationMs).toBe(3000);
    expect(trace.run.transactionIds).toEqual(['tx-1', 'tx-2', 'tx-3', 'tx-4']);
    expect(trace.run.lastNodeId).toBe('node-script-1');
    expect(trace.run.lastNodeDisplayName).toBe('CheckDeviceRisk');

    expect(trace.steps).toHaveLength(4);
    expect(trace.steps.map((s) => s.index)).toEqual([1, 2, 3, 4]);
    expect(trace.steps.map((s) => s.nodeType)).toEqual([
      'PageNode',
      'DataStoreDecisionNode',
      'ScriptedDecisionNode',
      'Failure',
    ]);
    expect(trace.steps.map((s) => s.durationFromPrevMs)).toEqual([0, 1200, 1300, 500]);
    expect(trace.steps[2].nodeOutcome).toBe('Error');
    expect(trace.steps[2].isFailure).toBe(true);
    expect(trace.steps[3].isFailure).toBe(true);

    // Step #3 should have both plaintext and JSON am-everything logs for tx-3
    expect(trace.steps[2].debugLogs).toHaveLength(2);
    expect(trace.steps[2].debugLogs[0].transactionId).toBe('tx-3');
    expect(trace.steps[2].debugLogs[0].level).toBe('ERROR');
    expect(trace.steps[2].debugLogs[1].transactionId).toBe('tx-3');
    expect(trace.steps[2].debugLogs[1].message).toContain('deviceScore');

    // Step #1, #2, #4 should have no logs
    expect(trace.steps[0].debugLogs).toEqual([]);
    expect(trace.steps[1].debugLogs).toEqual([]);
    expect(trace.steps[3].debugLogs).toEqual([]);
  });

  it('prefers non-terminal node step when AM-TREE-LOGIN-COMPLETED shares tx-3, and increments loopCount on node retries', () => {
    const authEvents = [
      {
        timestamp: '2026-12-07T10:00:00.000Z',
        payload: {
          eventName: 'AM-NODE-LOGIN-COMPLETED',
          transactionId: 'tx-1',
          trackingIds: ['trk-loop'],
          entries: [
            {
              info: {
                treeName: 'OtpTree',
                nodeId: 'otp-node',
                displayName: 'Verify OTP',
                nodeType: 'OathTokenVerifierNode',
                nodeOutcome: 'false',
              },
            },
          ],
        },
      },
      {
        timestamp: '2026-12-07T10:00:05.000Z',
        payload: {
          eventName: 'AM-NODE-LOGIN-COMPLETED',
          transactionId: 'tx-2',
          trackingIds: ['trk-loop'],
          principal: ['bob'],
          entries: [
            {
              info: {
                treeName: 'OtpTree',
                nodeId: 'otp-node',
                displayName: 'Verify OTP',
                nodeType: 'OathTokenVerifierNode',
                nodeOutcome: 'Error',
              },
            },
          ],
        },
      },
      {
        timestamp: '2026-12-07T10:00:05.020Z',
        payload: {
          eventName: 'AM-TREE-LOGIN-COMPLETED',
          transactionId: 'tx-2',
          trackingIds: ['trk-loop'],
          principal: ['bob'],
          result: 'FAILED',
          entries: [{ info: { treeName: 'OtpTree' } }],
        },
      },
    ];

    const debugEvents = [
      {
        timestamp: '2026-12-07T10:00:04.990Z',
        source: 'am-everything',
        payload: {
          level: 'ERROR',
          transactionId: 'tx-2',
          message: 'OATH verification exception',
        },
      },
    ];

    const trace = reconstructRunTrace(authEvents, debugEvents, { trackingId: 'trk-loop' });
    expect(trace.steps[0].loopCount).toBe(1);
    expect(trace.steps[1].loopCount).toBe(2);
    expect(trace.steps[1].debugLogs).toHaveLength(1);
    expect(trace.steps[2].debugLogs).toHaveLength(0);
  });

  it('detects abandoned runs when AM-TREE-LOGIN-STARTED and nodes appear without AM-TREE-LOGIN-COMPLETED', () => {
    const authEvents = [
      {
        timestamp: '2026-12-07T11:00:00.000Z',
        payload: {
          eventName: 'AM-TREE-LOGIN-STARTED',
          transactionId: 'tx-start',
          trackingIds: ['trk-abandoned'],
          entries: [{ info: { treeName: 'ComplexLoginJourney' } }],
        },
      },
      {
        timestamp: '2026-12-07T11:00:01.000Z',
        payload: {
          eventName: 'AM-NODE-LOGIN-COMPLETED',
          transactionId: 'tx-page',
          trackingIds: ['trk-abandoned'],
          principal: ['alice'],
          entries: [
            {
              info: {
                treeName: 'ComplexLoginJourney',
                nodeId: 'node-push-1',
                displayName: 'Push MFA',
                nodeType: 'PushSenderNode',
                nodeOutcome: 'sent',
              },
            },
          ],
        },
      },
    ];

    const trace = reconstructRunTrace(authEvents, [], { trackingId: 'trk-abandoned' });
    expect(trace.run.status).toBe('abandoned');
    expect(trace.run.startTime).toBe('2026-12-07T11:00:00.000Z');
    expect(trace.run.endTime).toBe('2026-12-07T11:00:01.000Z');
    expect(trace.run.durationMs).toBe(1000);
    expect(trace.run.lastNodeId).toBe('node-push-1');
    expect(trace.run.lastNodeDisplayName).toBe('Push MFA');
    expect(trace.run.transactionIds).toEqual(['tx-start', 'tx-page']);
    expect(trace.steps).toHaveLength(1);
    expect(trace.steps[0].nodeId).toBe('node-push-1');

    const summaries = summarizeRunsFromAuthEvents(authEvents);
    expect(summaries).toHaveLength(1);
    expect(summaries[0].status).toBe('abandoned');
  });

  it('redactTraceForRole strips rawPayload and sanitizes stack traces for tier2_support while preserving full details for iam_engineer', () => {
    const authEvents = [
      {
        timestamp: '2026-12-07T10:00:00.000Z',
        payload: {
          eventName: 'AM-NODE-LOGIN-COMPLETED',
          transactionId: 'tx-1',
          trackingIds: ['trk-redact'],
          principal: ['alice'],
          entries: [
            {
              info: {
                treeName: 'Login',
                nodeId: 'n1',
                displayName: 'Risk Script',
                nodeType: 'ScriptedDecisionNode',
                nodeOutcome: 'Error',
              },
            },
          ],
        },
      },
      {
        timestamp: '2026-12-07T10:00:00.500Z',
        payload: {
          eventName: 'AM-TREE-LOGIN-COMPLETED',
          transactionId: 'tx-1',
          trackingIds: ['trk-redact'],
          principal: ['alice'],
          result: 'FAILED',
          entries: [{ info: { treeName: 'Login' } }],
        },
      },
    ];

    const debugEvents = [
      {
        timestamp: '2026-12-07T10:00:00.200Z',
        type: 'application/json',
        source: 'am-everything',
        payload: {
          timestamp: '2026-12-07T10:00:00.200Z',
          level: 'ERROR',
          logger: 'org.forgerock.openam.auth.nodes.ScriptedDecisionNode',
          transactionId: 'tx-1',
          message: 'Script execution failed for RiskCheck',
          exception:
            "javax.script.ScriptException: TypeError: null reference in <eval> at line number 42\n\tat org.forgerock.openam.scripting.StandardScriptEngine.eval(StandardScriptEngine.java:142)\nCaused by: java.lang.NullPointerException\n\tat com.sun.identity.shared.Utils.check(Utils.java:19)",
          secretInternalField: 'INTERNAL_SECRET_DIAGNOSTIC',
        },
      },
      {
        timestamp: '2026-12-07T10:00:00.300Z',
        type: 'text/plain',
        source: 'am-everything',
        payload: '2026-12-07T10:00:00.300Z WARN transactionId=tx-1 Risk score exceeded threshold',
      },
      {
        timestamp: '2026-12-07T10:00:00.350Z',
        type: 'application/json',
        source: 'am-everything',
        payload: {
          level: 'DEBUG',
          transactionId: 'tx-1',
          secretInternalMap: 'SHOULD_NEVER_LEAK_VIA_MESSAGE',
        },
      },
    ];

    const rawTrace = reconstructRunTrace(authEvents, debugEvents, { trackingId: 'trk-redact' });

    const engineerTrace = redactTraceForRole(rawTrace, 'iam_engineer');
    expect(engineerTrace.redactedForRole).toBe('iam_engineer');
    expect(engineerTrace.steps[0].debugLogs[0].rawPayload).toBeDefined();
    expect(engineerTrace.steps[0].debugLogs[0].message).toContain('StandardScriptEngine.java:142');
    expect(JSON.stringify(engineerTrace)).toContain('INTERNAL_SECRET_DIAGNOSTIC');

    const tier2Trace = redactTraceForRole(rawTrace, 'tier2_support');
    expect(tier2Trace.redactedForRole).toBe('tier2_support');

    for (const step of tier2Trace.steps) {
      for (const log of step.debugLogs) {
        expect('rawPayload' in log).toBe(false);
        expect(log.rawPayload).toBeUndefined();
      }
    }

    const serializedTier2 = JSON.stringify(tier2Trace);
    expect(serializedTier2).not.toContain('INTERNAL_SECRET_DIAGNOSTIC');
    expect(serializedTier2).not.toContain('SHOULD_NEVER_LEAK_VIA_MESSAGE');
    expect(serializedTier2).not.toContain('StandardScriptEngine.java');
    expect(serializedTier2).not.toContain('com.sun.identity');
    expect(serializedTier2).not.toContain('org.forgerock.openam.scripting');
    expect(serializedTier2).not.toContain('Caused by:');
    expect(serializedTier2).not.toContain('at line number 42');
    expect(tier2Trace.steps[0].debugLogs[0].message).toMatch(/redacted/i);
    // Safe non-stack-trace message remains readable
    expect(tier2Trace.steps[0].debugLogs[1].message).toContain('Risk score exceeded threshold');
  });

  it('redactTraceForRole redacts JSON arrays, truncated JSON, and embedded/prefixed JSON payloads for tier2_support', () => {
    const authEvents = [
      {
        timestamp: '2026-12-07T10:00:00.000Z',
        payload: {
          eventName: 'AM-NODE-LOGIN-COMPLETED',
          transactionId: 'tx-json',
          trackingIds: ['trk-json-leak'],
          principal: ['alice'],
          entries: [
            {
              info: {
                treeName: 'Login',
                nodeId: 'n1',
                displayName: 'Risk Script',
                nodeType: 'ScriptedDecisionNode',
                nodeOutcome: 'Error',
              },
            },
          ],
        },
      },
    ];

    const debugEvents = [
      {
        timestamp: '2026-12-07T10:00:00.100Z',
        source: 'am-everything',
        payload: {
          level: 'ERROR',
          transactionId: 'tx-json',
          message: '[{"secret":"ARRAY_SECRET_ABC"}]',
        },
      },
      {
        timestamp: '2026-12-07T10:00:00.200Z',
        source: 'am-everything',
        payload: {
          level: 'ERROR',
          transactionId: 'tx-json',
          message: '{"secret":"TRUNCATED_SECRET_DEF',
        },
      },
      {
        timestamp: '2026-12-07T10:00:00.300Z',
        source: 'am-everything',
        payload: {
          level: 'ERROR',
          transactionId: 'tx-json',
          message: 'Script failure {"token":"PREFIXED_SECRET_XYZ"}',
        },
      },
      {
        timestamp: '2026-12-07T10:00:00.400Z',
        source: 'am-everything',
        payload: {
          level: 'ERROR',
          transactionId: 'tx-json',
          message: 'Error payload: [{"internal":"ARRAY_PREFIX_456"}]',
        },
      },
      {
        timestamp: '2026-12-07T10:00:00.500Z',
        source: 'am-everything',
        payload:
          'amAuth:12/07/2026 10:00:00:500 AM UTC: Thread[http-nio-8080-exec-3]: TransactionId[tx-json] WARN: Risk score exceeded threshold',
      },
    ];

    const rawTrace = reconstructRunTrace(authEvents, debugEvents, { trackingId: 'trk-json-leak' });
    const tier2Trace = redactTraceForRole(rawTrace, 'tier2_support');

    const serialized = JSON.stringify(tier2Trace);
    expect(serialized).not.toContain('ARRAY_SECRET_ABC');
    expect(serialized).not.toContain('TRUNCATED_SECRET_DEF');
    expect(serialized).not.toContain('PREFIXED_SECRET_XYZ');
    expect(serialized).not.toContain('ARRAY_PREFIX_456');
    expect(serialized).not.toContain('"secret"');
    expect(serialized).not.toContain('"token"');
    expect(serialized).not.toContain('"internal"');

    const msgs = tier2Trace.steps[0].debugLogs.map((l) => l.message);
    expect(msgs[0]).toMatch(/redacted/i);
    expect(msgs[1]).toMatch(/redacted/i);
    expect(msgs[2]).toContain('Script failure');
    expect(msgs[2]).toContain('[redacted raw payload]');
    expect(msgs[3]).toContain('Error payload:');
    expect(msgs[3]).toContain('[redacted raw payload]');
    expect(msgs[4]).toContain('Thread[http-nio-8080-exec-3]');
    expect(msgs[4]).toContain('Risk score exceeded threshold');
  });

  it('correlates idm-everything sub-transactions (tx/0, tx/0/1), extracts IDM failure messages, preserves logSource, and redacts openidm stack traces for tier2_support', () => {
    const authEvents = [
      {
        timestamp: '2026-12-07T10:00:01.000Z',
        source: 'am-authentication',
        payload: {
          eventName: 'AM-NODE-LOGIN-COMPLETED',
          transactionId: 'tx-3',
          trackingIds: ['trk-idm'],
          principal: ['alice'],
          entries: [
            {
              info: {
                treeName: 'RegistrationJourney',
                nodeId: 'patch-user-node',
                displayName: 'Patch Object',
                nodeType: 'PatchObjectNode',
                nodeOutcome: 'false',
              },
            },
          ],
        },
      },
      {
        timestamp: '2026-12-07T10:00:02.000Z',
        source: 'am-authentication',
        payload: {
          eventName: 'AM-NODE-LOGIN-COMPLETED',
          transactionId: 'tx-30',
          trackingIds: ['trk-idm'],
          principal: ['alice'],
          entries: [
            {
              info: {
                treeName: 'RegistrationJourney',
                nodeId: 'other-node',
                displayName: 'Other Step',
                nodeType: 'PageNode',
                nodeOutcome: 'outcome',
              },
            },
          ],
        },
      },
    ];

    const debugEvents = [
      {
        timestamp: '2026-12-07T10:00:00.900Z',
        type: 'application/json',
        source: 'idm-everything',
        payload: {
          timestamp: '2026-12-07T10:00:00.900Z',
          transactionId: 'tx-3/0',
          operation: 'PATCH',
          objectId: 'managed/alpha_user/usr-1',
          response: {
            status: 'FAILED',
            statusCode: 400,
            detail: {
              message: 'Policy validation failed on telephoneNumber',
              exception:
                'org.forgerock.openidm.objset.BadRequestException: Policy validation failed\n\tat org.forgerock.openidm.managed.ManagedObjectSet.update(ManagedObjectSet.java:412)',
            },
          },
          internalIdmSecret: 'IDM_INTERNAL_SECRET_777',
        },
      },
      {
        timestamp: '2026-12-07T10:00:00.950Z',
        type: 'text/plain',
        source: 'idm-everything',
        payload:
          '2026-12-07T10:00:00.950Z WARN transactionId=tx-3/0/1 Sync hook retried downstream target',
      },
      {
        timestamp: '2026-12-07T10:00:01.900Z',
        type: 'application/json',
        source: 'idm-everything',
        payload: {
          timestamp: '2026-12-07T10:00:01.900Z',
          level: 'INFO',
          transactionId: 'tx-30/0',
          message: 'Distinct transaction tx-30 sub-call must not match tx-3',
        },
      },
    ];

    const engTrace = reconstructRunTrace(authEvents, debugEvents, {
      trackingId: 'trk-idm',
      queriedDebugSources: ['am-everything', 'idm-everything'],
    });
    expect(engTrace.queriedDebugSources).toEqual(['am-everything', 'idm-everything']);
    expect(engTrace.steps[0].debugLogs).toHaveLength(2);
    expect(engTrace.steps[0].debugLogs[0].logSource).toBe('idm-everything');
    expect(engTrace.steps[0].debugLogs[0].level).toBe('ERROR');
    expect(engTrace.steps[0].debugLogs[0].transactionId).toBe('tx-3/0');
    expect(engTrace.steps[0].debugLogs[0].message).toContain('IDM PATCH managed/alpha_user/usr-1 (400 FAILED)');
    expect(engTrace.steps[0].debugLogs[0].message).toContain('Policy validation failed');
    expect(engTrace.steps[0].debugLogs[0].message).toContain('ManagedObjectSet.java:412');
    expect(engTrace.steps[0].debugLogs[1].transactionId).toBe('tx-3/0/1');

    // tx-30/0 must attach only to tx-30, never tx-3
    expect(engTrace.steps[1].debugLogs).toHaveLength(1);
    expect(engTrace.steps[1].debugLogs[0].transactionId).toBe('tx-30/0');

    const tier2Trace = redactTraceForRole(engTrace, 'tier2_support');
    expect(tier2Trace.queriedDebugSources).toEqual(['am-everything', 'idm-everything']);
    expect(tier2Trace.steps[0].debugLogs[0].logSource).toBe('idm-everything');
    expect('rawPayload' in tier2Trace.steps[0].debugLogs[0]).toBe(false);
    expect(JSON.stringify(tier2Trace)).not.toContain('IDM_INTERNAL_SECRET_777');
    expect(JSON.stringify(tier2Trace)).not.toContain('ManagedObjectSet.java:412');
    expect(JSON.stringify(tier2Trace)).not.toContain('org.forgerock.openidm');
  });

  it('derives success/failure status for non-tree AM-LOGIN-COMPLETED module/Application runs', () => {
    const authEvents: RawAicLogEvent[] = [
      {
        timestamp: '2026-12-08T09:02:16.000Z',
        source: 'am-authentication',
        payload: {
          _id: 'evt-app-1',
          eventName: 'AM-LOGIN-COMPLETED',
          result: 'SUCCESSFUL',
          transactionId: 'tx-app-1',
          trackingIds: ['trk-app-1'],
          principal: ['openidm-resource-server'],
          entries: [{ moduleId: 'Application' }],
        },
      },
      {
        timestamp: '2026-12-08T09:02:18.000Z',
        source: 'am-authentication',
        payload: {
          _id: 'evt-app-2',
          eventName: 'AM-LOGIN-COMPLETED',
          result: 'FAILED',
          transactionId: 'tx-app-2',
          trackingIds: ['trk-app-2'],
          principal: ['autoid-resource-server'],
          entries: [{ moduleId: 'Application' }],
        },
      },
    ];

    const runs = summarizeRunsFromAuthEvents(authEvents);
    expect(runs).toHaveLength(2);
    const byTracking = new Map(runs.map((r) => [r.trackingId, r]));
    expect(byTracking.get('trk-app-1')?.status).toBe('success');
    expect(byTracking.get('trk-app-1')?.treeName).toBe('Unknown');
    expect(byTracking.get('trk-app-2')?.status).toBe('failure');
  });

  it('merges overlapping trackingIds[] from IncrementLoginCountNode into one successful run and strips embedded idm-provisioning module auths', () => {
    const tx = 'tx-login-single';
    const authEvents: RawAicLogEvent[] = [
      {
        timestamp: '2026-12-08T17:02:14.702Z',
        source: 'am-authentication',
        payload: {
          _id: 'e1',
          eventName: 'AM-NODE-LOGIN-COMPLETED',
          transactionId: tx,
          trackingIds: ['trk-main'],
          principal: ['cuzic4n@gmail.com'],
          entries: [
            {
              info: {
                treeName: 'Login',
                nodeId: 'u1',
                displayName: 'Platform Username',
                nodeType: 'ValidatedUsernameNode',
                nodeOutcome: 'outcome',
              },
            },
          ],
        },
      },
      {
        timestamp: '2026-12-08T17:02:14.703Z',
        source: 'am-authentication',
        payload: {
          _id: 'e2',
          eventName: 'AM-NODE-LOGIN-COMPLETED',
          transactionId: tx,
          trackingIds: ['trk-main'],
          principal: ['cuzic4n@gmail.com'],
          entries: [
            {
              info: {
                treeName: 'Login',
                nodeId: 'p1',
                displayName: 'Platform Password',
                nodeType: 'ValidatedPasswordNode',
                nodeOutcome: 'outcome',
              },
            },
          ],
        },
      },
      {
        timestamp: '2026-12-08T17:02:14.704Z',
        source: 'am-authentication',
        payload: {
          _id: 'e3',
          eventName: 'AM-NODE-LOGIN-COMPLETED',
          transactionId: tx,
          trackingIds: ['trk-main'],
          principal: ['cuzic4n@gmail.com'],
          entries: [
            {
              info: {
                treeName: 'Login',
                nodeId: 'page1',
                displayName: 'Page Node',
                nodeType: 'PageNode',
                nodeOutcome: '9ba5ab98-b1dc-4152-b3a9-cbf90ebe0140-outcome',
              },
            },
          ],
        },
      },
      {
        timestamp: '2026-12-08T17:02:14.813Z',
        source: 'am-authentication',
        payload: {
          _id: 'e4',
          eventName: 'AM-NODE-LOGIN-COMPLETED',
          transactionId: tx,
          trackingIds: ['trk-main'],
          principal: ['cuzic4n@gmail.com'],
          entries: [
            {
              info: {
                treeName: 'Login',
                nodeId: 'ds1',
                displayName: 'Identity Store Decision',
                nodeType: 'IdentityStoreDecisionNode',
                nodeOutcome: 'TRUE',
              },
            },
          ],
        },
      },
      // Internal Application module auth triggered by IncrementLoginCountNode
      {
        timestamp: '2026-12-08T17:02:14.901Z',
        source: 'am-authentication',
        payload: {
          _id: 'e4b',
          eventName: 'AM-LOGIN-MODULE-COMPLETED',
          transactionId: tx,
          trackingIds: ['trk-idm-prov', 'trk-main'],
          principal: ['idm-provisioning'],
          result: 'SUCCESSFUL',
          entries: [{ moduleId: 'Application' }],
        },
      },
      {
        timestamp: '2026-12-08T17:02:14.906Z',
        source: 'am-authentication',
        payload: {
          _id: 'e4c',
          eventName: 'AM-LOGIN-COMPLETED',
          transactionId: tx,
          trackingIds: ['trk-idm-prov', 'trk-main'],
          principal: ['idm-provisioning'],
          result: 'SUCCESSFUL',
          entries: [{ moduleId: 'Application' }],
        },
      },
      {
        timestamp: '2026-12-08T17:02:15.334Z',
        source: 'am-authentication',
        payload: {
          _id: 'e5',
          eventName: 'AM-NODE-LOGIN-COMPLETED',
          transactionId: tx,
          trackingIds: ['trk-idm-prov', 'trk-main'],
          principal: ['cuzic4n@gmail.com'],
          entries: [
            {
              info: {
                treeName: 'Login',
                nodeId: 'inc1',
                displayName: 'Increment Login Count',
                nodeType: 'IncrementLoginCountNode',
                nodeOutcome: 'outcome',
              },
            },
          ],
        },
      },
      {
        timestamp: '2026-12-08T17:02:15.370Z',
        source: 'am-authentication',
        payload: {
          _id: 'e6',
          eventName: 'AM-TREE-LOGIN-COMPLETED',
          transactionId: tx,
          trackingIds: ['trk-idm-prov', 'trk-main'],
          principal: ['cuzic4n@gmail.com'],
          result: 'SUCCESSFUL',
          entries: [{ info: { treeName: 'Login' } }],
        },
      },
    ];

    const runs = summarizeRunsFromAuthEvents(authEvents);
    expect(runs).toHaveLength(1);
    expect(runs[0]).toMatchObject({
      trackingId: 'trk-main',
      treeName: 'Login',
      principal: 'cuzic4n@gmail.com',
      status: 'success',
      lastNodeDisplayName: 'Success',
    });

    const trace = reconstructRunTrace(authEvents, [], { trackingId: 'trk-main' });
    expect(trace.run.principal).toBe('cuzic4n@gmail.com');
    expect(trace.run.status).toBe('success');
    expect(trace.steps).toHaveLength(6);
    expect(trace.steps.some((s) => s.nodeType === 'Application')).toBe(false);
  });
});
