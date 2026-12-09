import { NextResponse } from 'next/server';
import { decodeRouteParam, handleAicRouteError } from '@/lib/aic/errors';
import { fetchAndCacheJourney } from '@/lib/aic/journeys';
import { recordAuditLog } from '@/lib/audit';
import { HttpRequestError, requireRole } from '@/lib/auth/rbac';
import { assertNotDemoTenant } from '@/lib/fixtures/fixture-provider';
import {
  assertTenantActiveForLiveCall,
  getTenantWithSecrets,
  withTenantRealm,
} from '@/lib/tenants/repository';

export const dynamic = 'force-dynamic';

interface RouteContext {
  params: Promise<{ id: string; treeName: string }>;
}

export async function POST(request: Request, context: RouteContext) {
  try {
    const actor = await requireRole(['iam_engineer']);
    const { id, treeName: rawTreeName } = await context.params;
    const treeName = decodeRouteParam(rawTreeName);
    const requestedRealm = new URL(request.url).searchParams.get('realm');

    if (!treeName) {
      throw new HttpRequestError(400, 'Journey tree name is required', 'INVALID_TREE_NAME');
    }

    assertNotDemoTenant(id);

    const rawTenant = await getTenantWithSecrets(id);
    if (!rawTenant) {
      throw new HttpRequestError(404, 'Tenant not found', 'TENANT_NOT_FOUND');
    }
    const tenant = withTenantRealm(rawTenant, requestedRealm);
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
