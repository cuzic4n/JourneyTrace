import { NextResponse } from 'next/server';
import { decodeRouteParam, handleAicRouteError } from '@/lib/aic/errors';
import {
  fetchAndCacheJourney,
  getCachedJourneyForRole,
  redactJourneyForRole,
} from '@/lib/aic/journeys';
import { HttpRequestError, requireSession } from '@/lib/auth/rbac';
import { DEMO_TENANT_ID, getDemoJourney } from '@/lib/fixtures/fixture-provider';
import {
  assertTenantActiveForLiveCall,
  getTenantSafe,
  getTenantWithSecrets,
  withTenantRealm,
} from '@/lib/tenants/repository';

export const dynamic = 'force-dynamic';

interface RouteContext {
  params: Promise<{ id: string; treeName: string }>;
}

export async function GET(request: Request, context: RouteContext) {
  try {
    const actor = await requireSession();
    const { id, treeName: rawTreeName } = await context.params;
    const treeName = decodeRouteParam(rawTreeName);
    const requestedRealm = new URL(request.url).searchParams.get('realm');

    if (!treeName) {
      throw new HttpRequestError(400, 'Journey tree name is required', 'INVALID_TREE_NAME');
    }

    if (id === DEMO_TENANT_ID) {
      const journey = getDemoJourney(treeName, actor.role);
      if (!journey) {
        throw new HttpRequestError(
          404,
          `Journey "${treeName}" not found in Demo Sandbox`,
          'JOURNEY_NOT_FOUND',
        );
      }
      return NextResponse.json({ journey, source: 'fixture' }, { status: 200 });
    }

    const rawSafeTenant = await getTenantSafe(id);
    if (!rawSafeTenant) {
      throw new HttpRequestError(404, 'Tenant not found', 'TENANT_NOT_FOUND');
    }
    const safeTenant = withTenantRealm(rawSafeTenant, requestedRealm);

    const cached = await getCachedJourneyForRole(safeTenant, treeName, actor.role);
    if (cached) {
      return NextResponse.json({ journey: cached, source: 'cache' }, { status: 200 });
    }

    assertTenantActiveForLiveCall(safeTenant);

    const rawTenant = await getTenantWithSecrets(id);
    if (!rawTenant) {
      throw new HttpRequestError(404, 'Tenant not found', 'TENANT_NOT_FOUND');
    }
    const tenant = withTenantRealm(rawTenant, requestedRealm);
    assertTenantActiveForLiveCall(tenant);

    const liveBundle = await fetchAndCacheJourney(tenant, treeName);
    const journey = redactJourneyForRole(liveBundle, actor.role);
    return NextResponse.json({ journey, source: 'live' }, { status: 200 });
  } catch (err) {
    return handleAicRouteError(err);
  }
}
