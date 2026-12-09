import { NextResponse } from 'next/server';
import { z } from 'zod';
import { handleAicRouteError } from '@/lib/aic/errors';
import { recordAuditLog } from '@/lib/audit';
import { HttpRequestError, requireSession } from '@/lib/auth/rbac';
import { DEMO_TENANT_ID, FixtureLogProvider } from '@/lib/fixtures/fixture-provider';
import { AicLogProvider } from '@/lib/logs/aic-provider';
import { resolveTimeWindow, TIME_WINDOW_PRESETS } from '@/lib/logs/chunker';
import type { LogProvider } from '@/lib/logs/provider';
import { resolveTenantLogSources } from '@/lib/logs/sources';
import {
  assertTenantActiveForLiveCall,
  getTenantWithSecrets,
  withTenantRealm,
} from '@/lib/tenants/repository';

export const dynamic = 'force-dynamic';

const searchRunsBodySchema = z.object({
  query: z.string().trim().max(256).optional().default(''),
  queryType: z.enum(['auto', 'user', 'trackingId', 'transactionId']).optional().default('auto'),
  beginTime: z.string().trim().optional(),
  endTime: z.string().trim().optional(),
  preset: z.enum(TIME_WINDOW_PRESETS).optional(),
  treeName: z.string().trim().max(200).optional(),
  errorText: z.string().trim().max(200).optional(),
  debugSources: z.array(z.string().trim().max(64)).max(25).optional(),
  realm: z.string().trim().max(64).optional(),
  limit: z.number().int().min(1).max(200).optional(),
});

interface RouteContext {
  params: Promise<{ id: string }>;
}

export async function POST(request: Request, context: RouteContext) {
  try {
    const actor = await requireSession();
    const { id } = await context.params;
    const body = await request.json();
    const parsed = searchRunsBodySchema.parse(body);

    const window = resolveTimeWindow({
      preset: parsed.preset,
      beginTime: parsed.beginTime,
      endTime: parsed.endTime,
    });

    let provider: LogProvider;
    let auditTenantId: string;
    if (id === DEMO_TENANT_ID) {
      provider = new FixtureLogProvider();
      auditTenantId = DEMO_TENANT_ID;
    } else {
      const rawTenant = await getTenantWithSecrets(id);
      if (!rawTenant) {
        throw new HttpRequestError(404, 'Tenant not found', 'TENANT_NOT_FOUND');
      }
      const tenant = withTenantRealm(rawTenant, parsed.realm);
      assertTenantActiveForLiveCall(tenant);
      provider = new AicLogProvider(tenant);
      auditTenantId = tenant.id;
    }

    const runs = await provider.searchRuns({
      query: parsed.query,
      queryType: parsed.queryType,
      beginTime: window.beginTime,
      endTime: window.endTime,
      treeName: parsed.treeName || undefined,
      errorText: parsed.errorText || undefined,
      debugSources: parsed.debugSources ? resolveTenantLogSources(parsed.debugSources) : undefined,
      realm: parsed.realm || undefined,
      limit: parsed.limit ?? (parsed.query || parsed.errorText ? undefined : 50),
    });

    const looksLikePiiOrFreeText = parsed.query.includes('@') || /\s/.test(parsed.query);
    await recordAuditLog({
      actor,
      tenantId: auditTenantId,
      action: 'runs.search',
      ...(parsed.query
        ? parsed.queryType === 'trackingId' && !looksLikePiiOrFreeText
          ? { trackingId: parsed.query }
          : { targetIdentifier: parsed.query }
        : {}),
      treeName: parsed.treeName || undefined,
    });

    return NextResponse.json(
      {
        runs,
        window: {
          beginTime: window.beginTime,
          endTime: window.endTime,
        },
      },
      { status: 200 },
    );
  } catch (err) {
    return handleAicRouteError(err);
  }
}
