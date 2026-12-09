import { NextResponse } from 'next/server';
import { z } from 'zod';
import { createAlertRule, listAlertRulesSafe } from '@/lib/alerts/repository';
import { recordAuditLog } from '@/lib/audit';
import { handleRouteError, requireRole } from '@/lib/auth/rbac';
import { getTenantSafe } from '@/lib/tenants/repository';
import { HttpRequestError } from '@/lib/auth/rbac';

export const dynamic = 'force-dynamic';

const createAlertSchema = z.object({
  tenantId: z.string().uuid('Select a valid live tenant'),
  name: z.string().trim().min(1, 'Alert rule name is required').max(120),
  treeName: z.string().trim().max(200).nullable().optional(),
  windowMinutes: z.number().int().min(5).max(1440).default(15),
  failureRateThresholdPct: z.number().int().min(1).max(100).default(25),
  minRuns: z.number().int().min(1).max(1000).default(5),
  webhookUrl: z.string().trim().url('Webhook must be a valid HTTPS URL').max(500),
  enabled: z.boolean().optional().default(true),
});

export async function GET() {
  try {
    await requireRole(['iam_engineer']);
    const rules = await listAlertRulesSafe();
    return NextResponse.json({ rules }, { status: 200 });
  } catch (err) {
    return handleRouteError(err);
  }
}

export async function POST(request: Request) {
  try {
    const actor = await requireRole(['iam_engineer']);
    const body = await request.json();
    const parsed = createAlertSchema.parse(body);

    const tenant = await getTenantSafe(parsed.tenantId);
    if (!tenant) {
      throw new HttpRequestError(404, 'Tenant not found', 'TENANT_NOT_FOUND');
    }

    const rule = await createAlertRule({
      ...parsed,
      createdBy: actor.id,
    });

    await recordAuditLog({
      actor,
      tenantId: tenant.id,
      action: 'alert.create',
      treeName: rule.treeName ?? undefined,
    });

    return NextResponse.json({ rule }, { status: 201 });
  } catch (err) {
    return handleRouteError(err);
  }
}
