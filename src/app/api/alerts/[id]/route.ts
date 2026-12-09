import { NextResponse } from 'next/server';
import { z } from 'zod';
import { deleteAlertRule, updateAlertRule } from '@/lib/alerts/repository';
import { recordAuditLog } from '@/lib/audit';
import { handleRouteError, HttpRequestError, requireRole } from '@/lib/auth/rbac';

export const dynamic = 'force-dynamic';

const updateAlertSchema = z.object({
  name: z.string().trim().min(1).max(120).optional(),
  treeName: z.string().trim().max(200).nullable().optional(),
  windowMinutes: z.number().int().min(5).max(1440).optional(),
  failureRateThresholdPct: z.number().int().min(1).max(100).optional(),
  minRuns: z.number().int().min(1).max(1000).optional(),
  webhookUrl: z.string().trim().max(500).nullable().optional(),
  enabled: z.boolean().optional(),
});

interface RouteContext {
  params: Promise<{ id: string }>;
}

export async function PATCH(request: Request, context: RouteContext) {
  try {
    const actor = await requireRole(['iam_engineer']);
    const { id } = await context.params;
    const body = await request.json();
    const parsed = updateAlertSchema.parse(body);

    const rule = await updateAlertRule(id, parsed);
    if (!rule) {
      throw new HttpRequestError(404, 'Alert rule not found', 'NOT_FOUND');
    }

    await recordAuditLog({
      actor,
      tenantId: rule.tenantId,
      action: 'alert.update',
      treeName: rule.treeName ?? undefined,
    });

    return NextResponse.json({ rule }, { status: 200 });
  } catch (err) {
    return handleRouteError(err);
  }
}

export async function DELETE(_request: Request, context: RouteContext) {
  try {
    const actor = await requireRole(['iam_engineer']);
    const { id } = await context.params;
    const deleted = await deleteAlertRule(id);
    if (!deleted) {
      throw new HttpRequestError(404, 'Alert rule not found', 'NOT_FOUND');
    }

    await recordAuditLog({
      actor,
      action: 'alert.delete',
    });

    return NextResponse.json({ deleted: true, id }, { status: 200 });
  } catch (err) {
    return handleRouteError(err);
  }
}
