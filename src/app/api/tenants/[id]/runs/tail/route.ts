import { NextResponse } from 'next/server';
import { z } from 'zod';
import { handleAicRouteError } from '@/lib/aic/errors';
import { recordAuditLog } from '@/lib/audit';
import { HttpRequestError, requireSession } from '@/lib/auth/rbac';
import { DEMO_TENANT_ID, FixtureLogProvider } from '@/lib/fixtures/fixture-provider';
import { AicLogProvider } from '@/lib/logs/aic-provider';
import { resolveTimeWindow } from '@/lib/logs/chunker';
import {
  assertTenantActiveForLiveCall,
  getTenantWithSecrets,
  withTenantRealm,
} from '@/lib/tenants/repository';

export const dynamic = 'force-dynamic';

const tailRunsBodySchema = z.object({
  cookie: z.string().trim().max(4096).optional(),
  query: z.string().trim().max(256).optional().default(''),
  treeName: z.string().trim().max(200).optional(),
  realm: z.string().trim().max(64).optional(),
});

interface RouteContext {
  params: Promise<{ id: string }>;
}

export async function POST(request: Request, context: RouteContext) {
  try {
    const actor = await requireSession();
    const { id } = await context.params;
    const body = await request.json().catch(() => ({}));
    const parsed = tailRunsBodySchema.parse(body);

    const polledAt = new Date().toISOString();

    if (id === DEMO_TENANT_ID) {
      if (parsed.cookie) {
        return NextResponse.json(
          {
            runs: [],
            pagedResultsCookie: parsed.cookie,
            eventCount: 0,
            polledAt,
            mode: 'tail' as const,
          },
          { status: 200 },
        );
      }

      const window = resolveTimeWindow({ preset: '1h' });
      const runs = await new FixtureLogProvider().searchRuns({
        query: parsed.query,
        queryType: 'auto',
        beginTime: window.beginTime,
        endTime: window.endTime,
        treeName: parsed.treeName || undefined,
      });

      return NextResponse.json(
        {
          runs,
          pagedResultsCookie: 'demo-tail-cursor',
          eventCount: runs.length,
          polledAt,
          mode: 'tail' as const,
        },
        { status: 200 },
      );
    }

    const rawTenant = await getTenantWithSecrets(id);
    if (!rawTenant) {
      throw new HttpRequestError(404, 'Tenant not found', 'TENANT_NOT_FOUND');
    }

    const tenant = withTenantRealm(rawTenant, parsed.realm);
    assertTenantActiveForLiveCall(tenant);

    const result = await new AicLogProvider(tenant).tailRuns({
      cookie: parsed.cookie || undefined,
      query: parsed.query || undefined,
      treeName: parsed.treeName || undefined,
      realm: parsed.realm || undefined,
    });

    // Only log the initial tail activation to avoid noisy per-poll audit rows.
    if (!parsed.cookie) {
      await recordAuditLog({
        actor,
        tenantId: tenant.id,
        action: 'runs.search',
        ...(parsed.query ? { targetIdentifier: parsed.query } : {}),
        treeName: parsed.treeName || undefined,
      });
    }

    return NextResponse.json(
      {
        runs: result.runs,
        pagedResultsCookie: result.pagedResultsCookie,
        eventCount: result.eventCount,
        polledAt,
        mode: 'tail' as const,
      },
      { status: 200 },
    );
  } catch (err) {
    return handleAicRouteError(err);
  }
}
