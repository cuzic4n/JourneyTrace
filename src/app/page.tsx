import { redirect } from 'next/navigation';
import { WorkbenchClient } from '@/components/replay/WorkbenchClient';
import { hasAnyUsers } from '@/lib/auth/bootstrap';
import { getCurrentSessionUser } from '@/lib/auth/session';
import { DEMO_SAFE_TENANT, DEMO_SCHEDULE_STATUS } from '@/lib/fixtures/fixture-provider';
import type { SerializedTenant } from '@/lib/tenants/client-actions';
import { listTenantsSafe } from '@/lib/tenants/repository';
import { evaluateTenantSchedule } from '@/lib/tenants/schedule';
import { getSiteThemeSettings } from '@/lib/theme/site-theme-store';

export const dynamic = 'force-dynamic';

export default async function HomePage() {
  const [usersExist, user] = await Promise.all([hasAnyUsers(), getCurrentSessionUser()]);

  if (!usersExist) {
    redirect('/setup');
  }
  if (!user) {
    redirect('/login');
  }

  const [dbTenants, themeSettings] = await Promise.all([
    listTenantsSafe(),
    getSiteThemeSettings(),
  ]);
  const now = new Date();

  const serializedTenants: SerializedTenant[] = [
    ...dbTenants.map((tenant) => ({
      ...tenant,
      createdAt: tenant.createdAt.toISOString(),
      updatedAt: tenant.updatedAt.toISOString(),
      scheduleStatus: evaluateTenantSchedule(tenant.schedule, tenant.isActive, now),
    })),
    {
      ...DEMO_SAFE_TENANT,
      createdAt: DEMO_SAFE_TENANT.createdAt.toISOString(),
      updatedAt: DEMO_SAFE_TENANT.updatedAt.toISOString(),
      scheduleStatus: DEMO_SCHEDULE_STATUS,
    },
  ];

  return (
    <WorkbenchClient
      user={user}
      initialTenants={serializedTenants}
      siteTheme={themeSettings.siteTheme}
    />
  );
}
