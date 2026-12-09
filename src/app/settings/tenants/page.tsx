import { redirect } from 'next/navigation';
import {
  SettingsAccessRestricted,
  SettingsShell,
} from '@/components/settings/SettingsShell';
import {
  TenantSettingsClient,
  type SerializedTenant,
} from '@/components/settings/TenantSettingsClient';
import { hasAnyUsers } from '@/lib/auth/bootstrap';
import { getCurrentSessionUser } from '@/lib/auth/session';
import { getSiteThemeSettings } from '@/lib/theme/site-theme-store';
import { listTenantsSafe } from '@/lib/tenants/repository';
import { evaluateTenantSchedule } from '@/lib/tenants/schedule';

export const dynamic = 'force-dynamic';

export default async function TenantSettingsPage() {
  const [usersExist, user] = await Promise.all([hasAnyUsers(), getCurrentSessionUser()]);

  if (!usersExist) {
    redirect('/setup');
  }
  if (!user) {
    redirect('/login');
  }
  if (user.role !== 'iam_engineer') {
    return <SettingsAccessRestricted user={user} />;
  }

  const [tenants, themeSettings] = await Promise.all([
    listTenantsSafe(),
    getSiteThemeSettings(),
  ]);
  const now = new Date();
  const nowIso = now.toISOString();
  const serializedTenants: SerializedTenant[] = tenants.map((t) => ({
    ...t,
    createdAt: t.createdAt.toISOString(),
    updatedAt: t.updatedAt.toISOString(),
    scheduleStatus: evaluateTenantSchedule(t.schedule, t.isActive, now),
  }));

  return (
    <SettingsShell
      user={user}
      activeTab="tenants"
      siteTheme={themeSettings.siteTheme}
      title="AIC Tenants & Dev Scheduling"
      description="Manage dynamic AIC tenant connections, write-only AES-256-GCM credentials, IDM schema overrides, and dev-tenant spin-up/spin-down schedules."
    >
      <TenantSettingsClient initialTenants={serializedTenants} serverNowIso={nowIso} />
    </SettingsShell>
  );
}
