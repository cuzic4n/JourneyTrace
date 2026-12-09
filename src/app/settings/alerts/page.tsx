import { redirect } from 'next/navigation';
import { AlertsSettingsClient } from '@/components/settings/AlertsSettingsClient';
import { SettingsAccessRestricted, SettingsShell } from '@/components/settings/SettingsShell';
import { listAlertRulesSafe } from '@/lib/alerts/repository';
import { hasAnyUsers } from '@/lib/auth/bootstrap';
import { getCurrentSessionUser } from '@/lib/auth/session';
import { listTenantsSafe } from '@/lib/tenants/repository';
import { evaluateTenantSchedule } from '@/lib/tenants/schedule';

export const dynamic = 'force-dynamic';

export default async function AlertsSettingsPage() {
  const usersExist = await hasAnyUsers();
  if (!usersExist) {
    redirect('/setup');
  }

  const user = await getCurrentSessionUser();
  if (!user) {
    redirect('/login');
  }

  if (user.role !== 'iam_engineer') {
    return <SettingsAccessRestricted user={user} />;
  }

  const [rules, rawTenants] = await Promise.all([
    listAlertRulesSafe(),
    listTenantsSafe(),
  ]);

  const now = new Date();
  const serializedTenants = rawTenants.map((tenant) => ({
    ...tenant,
    createdAt: tenant.createdAt.toISOString(),
    updatedAt: tenant.updatedAt.toISOString(),
    scheduleStatus: evaluateTenantSchedule(tenant.schedule, tenant.isActive, now),
  }));

  return (
    <SettingsShell
      user={user}
      activeTab="alerts"
      title="Failure Spike Alerts"
      description="Monitor authentication failure rates across live AIC tenants and dispatch Slack or Teams webhooks when thresholds are breached."
    >
      <AlertsSettingsClient initialRules={rules} tenants={serializedTenants} />
    </SettingsShell>
  );
}
