import { NextResponse } from 'next/server';
import { z } from 'zod';
import { recordAuditLog } from '@/lib/audit';
import {
  HttpRequestError,
  handleRouteError,
  requireRole,
  requireSession,
} from '@/lib/auth/rbac';
import {
  assertNotDemoTenant,
  DEMO_SAFE_TENANT,
  DEMO_SCHEDULE_STATUS,
  DEMO_TENANT_ID,
} from '@/lib/fixtures/fixture-provider';
import { debugLogSourcesSchema } from '@/lib/logs/sources';
import { deleteTenant, getTenantSafe, updateTenant } from '@/lib/tenants/repository';
import { evaluateTenantSchedule, tenantScheduleSchema } from '@/lib/tenants/schedule';

export const dynamic = 'force-dynamic';

const updateTenantBodySchema = z.object({
  name: z.string().trim().min(1, 'Tenant name cannot be empty').max(120).optional(),
  fqdn: z.string().trim().min(1, 'Tenant FQDN cannot be empty').max(255).optional(),
  realm: z.string().trim().min(1, 'Realm cannot be empty').max(64).optional(),
  additionalRealms: z.array(z.string().trim().min(1).max(64)).max(20).nullable().optional(),
  serviceAccountId: z
    .string()
    .trim()
    .min(1, 'Service Account ID cannot be empty')
    .max(255)
    .optional(),
  serviceAccountJwk: z.string().nullable().optional(),
  logApiKey: z.string().trim().min(1, 'Log API key cannot be empty').max(255).optional(),
  logApiSecret: z.string().nullable().optional(),
  managedUserObject: z.string().trim().max(120).nullable().optional(),
  usernameAttribute: z.string().trim().max(120).nullable().optional(),
  emailAttribute: z.string().trim().max(120).nullable().optional(),
  isActive: z.boolean().optional(),
  schedule: tenantScheduleSchema.nullable().optional(),
  logSources: debugLogSourcesSchema.nullable().optional(),
});

interface RouteContext {
  params: Promise<{ id: string }>;
}

export async function GET(_request: Request, context: RouteContext) {
  try {
    await requireSession();
    const { id } = await context.params;

    if (id === DEMO_TENANT_ID) {
      return NextResponse.json(
        {
          tenant: {
            ...DEMO_SAFE_TENANT,
            scheduleStatus: DEMO_SCHEDULE_STATUS,
          },
        },
        { status: 200 },
      );
    }

    const tenant = await getTenantSafe(id);
    if (!tenant) {
      throw new HttpRequestError(404, 'Tenant not found', 'TENANT_NOT_FOUND');
    }

    return NextResponse.json(
      {
        tenant: {
          ...tenant,
          scheduleStatus: evaluateTenantSchedule(tenant.schedule, tenant.isActive),
        },
      },
      { status: 200 },
    );
  } catch (err) {
    return handleRouteError(err);
  }
}

export async function PATCH(request: Request, context: RouteContext) {
  try {
    const actor = await requireRole(['iam_engineer']);
    const { id } = await context.params;
    assertNotDemoTenant(id);

    const body = await request.json();
    const parsed = updateTenantBodySchema.parse(body);

    const updated = await updateTenant(id, parsed);
    if (!updated) {
      throw new HttpRequestError(404, 'Tenant not found', 'TENANT_NOT_FOUND');
    }

    await recordAuditLog({
      actor,
      tenantId: updated.id,
      action: 'tenant.update',
    });

    return NextResponse.json(
      {
        tenant: {
          ...updated,
          scheduleStatus: evaluateTenantSchedule(updated.schedule, updated.isActive),
        },
      },
      { status: 200 },
    );
  } catch (err) {
    return handleRouteError(err);
  }
}

export async function DELETE(_request: Request, context: RouteContext) {
  try {
    const actor = await requireRole(['iam_engineer']);
    const { id } = await context.params;
    assertNotDemoTenant(id);

    const deleted = await deleteTenant(id);
    if (!deleted) {
      throw new HttpRequestError(404, 'Tenant not found', 'TENANT_NOT_FOUND');
    }

    await recordAuditLog({
      actor,
      tenantId: id,
      action: 'tenant.delete',
    });

    return NextResponse.json({ deleted: true, id }, { status: 200 });
  } catch (err) {
    return handleRouteError(err);
  }
}
