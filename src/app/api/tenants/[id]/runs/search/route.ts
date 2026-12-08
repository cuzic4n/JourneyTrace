import { NextResponse } from 'next/server';
import { z } from 'zod';
import { handleAicRouteError } from '@/lib/aic/errors';
import { recordAuditLog } from '@/lib/audit';
import { HttpRequestError, requireSession } from '@/lib/auth/rbac';
import { DEMO_TENANT_ID, FixtureLogProvider } from '@/lib/fixtures/fixture-provider';
import { AicLogProvider } from '@/lib/logs/aic-provider';
import { resolveTimeWindow, TIME_WINDOW_PRESETS } from '@/lib/logs/chunker';
import type { LogProvider } from '@/lib/logs/provider';
import {
  assertTenantActiveForLiveCall,
  getTenantWithSecrets,
} from '@/lib/tenants/repository';

export const dynamic = 'force-dynamic';

const searchRunsBodySchema = z.object({
  query: z.string().trim().max(256).optional().default(''),
  queryType: z.enum(['auto', 'user', 'trackingId', 'transactionId']).optional().default('auto'),
  beginTime: z.string().trim().optional(),
  endTime: z.string().trim().optional(),
  preset: z.enum(TIME_WINDOW_PRESETS).optional(),
  treeName: z.string().trim().max(200).optional(),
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
      const tenant = await getTenantWithSecrets(id);
      if (!tenant) {
        throw new HttpRequestError(404, 'Tenant not found', 'TENANT_NOT_FOUND');
      }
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
      limit: parsed.limit ?? (parsed.query ? undefined : 50),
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
