import { redirect } from 'next/navigation';
import {
  SettingsAccessRestricted,
  SettingsShell,
} from '@/components/settings/SettingsShell';
import {
  UserManagementClient,
  type SerializedInvite,
  type SerializedUser,
} from '@/components/settings/UserManagementClient';
import { hasAnyUsers } from '@/lib/auth/bootstrap';
import { listInvites } from '@/lib/auth/invites';
import { getCurrentSessionUser } from '@/lib/auth/session';
import { listUsersSafe } from '@/lib/auth/users';
import { getSiteThemeSettings } from '@/lib/theme/site-theme-store';

export const dynamic = 'force-dynamic';

export default async function UserManagementPage() {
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

  const [userRows, inviteRows, themeSettings] = await Promise.all([
    listUsersSafe(),
    listInvites(),
    getSiteThemeSettings(),
  ]);

  const serializedUsers: SerializedUser[] = userRows.map((u) => ({
    ...u,
    createdAt: u.createdAt.toISOString(),
  }));

  const serializedInvites: SerializedInvite[] = inviteRows.map((inv) => ({
    ...inv,
    expiresAt: inv.expiresAt.toISOString(),
    usedAt: inv.usedAt ? inv.usedAt.toISOString() : null,
    createdAt: inv.createdAt.toISOString(),
  }));

  return (
    <SettingsShell
      user={user}
      activeTab="users"
      siteTheme={themeSettings.siteTheme}
      title="Team Members & Invite Onboarding"
      description="Generate single-use invite links with pre-assigned RBAC roles and review current team members."
    >
      <UserManagementClient
        initialUsers={serializedUsers}
        initialInvites={serializedInvites}
        currentUserId={user.id}
      />
    </SettingsShell>
  );
}
