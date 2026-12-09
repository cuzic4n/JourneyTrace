import {
  convertToModelMessages,
  safeValidateUIMessages,
  stepCountIs,
  streamText,
  type ToolSet,
} from 'ai';
import { z } from 'zod';
import { AicApiError, AicTenantAsleepError, assertSafePathSegment, handleAicRouteError } from '@/lib/aic/errors';
import {
  fetchAndCacheJourney,
  getCachedJourneyForRole,
  redactJourneyForRole,
  type JourneyBundle,
} from '@/lib/aic/journeys';
import { getUserSnapshot, type UserSnapshot } from '@/lib/aic/users';
import { resolveAiModel } from '@/lib/ai/model';
import { buildDebuggerSystemPrompt } from '@/lib/ai/system-prompt';
import { createDebuggerTools } from '@/lib/ai/tools';
import { recordAuditLog } from '@/lib/audit';
import {
  canViewSensitiveDetails,
  HttpAuthError,
  HttpRequestError,
  requireSession,
} from '@/lib/auth/rbac';
import {
  DEMO_SAFE_TENANT,
  DEMO_TENANT_ID,
  FixtureLogProvider,
  getDemoJourney,
  getDemoUserSnapshot,
} from '@/lib/fixtures/fixture-provider';
import { AicLogProvider } from '@/lib/logs/aic-provider';
import { resolveTimeWindow } from '@/lib/logs/chunker';
import { redactTraceForRole } from '@/lib/logs/correlator';
import type { LogProvider } from '@/lib/logs/provider';
import { debugLogSourcesSchema } from '@/lib/logs/sources';
import {
  assertTenantActiveForLiveCall,
  getTenantWithSecrets,
  type TenantWithSecrets,
} from '@/lib/tenants/repository';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

const aiDebugRequestSchema = z.object({
  tenantId: z.string().trim().min(1, 'tenantId is required'),
  trackingId: z.string().trim().min(1, 'trackingId is required'),
  treeName: z.string().trim().optional(),
  beginTime: z.string().trim().optional(),
  endTime: z.string().trim().optional(),
  selectedNodeId: z.string().trim().nullable().optional(),
  activeStepIndex: z.number().int().min(0).nullable().optional(),
  provider: z.enum(['google', 'openai', 'anthropic']).optional(),
  model: z.string().trim().min(1).max(120).optional(),
  debugSources: debugLogSourcesSchema.optional(),
  messages: z
    .array(z.unknown())
    .min(1, 'At least one chat message is required')
    .max(60, 'Too many chat messages in request'),
});

function buildEmptyJourneyFallback(treeName: string, realm: string): JourneyBundle {
  return {
    treeName,
    realm,
    rev: '0',
    treeJson: {},
    nodesJson: {},
    scriptsJson: {},
    nestedTrees: {},
  };
}

function assertSafeClientMessages(rawMessages: unknown[], allowSensitiveTools: boolean): void {
  for (const msg of rawMessages) {
    if (!msg || typeof msg !== 'object' || Array.isArray(msg)) {
      throw new HttpRequestError(400, 'Invalid chat message entry', 'VALIDATION_ERROR');
    }
    const record = msg as Record<string, unknown>;
    if (record.role === 'system') {
      throw new HttpRequestError(400, 'Client system messages are not allowed', 'VALIDATION_ERROR');
    }
    if (!allowSensitiveTools && Array.isArray(record.parts)) {
      for (const rawPart of record.parts) {
        if (!rawPart || typeof rawPart !== 'object' || Array.isArray(rawPart)) {
          continue;
        }
        const part = rawPart as Record<string, unknown>;
        if (
          part.type === 'tool-get_node_script_source' ||
          (part.type === 'dynamic-tool' && part.toolName === 'get_node_script_source')
        ) {
          throw new HttpAuthError(
            403,
            'Script source tool access is restricted to IAM engineers',
            'FORBIDDEN',
          );
        }
      }
    }
  }
}

export async function POST(request: Request) {
  try {
    const actor = await requireSession();
    const rawBody = (await request.json()) as unknown;
    const parsed = aiDebugRequestSchema.parse(rawBody);

    const trackingId = assertSafePathSegment(
      parsed.trackingId,
      'Tracking ID',
      'INVALID_TRACKING_ID',
    );
    const tenantId = assertSafePathSegment(parsed.tenantId, 'Tenant ID', 'INVALID_TENANT_ID');

    const allowSensitive = canViewSensitiveDetails(actor.role);
    assertSafeClientMessages(parsed.messages, allowSensitive);

    const window = resolveTimeWindow({
      beginTime: parsed.beginTime || undefined,
      endTime: parsed.endTime || undefined,
    });

    let logProvider: LogProvider;
    let tenant: TenantWithSecrets | null = null;
    let tenantName: string;
    let isDemo = false;
    let auditTenantId: string;

    if (tenantId === DEMO_TENANT_ID) {
      isDemo = true;
      tenantName = DEMO_SAFE_TENANT.name;
      auditTenantId = DEMO_TENANT_ID;
      logProvider = new FixtureLogProvider();
    } else {
      tenant = await getTenantWithSecrets(tenantId);
      if (!tenant) {
        throw new HttpRequestError(404, 'Tenant not found', 'TENANT_NOT_FOUND');
      }
      assertTenantActiveForLiveCall(tenant);
      tenantName = tenant.name;
      auditTenantId = tenant.id;
      logProvider = new AicLogProvider(tenant);
    }

    const model = resolveAiModel(process.env, {
      provider: parsed.provider,
      model: parsed.model,
    });

    const rawTrace = await logProvider.getRunTrace({
      trackingId,
      role: actor.role,
      beginTime: window.beginTime,
      endTime: window.endTime,
      ...(parsed.debugSources !== undefined ? { debugSources: parsed.debugSources } : {}),
    });
    const trace = redactTraceForRole(rawTrace, actor.role);

    const candidateTree =
      trace.run.treeName && trace.run.treeName !== 'Unknown'
        ? trace.run.treeName
        : parsed.treeName || '';
    const treeName =
      candidateTree && candidateTree !== 'Unknown'
        ? assertSafePathSegment(candidateTree, 'Journey tree name', 'INVALID_TREE_NAME')
        : 'Unknown';

    let journey: JourneyBundle | null = null;
    if (treeName !== 'Unknown') {
      if (isDemo) {
        journey = getDemoJourney(treeName, actor.role);
      } else if (tenant) {
        journey = await getCachedJourneyForRole(tenant, treeName, actor.role);
        if (!journey) {
          try {
            const liveBundle = await fetchAndCacheJourney(tenant, treeName);
            journey = redactJourneyForRole(liveBundle, actor.role);
          } catch (err) {
            if (err instanceof AicTenantAsleepError) {
              throw err;
            }
            if (!(err instanceof AicApiError && err.status === 404)) {
              throw err;
            }
          }
        }
      }
    }

    const safeJourney = journey
      ? redactJourneyForRole(journey, actor.role)
      : buildEmptyJourneyFallback(treeName, tenant?.realm || 'alpha');

    let snapshot: UserSnapshot | null = null;
    if (trace.run.principal) {
      if (isDemo) {
        snapshot = getDemoUserSnapshot(trace.run.principal);
      } else if (tenant) {
        try {
          snapshot = await getUserSnapshot(tenant, trace.run.principal);
        } catch (err) {
          if (err instanceof AicTenantAsleepError) {
            throw err;
          }
          snapshot = null;
        }
      }
    }

    const lookupUserSnapshot = async (userId: string): Promise<UserSnapshot | null> => {
      if (isDemo) {
        return getDemoUserSnapshot(userId);
      }
      if (!tenant) {
        return null;
      }
      return getUserSnapshot(tenant, userId);
    };

    const tools = createDebuggerTools({
      user: actor,
      tenantId: auditTenantId,
      treeName,
      trace,
      journey: safeJourney,
      snapshot,
      logProvider,
      lookupUserSnapshot,
      onAuditLookup: async ({ action, targetIdentifier }) => {
        await recordAuditLog({
          actor,
          tenantId: auditTenantId,
          action,
          targetIdentifier,
          trackingId,
          treeName,
        });
      },
    });

    const toolSet = tools as ToolSet;

    const validation = await safeValidateUIMessages({
      messages: parsed.messages,
      tools: toolSet as Parameters<typeof safeValidateUIMessages>[0]['tools'],
    });
    if (!validation.success) {
      throw new HttpRequestError(400, 'Invalid chat message payload', 'VALIDATION_ERROR');
    }

    await recordAuditLog({
      actor,
      tenantId: auditTenantId,
      action: 'ai.debug',
      ...(trace.run.principal ? { targetIdentifier: trace.run.principal } : {}),
      trackingId,
      treeName,
    });

    const system = buildDebuggerSystemPrompt({
      user: actor,
      tenantName,
      isDemo,
      trace,
      journey: safeJourney,
      snapshot,
      selectedNodeId: parsed.selectedNodeId ?? null,
      activeStepIndex: parsed.activeStepIndex ?? null,
    });

    const modelMessages = await convertToModelMessages(validation.data, {
      tools: toolSet,
      ignoreIncompleteToolCalls: true,
    });

    const result = streamText({
      model,
      system,
      messages: modelMessages,
      tools: toolSet,
      stopWhen: stepCountIs(5),
    });

    return result.toUIMessageStreamResponse({
      onError: (err) => {
        console.error('AI Debugger stream error:', err);
        return 'Unable to complete AI analysis. Verify your AI provider API key and try again.';
      },
    });
  } catch (err) {
    return handleAicRouteError(err);
  }
}
