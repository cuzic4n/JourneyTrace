import { NextResponse } from 'next/server';
import { decodeRouteParam, handleAicRouteError } from '@/lib/aic/errors';
import { fetchAndCacheJourney } from '@/lib/aic/journeys';
import { recordAuditLog } from '@/lib/audit';
import { HttpRequestError, requireRole } from '@/lib/auth/rbac';
import { assertNotDemoTenant } from '@/lib/fixtures/fixture-provider';
import {
  assertTenantActiveForLiveCall,
  getTenantWithSecrets,
} from '@/lib/tenants/repository';

export const dynamic = 'force-dynamic';

interface RouteContext {
  params: Promise<{ id: string; treeName: string }>;
}

export async function POST(_request: Request, context: RouteContext) {
  try {
    const actor = await requireRole(['iam_engineer']);
    const { id, treeName: rawTreeName } = await context.params;
    const treeName = decodeRouteParam(rawTreeName);

    if (!treeName) {
      throw new HttpRequestError(400, 'Journey tree name is required', 'INVALID_TREE_NAME');
    }

    assertNotDemoTenant(id);

    const tenant = await getTenantWithSecrets(id);
    if (!tenant) {
      throw new HttpRequestError(404, 'Tenant not found', 'TENANT_NOT_FOUND');
    }
    assertTenantActiveForLiveCall(tenant);

    const journey = await fetchAndCacheJourney(tenant, treeName, { force: true });

    await recordAuditLog({
      actor,
      tenantId: tenant.id,
      action: 'journey.sync',
      treeName,
    });

    return NextResponse.json({ journey, source: 'live' }, { status: 200 });
  } catch (err) {
    return handleAicRouteError(err);
  }
}
