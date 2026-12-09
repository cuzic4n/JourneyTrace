import { NextResponse } from 'next/server';
import { z } from 'zod';
import { recordAuditLog } from '@/lib/audit';
import {
  handleRouteError,
  requireRole,
  requireSession,
} from '@/lib/auth/rbac';
import {
  assertNotDemoTenant,
  DEMO_SAFE_TENANT,
  DEMO_SCHEDULE_STATUS,
} from '@/lib/fixtures/fixture-provider';
import { debugLogSourcesSchema } from '@/lib/logs/sources';
import { createTenant, listTenantsSafe } from '@/lib/tenants/repository';
import { evaluateTenantSchedule, tenantScheduleSchema } from '@/lib/tenants/schedule';

export const dynamic = 'force-dynamic';

const createTenantBodySchema = z.object({
  name: z.string().trim().min(1, 'Tenant name is required').max(120),
  fqdn: z.string().trim().min(1, 'Tenant FQDN is required').max(255),
  realm: z.string().trim().min(1).max(64).optional(),
  additionalRealms: z.array(z.string().trim().min(1).max(64)).max(20).nullable().optional(),
  serviceAccountId: z.string().trim().min(1, 'Service Account ID is required').max(255),
  serviceAccountJwk: z.string().trim().min(1, 'Service Account JWK is required'),
  logApiKey: z.string().trim().min(1, 'Log API key is required').max(255),
  logApiSecret: z.string().trim().min(1, 'Log API secret is required'),
  managedUserObject: z.string().trim().max(120).nullable().optional(),
  usernameAttribute: z.string().trim().max(120).nullable().optional(),
  emailAttribute: z.string().trim().max(120).nullable().optional(),
  isActive: z.boolean().optional(),
  schedule: tenantScheduleSchema.nullable().optional(),
  logSources: debugLogSourcesSchema.nullable().optional(),
});

export async function GET() {
  try {
    await requireSession();
    const tenantList = await listTenantsSafe();
    const now = new Date();
    return NextResponse.json(
      {
        tenants: [
          ...tenantList.map((tenant) => ({
            ...tenant,
            scheduleStatus: evaluateTenantSchedule(tenant.schedule, tenant.isActive, now),
          })),
          {
            ...DEMO_SAFE_TENANT,
            scheduleStatus: DEMO_SCHEDULE_STATUS,
          },
        ],
      },
      { status: 200 },
    );
  } catch (err) {
    return handleRouteError(err);
  }
}

export async function POST(request: Request) {
  try {
    const actor = await requireRole(['iam_engineer']);
    const body = (await request.json()) as unknown;

    if (
      body &&
      typeof body === 'object' &&
      !Array.isArray(body) &&
      'id' in body &&
      typeof (body as { id?: unknown }).id === 'string'
    ) {
      assertNotDemoTenant((body as { id: string }).id);
    }

    const parsed = createTenantBodySchema.parse(body);
    assertNotDemoTenant(parsed.name);

    const tenant = await createTenant({
      ...parsed,
      createdBy: actor.id,
    });

    await recordAuditLog({
      actor,
      tenantId: tenant.id,
      action: 'tenant.create',
    });

    return NextResponse.json(
      {
        tenant: {
          ...tenant,
          scheduleStatus: evaluateTenantSchedule(tenant.schedule, tenant.isActive),
        },
      },
      { status: 201 },
    );
  } catch (err) {
    return handleRouteError(err);
  }
}
