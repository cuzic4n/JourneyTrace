import { NextResponse } from 'next/server';
import { decodeRouteParam, handleAicRouteError } from '@/lib/aic/errors';
import { getUserSnapshot } from '@/lib/aic/users';
import { recordAuditLog } from '@/lib/audit';
import { HttpRequestError, requireSession } from '@/lib/auth/rbac';
import { getTenantWithSecrets } from '@/lib/tenants/repository';

export const dynamic = 'force-dynamic';

interface RouteContext {
  params: Promise<{ id: string; userId: string }>;
}

export async function GET(_request: Request, context: RouteContext) {
  try {
    const actor = await requireSession();
    const { id, userId: rawUserId } = await context.params;
    const userId = decodeRouteParam(rawUserId);

    if (!userId) {
      throw new HttpRequestError(400, 'User ID is required', 'INVALID_USER_ID');
    }

    const tenant = await getTenantWithSecrets(id);
    if (!tenant) {
      throw new HttpRequestError(404, 'Tenant not found', 'TENANT_NOT_FOUND');
    }

    const snapshot = await getUserSnapshot(tenant, userId);

    await recordAuditLog({
      actor,
      tenantId: tenant.id,
      action: 'user.snapshot',
      targetIdentifier: snapshot.userName || userId,
    });

    return NextResponse.json({ snapshot }, { status: 200 });
  } catch (err) {
    return handleAicRouteError(err);
  }
}
