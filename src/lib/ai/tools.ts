import { tool } from 'ai';
import { z } from 'zod';
import { AIC_FAILURE_NODE_ID, AIC_SUCCESS_NODE_ID } from '@/lib/aic/constants';
import { AicApiError, AicTenantAsleepError, assertSafePathSegment } from '@/lib/aic/errors';
import { redactJourneyForRole, type JourneyBundle } from '@/lib/aic/journeys';
import type { UserSnapshot } from '@/lib/aic/users';
import { canViewSensitiveDetails, HttpRequestError, type SessionUser } from '@/lib/auth/rbac';
import { DEMO_TENANT_ID, getDemoUserSnapshot } from '@/lib/fixtures/fixture-provider';
import { resolveNodeContextInBundle } from '@/lib/graph/builder';
import { MAX_LOG_WINDOW_MS } from '@/lib/logs/chunker';
import { redactTraceForRole } from '@/lib/logs/correlator';
import type { JourneyTrace, LogProvider } from '@/lib/logs/provider';

export interface DebuggerToolAuditEntry {
  action: 'ai.tool.user_snapshot' | 'ai.tool.runs_search';
  targetIdentifier: string;
}

export interface DebuggerToolsContext {
  user: SessionUser;
  tenantId: string;
  treeName: string;
  trace: JourneyTrace;
  journey: JourneyBundle;
  snapshot: UserSnapshot | null;
  logProvider: LogProvider;
  lookupUserSnapshot?: (userId: string) => Promise<UserSnapshot | null>;
  onAuditLookup?: (entry: DebuggerToolAuditEntry) => Promise<void>;
}

function asRecord(value: unknown): Record<string, unknown> {
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    return value as Record<string, unknown>;
  }
  return {};
}

function nodeExistsInBundle(bundle: JourneyBundle, nodeId: string): boolean {
  const treeNodes = asRecord(bundle.treeJson.nodes);
  const staticNodes = asRecord(bundle.treeJson.staticNodes);
  const nodesJson = asRecord(bundle.nodesJson);
  return Boolean(treeNodes[nodeId] || staticNodes[nodeId] || nodesJson[nodeId]);
}

function sanitizeSnapshotForAi(snapshot: UserSnapshot): UserSnapshot {
  return {
    id: snapshot.id,
    userName: snapshot.userName,
    mail: snapshot.mail,
    accountStatus: snapshot.accountStatus,
    isLocked: snapshot.isLocked,
    isExpired: snapshot.isExpired,
    lockoutUntil: snapshot.lockoutUntil,
    accountExpiresAt: snapshot.accountExpiresAt,
    fetchedAt: snapshot.fetchedAt,
    devices: snapshot.devices.map((device) => ({
      id: device.id,
      factor: device.factor,
      deviceName: device.deviceName,
      createdAt: device.createdAt,
      lastUsedAt: device.lastUsedAt,
    })),
  };
}

function sanitizeToolError(err: unknown, fallbackMessage: string): { error: string; code: string } {
  if (err instanceof AicTenantAsleepError) {
    return {
      error: 'Tenant appears asleep or warming up (~20 min after spin-up).',
      code: 'TENANT_ASLEEP',
    };
  }
  if (err instanceof AicApiError) {
    return {
      error: err.status === 404 ? 'Requested resource was not found in PingOne AIC.' : fallbackMessage,
      code: err.code || 'AIC_API_ERROR',
    };
  }
  if (err instanceof HttpRequestError) {
    return {
      error: err.message,
      code: err.code,
    };
  }
  return {
    error: fallbackMessage,
    code: 'TOOL_EXECUTION_ERROR',
  };
}

function resolveOtherRunsWindow(trace: JourneyTrace): { beginTime?: string; endTime?: string } {
  const startMs = Date.parse(trace.run.startTime);
  const nowMs = Date.now();
  if (!Number.isFinite(startMs)) {
    return {};
  }
  const oneDayMs = 24 * 60 * 60 * 1000;
  if (nowMs - startMs <= oneDayMs - 60_000) {
    return {};
  }
  const beginMs = Math.max(nowMs - MAX_LOG_WINDOW_MS + 60_000, startMs - 60 * 60 * 1000);
  if (beginMs >= nowMs) {
    return {};
  }
  return {
    beginTime: new Date(beginMs).toISOString(),
    endTime: new Date(nowMs).toISOString(),
  };
}

/**
 * Builds the read-only Vercel AI SDK v6 toolset for the AI Debugger, strictly
 * gating `get_node_script_source` and raw debug payloads (`am-everything` / `idm-everything`) to `iam_engineer`.
 */
export function createDebuggerTools(ctx: DebuggerToolsContext) {
  const canInspectSensitive = canViewSensitiveDetails(ctx.user.role);
  const safeTrace = redactTraceForRole(ctx.trace, ctx.user.role);
  const safeJourney = redactJourneyForRole(ctx.journey, ctx.user.role);

  const getNodeConfigTool = tool({
    description:
      'Inspect a journey node configuration, outcomes, PageNode child collectors, and inner-tree target by nodeId (across both root and nested inner trees).',
    inputSchema: z.object({
      nodeId: z
        .string()
        .trim()
        .min(1)
        .describe('The AIC node ID (or static ID like startNode) to inspect'),
    }),
    execute: async ({ nodeId }) => {
      const matchingSteps = safeTrace.steps.filter((s) => s.nodeId === nodeId);
      const resolved = resolveNodeContextInBundle(
        safeJourney,
        safeJourney,
        nodeId,
        matchingSteps,
      );

      const isKnownStatic =
        nodeId === 'startNode' ||
        nodeId === AIC_SUCCESS_NODE_ID ||
        nodeId === AIC_FAILURE_NODE_ID;
      const existsInBundle = resolved ? nodeExistsInBundle(resolved.bundle, nodeId) : false;

      if (!resolved || (!existsInBundle && matchingSteps.length === 0 && !isKnownStatic)) {
        return {
          found: false,
          nodeId,
          error: `Node "${nodeId}" was not found in journey bundle "${safeJourney.treeName}" or its nested trees.`,
        };
      }

      const rawConfig =
        Object.keys(resolved.nodeConfig).length > 0 ? resolved.nodeConfig : resolved.treeMeta;
      const { scriptsJson: _omittedScripts, ...safeConfig } = rawConfig;
      void _omittedScripts;

      return {
        found: true,
        nodeId: resolved.nodeId,
        treeName: resolved.treeName,
        displayName: resolved.displayName,
        nodeType: resolved.nodeType,
        isStatic: resolved.isStatic,
        outcomes: resolved.outcomes.map(([outcome, targetNodeId]) => ({
          outcome,
          targetNodeId,
        })),
        config: safeConfig,
        pageChildren: resolved.pageChildren,
        innerTreeName: resolved.innerTreeName,
        hasNestedTree: resolved.hasNestedTree,
        scriptId: resolved.scriptId,
      };
    },
  });

  const getStepLogsTool = tool({
    description:
      'Inspect a specific trace step and its correlated debug logs across configured PingOne AIC log sources (am-everything, idm-everything, etc.) by 1-based stepIndex. Raw debug payloads are included only for iam_engineer.',
    inputSchema: z.object({
      stepIndex: z
        .number()
        .int()
        .min(0)
        .describe('1-based step number from the journey trace (step.index)'),
    }),
    execute: async ({ stepIndex }) => {
      const step =
        safeTrace.steps.find((s) => s.index === stepIndex) ??
        (stepIndex === 0 ? safeTrace.steps[0] : undefined);

      if (!step) {
        return {
          found: false,
          stepIndex,
          totalSteps: safeTrace.steps.length,
          error: `Step ${stepIndex} was not found in trace "${safeTrace.run.trackingId}".`,
        };
      }

      const debugLogs = step.debugLogs.map((log) => {
        if (canInspectSensitive) {
          return {
            timestamp: log.timestamp,
            level: log.level,
            source: log.source,
            ...(log.logSource ? { logSource: log.logSource } : {}),
            transactionId: log.transactionId,
            message: log.message,
            ...(log.rawPayload !== undefined ? { rawPayload: log.rawPayload } : {}),
          };
        }
        return {
          timestamp: log.timestamp,
          level: log.level,
          source: log.source,
          ...(log.logSource ? { logSource: log.logSource } : {}),
          transactionId: log.transactionId,
          message: log.message,
        };
      });

      return {
        found: true,
        redactedForRole: safeTrace.redactedForRole,
        step: {
          index: step.index,
          timestamp: step.timestamp,
          durationFromPrevMs: step.durationFromPrevMs,
          nodeId: step.nodeId,
          displayName: step.displayName,
          nodeType: step.nodeType,
          nodeOutcome: step.nodeOutcome,
          transactionId: step.transactionId,
          loopCount: step.loopCount,
          isFailure: step.isFailure,
          debugLogs,
        },
      };
    },
  });

  const getUserMfaDevicesTool = tool({
    description:
      'Inspect the sanitized IDM account status (locked/expired) and enrolled 2FA devices (WebAuthn passkey, OATH TOTP, Push, Bound) for the trace user or a specified user identifier.',
    inputSchema: z.object({
      userId: z
        .string()
        .trim()
        .min(1)
        .optional()
        .describe('Optional username, email, or IDM user ID; defaults to the trace principal.'),
    }),
    execute: async ({ userId }) => {
      const requested = userId?.trim();
      if (
        ctx.snapshot &&
        (!requested ||
          requested.toLowerCase() === ctx.snapshot.id.toLowerCase() ||
          requested.toLowerCase() === ctx.snapshot.userName.toLowerCase() ||
          (ctx.snapshot.mail && requested.toLowerCase() === ctx.snapshot.mail.toLowerCase()))
      ) {
        return {
          found: true,
          snapshot: sanitizeSnapshotForAi(ctx.snapshot),
        };
      }

      const targetIdentifier = requested || safeTrace.run.principal?.trim() || '';
      if (!targetIdentifier) {
        return {
          found: false,
          error: 'No user identifier is available for this trace.',
        };
      }

      try {
        const cleanUserId = assertSafePathSegment(targetIdentifier, 'User ID', 'INVALID_USER_ID');
        await ctx.onAuditLookup?.({
          action: 'ai.tool.user_snapshot',
          targetIdentifier: cleanUserId,
        });
        let resolvedSnapshot: UserSnapshot | null = null;
        if (ctx.lookupUserSnapshot) {
          resolvedSnapshot = await ctx.lookupUserSnapshot(cleanUserId);
        } else if (ctx.tenantId === DEMO_TENANT_ID) {
          resolvedSnapshot = getDemoUserSnapshot(cleanUserId);
        }

        if (!resolvedSnapshot) {
          return {
            found: false,
            userId: cleanUserId,
            error: `No user snapshot found for "${cleanUserId}".`,
          };
        }

        return {
          found: true,
          snapshot: sanitizeSnapshotForAi(resolvedSnapshot),
        };
      } catch (err) {
        const safeErr = sanitizeToolError(err, 'Unable to fetch user MFA device snapshot.');
        return {
          found: false,
          ...safeErr,
        };
      }
    },
  });

  const listOtherRunsForUserTool = tool({
    description:
      'List recent authentication journey runs for the inspected user to compare failures, retries, or successful logins across runs.',
    inputSchema: z.object({
      userQuery: z
        .string()
        .trim()
        .min(1)
        .optional()
        .describe('Optional username, email, or user ID; defaults to the trace principal.'),
      limit: z
        .number()
        .int()
        .min(1)
        .max(25)
        .optional()
        .describe('Maximum number of recent runs to return (default 10).'),
    }),
    execute: async ({ userQuery, limit }) => {
      const query = (
        userQuery?.trim() ||
        safeTrace.run.principal ||
        ctx.snapshot?.userName ||
        ''
      ).trim();
      if (!query) {
        return {
          found: false,
          runs: [],
          error: 'No principal or user query is available for this run.',
        };
      }

      try {
        await ctx.onAuditLookup?.({
          action: 'ai.tool.runs_search',
          targetIdentifier: query,
        });
        const window = resolveOtherRunsWindow(safeTrace);
        const runs = await ctx.logProvider.searchRuns({
          query,
          queryType: 'user',
          ...window,
          limit: limit ?? 10,
        });
        return {
          found: true,
          query,
          runs,
        };
      } catch (err) {
        const safeErr = sanitizeToolError(err, 'Unable to search recent runs for this user.');
        return {
          found: false,
          runs: [],
          ...safeErr,
        };
      }
    },
  });

  const baseTools = {
    get_node_config: getNodeConfigTool,
    get_step_logs: getStepLogsTool,
    get_user_mfa_devices: getUserMfaDevicesTool,
    list_other_runs_for_user: listOtherRunsForUserTool,
  };

  const getNodeScriptSourceTool = tool({
    description:
      'Inspect the decoded JavaScript/Groovy script source for a ScriptedDecisionNode (IAM Engineer only).',
    inputSchema: z.object({
      nodeId: z
        .string()
        .trim()
        .min(1)
        .describe('The ScriptedDecisionNode ID to retrieve decoded script source for'),
    }),
    execute: async ({ nodeId }) => {
      if (!canViewSensitiveDetails(ctx.user.role)) {
        return {
          found: false,
          nodeId,
          error: 'ROLE_RESTRICTED',
          message: 'Script source inspection requires the iam_engineer role.',
        };
      }

      const matchingSteps = safeTrace.steps.filter((s) => s.nodeId === nodeId);
      const resolved = resolveNodeContextInBundle(
        safeJourney,
        safeJourney,
        nodeId,
        matchingSteps,
      );

      if (!resolved || !nodeExistsInBundle(resolved.bundle, nodeId)) {
        return {
          found: false,
          nodeId,
          error: `Node "${nodeId}" was not found in journey bundle "${safeJourney.treeName}".`,
        };
      }

      if (!resolved.decodedScript) {
        return {
          found: false,
          nodeId: resolved.nodeId,
          treeName: resolved.treeName,
          displayName: resolved.displayName,
          nodeType: resolved.nodeType,
          scriptId: resolved.scriptId,
          error: 'No decoded script is attached to this node in the journey bundle.',
        };
      }

      return {
        found: true,
        nodeId: resolved.nodeId,
        treeName: resolved.treeName,
        displayName: resolved.displayName,
        nodeType: resolved.nodeType,
        scriptId: resolved.scriptId,
        scriptName: resolved.decodedScript.name,
        language: resolved.decodedScript.language,
        ...(resolved.decodedScript.context ? { context: resolved.decodedScript.context } : {}),
        ...(resolved.decodedScript.description
          ? { description: resolved.decodedScript.description }
          : {}),
        script: resolved.decodedScript.script,
        lineCount: resolved.decodedScript.script.split('\n').length,
      };
    },
  });

  if (canInspectSensitive) {
    return {
      ...baseTools,
      get_node_script_source: getNodeScriptSourceTool,
    };
  }

  return baseTools as typeof baseTools & {
    get_node_script_source?: typeof getNodeScriptSourceTool;
  };
}
