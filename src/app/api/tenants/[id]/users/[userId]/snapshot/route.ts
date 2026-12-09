import { NextResponse } from 'next/server';
import { decodeRouteParam, handleAicRouteError } from '@/lib/aic/errors';
import { getUserSnapshot, type UserSnapshot } from '@/lib/aic/users';
import { recordAuditLog } from '@/lib/audit';
import { HttpRequestError, requireSession } from '@/lib/auth/rbac';
import { DEMO_TENANT_ID, getDemoUserSnapshot } from '@/lib/fixtures/fixture-provider';
import {
  assertTenantActiveForLiveCall,
  getTenantWithSecrets,
  withTenantRealm,
} from '@/lib/tenants/repository';

export const dynamic = 'force-dynamic';

interface RouteContext {
  params: Promise<{ id: string; userId: string }>;
}

export async function GET(request: Request, context: RouteContext) {
  try {
    const actor = await requireSession();
    const { id, userId: rawUserId } = await context.params;
    const userId = decodeRouteParam(rawUserId);
    const requestedRealm = new URL(request.url).searchParams.get('realm');

    if (!userId) {
      throw new HttpRequestError(400, 'User ID is required', 'INVALID_USER_ID');
    }

    let snapshot: UserSnapshot;
    if (id === DEMO_TENANT_ID) {
      const demoSnapshot = getDemoUserSnapshot(userId);
      if (!demoSnapshot) {
        throw new HttpRequestError(404, 'User not found in Demo Sandbox', 'USER_NOT_FOUND');
      }
      snapshot = demoSnapshot;
    } else {
      const rawTenant = await getTenantWithSecrets(id);
      if (!rawTenant) {
        throw new HttpRequestError(404, 'Tenant not found', 'TENANT_NOT_FOUND');
      }
      const tenant = withTenantRealm(rawTenant, requestedRealm);
      assertTenantActiveForLiveCall(tenant);
      snapshot = await getUserSnapshot(tenant, userId);
    }

    await recordAuditLog({
      actor,
      tenantId: id,
      action: 'user.snapshot',
      targetIdentifier: snapshot.userName || userId,
    });

    return NextResponse.json({ snapshot }, { status: 200 });
  } catch (err) {
    return handleAicRouteError(err);
  }
}
