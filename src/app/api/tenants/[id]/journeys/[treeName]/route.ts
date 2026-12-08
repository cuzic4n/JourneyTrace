import { NextResponse } from 'next/server';
import { decodeRouteParam, handleAicRouteError } from '@/lib/aic/errors';
import {
  fetchAndCacheJourney,
  getCachedJourneyForRole,
  redactJourneyForRole,
} from '@/lib/aic/journeys';
import { HttpRequestError, requireSession } from '@/lib/auth/rbac';
import { getTenantSafe, getTenantWithSecrets } from '@/lib/tenants/repository';

export const dynamic = 'force-dynamic';

interface RouteContext {
  params: Promise<{ id: string; treeName: string }>;
}

export async function GET(_request: Request, context: RouteContext) {
  try {
    const actor = await requireSession();
    const { id, treeName: rawTreeName } = await context.params;
    const treeName = decodeRouteParam(rawTreeName);

    if (!treeName) {
      throw new HttpRequestError(400, 'Journey tree name is required', 'INVALID_TREE_NAME');
    }

    const safeTenant = await getTenantSafe(id);
    if (!safeTenant) {
      throw new HttpRequestError(404, 'Tenant not found', 'TENANT_NOT_FOUND');
    }

    const cached = await getCachedJourneyForRole(safeTenant, treeName, actor.role);
    if (cached) {
      return NextResponse.json({ journey: cached, source: 'cache' }, { status: 200 });
    }

    const tenant = await getTenantWithSecrets(id);
    if (!tenant) {
      throw new HttpRequestError(404, 'Tenant not found', 'TENANT_NOT_FOUND');
    }

    const liveBundle = await fetchAndCacheJourney(tenant, treeName);
    const journey = redactJourneyForRole(liveBundle, actor.role);
    return NextResponse.json({ journey, source: 'live' }, { status: 200 });
  } catch (err) {
    return handleAicRouteError(err);
  }
}
