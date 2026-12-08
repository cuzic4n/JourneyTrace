import type { SafeTenant } from './repository';
import type { TenantScheduleEvaluation } from './schedule';

export interface SerializedTenant extends Omit<SafeTenant, 'createdAt' | 'updatedAt'> {
  createdAt: string;
  updatedAt: string;
  scheduleStatus?: TenantScheduleEvaluation;
}

export type ToggleTenantActiveResult =
  | { ok: true; tenant: SerializedTenant }
  | { ok: false; error: string };

export type DeleteTenantResult =
  | { ok: true; deletedId: string }
  | { ok: false; error: string };

/** Sends `PATCH /api/tenants/[id]` to flip `isActive`, returning a typed outcome with user-facing error text. */
export async function performToggleTenantActive(
  tenant: SerializedTenant,
  fetchImpl: typeof fetch = fetch,
): Promise<ToggleTenantActiveResult> {
  const verb = tenant.isActive ? 'pause' : 'activate';
  try {
    const res = await fetchImpl(`/api/tenants/${tenant.id}`, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ isActive: !tenant.isActive }),
    });
    const data = (await res.json().catch(() => ({}))) as {
      tenant?: SerializedTenant;
      error?: string;
    };

    if (!res.ok || !data.tenant) {
      return {
        ok: false,
        error: data.error ?? `Unable to ${verb} "${tenant.name}" (HTTP ${res.status}).`,
      };
    }

    return { ok: true, tenant: data.tenant };
  } catch {
    return {
      ok: false,
      error: `Network error while updating "${tenant.name}".`,
    };
  }
}

/** Sends `DELETE /api/tenants/[id]`, returning a typed outcome with user-facing error text. */
export async function performDeleteTenant(
  tenant: SerializedTenant,
  fetchImpl: typeof fetch = fetch,
): Promise<DeleteTenantResult> {
  try {
    const res = await fetchImpl(`/api/tenants/${tenant.id}`, {
      method: 'DELETE',
    });
    const data = (await res.json().catch(() => ({}))) as { error?: string };

    if (!res.ok) {
      return {
        ok: false,
        error: data.error ?? `Unable to delete "${tenant.name}" (HTTP ${res.status}).`,
      };
    }

    return { ok: true, deletedId: tenant.id };
  } catch {
    return {
      ok: false,
      error: `Network error while deleting "${tenant.name}".`,
    };
  }
}
