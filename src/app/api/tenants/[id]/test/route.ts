import { NextResponse } from 'next/server';
import { recordAuditLog } from '@/lib/audit';
import {
  HttpAuthError,
  HttpRequestError,
  handleRouteError,
  requireSession,
} from '@/lib/auth/rbac';
import { assertNotDemoTenant } from '@/lib/fixtures/fixture-provider';
import { validateTenantFqdn } from '@/lib/security/ssrf';
import { getTenantSafe } from '@/lib/tenants/repository';
import { evaluateTenantSchedule } from '@/lib/tenants/schedule';

export const dynamic = 'force-dynamic';

const CONNECTIVITY_TIMEOUT_MS = 8_000;

interface RouteContext {
  params: Promise<{ id: string }>;
}

export async function POST(_request: Request, context: RouteContext) {
  try {
    const actor = await requireSession();
    const { id } = await context.params;
    assertNotDemoTenant(id);

    const tenant = await getTenantSafe(id);

    if (!tenant) {
      throw new HttpRequestError(404, 'Tenant not found', 'TENANT_NOT_FOUND');
    }

    if (!tenant.isActive && actor.role !== 'iam_engineer') {
      throw new HttpAuthError(403, 'Inactive tenants can only be tested by IAM Engineers');
    }

    let origin: string;
    try {
      const validated = await validateTenantFqdn(tenant.fqdn);
      origin = validated.origin;
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Invalid tenant FQDN';
      throw new HttpRequestError(400, message, 'INVALID_TENANT_FQDN');
    }

    const scheduleStatus = evaluateTenantSchedule(tenant.schedule, tenant.isActive);
    const startedAt = Date.now();

    let result: {
      reachable: boolean;
      status: 'reachable' | 'asleep_or_warming' | 'error';
      httpStatus: number | null;
      latencyMs: number;
      schedule: typeof scheduleStatus;
      message: string;
    };

    try {
      const response = await fetch(`${origin}/am/json/serverinfo/*`, {
        method: 'GET',
        headers: { accept: 'application/json' },
        redirect: 'error',
        signal: AbortSignal.timeout(CONNECTIVITY_TIMEOUT_MS),
      });

      const latencyMs = Date.now() - startedAt;

      if (response.status === 502 || response.status === 503 || response.status === 504) {
        result = {
          reachable: false,
          status: 'asleep_or_warming',
          httpStatus: response.status,
          latencyMs,
          schedule: scheduleStatus,
          message: 'Tenant appears asleep or warming up (~20 min after spin-up).',
        };
      } else if (response.ok) {
        result = {
          reachable: true,
          status: 'reachable',
          httpStatus: response.status,
          latencyMs,
          schedule: scheduleStatus,
          message: `Connected to ${tenant.fqdn} (HTTP ${response.status}).`,
        };
      } else {
        result = {
          reachable: false,
          status: 'error',
          httpStatus: response.status,
          latencyMs,
          schedule: scheduleStatus,
          message: `Tenant responded with HTTP ${response.status}.`,
        };
      }
    } catch {
      const latencyMs = Date.now() - startedAt;
      result = {
        reachable: false,
        status: 'asleep_or_warming',
        httpStatus: null,
        latencyMs,
        schedule: scheduleStatus,
        message: 'Connection timed out or failed; tenant may be asleep or warming up.',
      };
    }

    await recordAuditLog({
      actor,
      tenantId: tenant.id,
      action: 'tenant.test',
    });

    return NextResponse.json(result, { status: 200 });
  } catch (err) {
    return handleRouteError(err);
  }
}
