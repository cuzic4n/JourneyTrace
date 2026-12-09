import { redirect } from 'next/navigation';
import {
  AuditLogsClient,
  type SerializedAuditLog,
} from '@/components/settings/AuditLogsClient';
import {
  SettingsAccessRestricted,
  SettingsShell,
} from '@/components/settings/SettingsShell';
import { listAuditLogs, shouldHashAuditTargets } from '@/lib/audit';
import { hasAnyUsers } from '@/lib/auth/bootstrap';
import { getCurrentSessionUser } from '@/lib/auth/session';
import { getSiteThemeSettings } from '@/lib/theme/site-theme-store';
import { listTenantsSafe } from '@/lib/tenants/repository';

export const dynamic = 'force-dynamic';

export default async function AuditLogsPage() {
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

  const [logs, tenants, themeSettings] = await Promise.all([
    listAuditLogs({ limit: 100 }),
    listTenantsSafe(),
    getSiteThemeSettings(),
  ]);
  const hashTargetsEnabled = shouldHashAuditTargets();

  const serializedLogs: SerializedAuditLog[] = logs.map((entry) => ({
    ...entry,
    createdAt: entry.createdAt.toISOString(),
  }));

  const tenantOptions = tenants.map((t) => ({ id: t.id, name: t.name }));

  return (
    <SettingsShell
      user={user}
      activeTab="audit"
      siteTheme={themeSettings.siteTheme}
      title="Security & Lookup Audit Logs"
      description="Immutable record of authentication, tenant administration, journey syncs, user lookups, and AI debugging actions."
    >
      <AuditLogsClient
        initialLogs={serializedLogs}
        tenants={tenantOptions}
        hashTargetsEnabled={hashTargetsEnabled}
      />
    </SettingsShell>
  );
}
