import { NextResponse } from 'next/server';
import { decodeRouteParam, handleAicRouteError } from '@/lib/aic/errors';
import { recordAuditLog } from '@/lib/audit';
import { HttpRequestError, requireSession } from '@/lib/auth/rbac';
import { DEMO_TENANT_ID, FixtureLogProvider } from '@/lib/fixtures/fixture-provider';
import { AicLogProvider } from '@/lib/logs/aic-provider';
import { resolveTimeWindow } from '@/lib/logs/chunker';
import { redactTraceForRole } from '@/lib/logs/correlator';
import type { LogProvider } from '@/lib/logs/provider';
import { parseDebugSourcesQueryParam } from '@/lib/logs/sources';
import {
  assertTenantActiveForLiveCall,
  getTenantWithSecrets,
} from '@/lib/tenants/repository';

export const dynamic = 'force-dynamic';

interface RouteContext {
  params: Promise<{ id: string; trackingId: string }>;
}

export async function GET(request: Request, context: RouteContext) {
  try {
    const actor = await requireSession();
    const { id, trackingId: rawTrackingId } = await context.params;
    const trackingId = decodeRouteParam(rawTrackingId);

    const url = new URL(request.url);
    const beginTimeParam = url.searchParams.get('beginTime')?.trim() || undefined;
    const endTimeParam = url.searchParams.get('endTime')?.trim() || undefined;
    const debugSourcesParam = parseDebugSourcesQueryParam(url.searchParams.get('debugSources'));
    if (!debugSourcesParam.ok) {
      throw new HttpRequestError(400, debugSourcesParam.error, 'INVALID_LOG_SOURCE');
    }

    const window = resolveTimeWindow({
      beginTime: beginTimeParam,
      endTime: endTimeParam,
    });

    let provider: LogProvider;
    let auditTenantId: string;
    if (id === DEMO_TENANT_ID) {
      provider = new FixtureLogProvider();
      auditTenantId = DEMO_TENANT_ID;
    } else {
      const tenant = await getTenantWithSecrets(id);
      if (!tenant) {
        throw new HttpRequestError(404, 'Tenant not found', 'TENANT_NOT_FOUND');
      }
      assertTenantActiveForLiveCall(tenant);
      provider = new AicLogProvider(tenant);
      auditTenantId = tenant.id;
    }

    const rawTrace = await provider.getRunTrace({
      trackingId,
      role: actor.role,
      beginTime: window.beginTime,
      endTime: window.endTime,
      ...(debugSourcesParam.sources !== undefined
        ? { debugSources: debugSourcesParam.sources }
        : {}),
    });

    const trace = redactTraceForRole(rawTrace, actor.role);

    await recordAuditLog({
      actor,
      tenantId: auditTenantId,
      action: 'runs.trace',
      trackingId,
      treeName: trace.run.treeName,
    });

    return NextResponse.json({ trace }, { status: 200 });
  } catch (err) {
    return handleAicRouteError(err);
  }
}
