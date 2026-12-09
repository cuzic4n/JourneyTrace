import { NextResponse } from 'next/server';
import { z } from 'zod';
import { handleAicRouteError } from '@/lib/aic/errors';
import { dispatchAlertWebhook, evaluateAlertRuns } from '@/lib/alerts/evaluator';
import {
  getAlertRuleWithSecret,
  recordAlertEvaluationResult,
} from '@/lib/alerts/repository';
import { recordAuditLog } from '@/lib/audit';
import { HttpRequestError, requireRole } from '@/lib/auth/rbac';
import { AicLogProvider } from '@/lib/logs/aic-provider';
import {
  assertTenantActiveForLiveCall,
  getTenantWithSecrets,
} from '@/lib/tenants/repository';

export const dynamic = 'force-dynamic';

const evaluateBodySchema = z
  .object({
    forceTest: z.boolean().optional().default(false),
  })
  .optional();

interface RouteContext {
  params: Promise<{ id: string }>;
}

export async function POST(request: Request, context: RouteContext) {
  try {
    const actor = await requireRole(['iam_engineer']);
    const { id } = await context.params;
    const rawBody = await request.json().catch(() => ({}));
    const parsed = evaluateBodySchema.parse(rawBody);
    const forceTest = Boolean(parsed?.forceTest);

    const rule = await getAlertRuleWithSecret(id);
    if (!rule) {
      throw new HttpRequestError(404, 'Alert rule not found', 'NOT_FOUND');
    }

    const tenant = await getTenantWithSecrets(rule.tenantId);
    if (!tenant) {
      throw new HttpRequestError(404, 'Tenant not found', 'TENANT_NOT_FOUND');
    }
    assertTenantActiveForLiveCall(tenant);

    const now = new Date();
    const endMs = now.getTime();
    const beginMs = endMs - rule.windowMinutes * 60_000;

    const provider = new AicLogProvider(tenant);
    const runs = await provider.searchRuns({
      query: '',
      beginTime: new Date(beginMs).toISOString(),
      endTime: new Date(endMs).toISOString(),
      treeName: rule.treeName ?? undefined,
      limit: 200,
    });

    const baseEvaluation = evaluateAlertRuns(
      {
        id: rule.id,
        name: rule.name,
        tenantName: tenant.name,
        treeName: rule.treeName,
        windowMinutes: rule.windowMinutes,
        failureRateThresholdPct: rule.failureRateThresholdPct,
        minRuns: rule.minRuns,
      },
      runs,
      { isTest: false, now },
    );
    const evaluation =
      forceTest && !baseEvaluation.triggered
        ? evaluateAlertRuns(
            {
              id: rule.id,
              name: rule.name,
              tenantName: tenant.name,
              treeName: rule.treeName,
              windowMinutes: rule.windowMinutes,
              failureRateThresholdPct: rule.failureRateThresholdPct,
              minRuns: rule.minRuns,
            },
            runs,
            { isTest: true, now },
          )
        : baseEvaluation;

    let webhookSent = false;
    let webhookStatus: number | null = null;
    if (evaluation.triggered || forceTest) {
      const dispatch = await dispatchAlertWebhook(rule.webhookUrl, evaluation.webhookPayload);
      webhookSent = dispatch.delivered;
      webhookStatus = dispatch.status;
    }

    const updatedRule = await recordAlertEvaluationResult(rule.id, {
      triggered: evaluation.triggered,
      status: evaluation.triggered ? 'triggered' : forceTest ? 'test_sent' : 'ok',
      summary: evaluation.summary,
    });

    await recordAuditLog({
      actor,
      tenantId: tenant.id,
      action: 'alert.evaluate',
      treeName: rule.treeName ?? undefined,
    });

    return NextResponse.json(
      {
        rule: updatedRule,
        evaluation,
        webhookSent,
        webhookStatus,
      },
      { status: 200 },
    );
  } catch (err) {
    return handleAicRouteError(err);
  }
}
