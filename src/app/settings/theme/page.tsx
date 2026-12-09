import { redirect } from 'next/navigation';
import {
  SettingsAccessRestricted,
  SettingsShell,
} from '@/components/settings/SettingsShell';
import { SiteThemeSettingsClient } from '@/components/settings/SiteThemeSettingsClient';
import { hasAnyUsers } from '@/lib/auth/bootstrap';
import { getCurrentSessionUser } from '@/lib/auth/session';
import { getSiteThemeSettings } from '@/lib/theme/site-theme-store';

export const dynamic = 'force-dynamic';

export default async function SiteThemeSettingsPage() {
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

  const settings = await getSiteThemeSettings();

  return (
    <SettingsShell
      user={user}
      activeTab="theme"
      siteTheme={settings.siteTheme}
      title="Seasonal Theme & Holiday Branding"
      description="Preview and activate seasonal login journey artwork, logo accents, and ambient effects site-wide."
    >
      <SiteThemeSettingsClient initialSettings={settings} />
    </SettingsShell>
  );
}
