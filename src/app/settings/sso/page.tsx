import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { SettingsAccessRestricted, SettingsShell } from '@/components/settings/SettingsShell';
import { SsoSettingsClient } from '@/components/settings/SsoSettingsClient';
import { hasAnyUsers } from '@/lib/auth/bootstrap';
import { getSafeOidcSettingsView } from '@/lib/auth/oidc';
import { getLastOidcLoginError, getOidcTestReport } from '@/lib/auth/oidc-diagnostics';
import { getCurrentSessionUser } from '@/lib/auth/session';
import { getSiteThemeSettings } from '@/lib/theme/site-theme-store';

export const dynamic = 'force-dynamic';

interface SsoSettingsPageProps {
  searchParams?: Promise<{ oidc_test?: string }>;
}

export default async function SsoSettingsPage({ searchParams }: SsoSettingsPageProps) {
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

  const [settings, hdrs, resolvedParams, themeSettings] = await Promise.all([
    getSafeOidcSettingsView(),
    headers(),
    searchParams ?? Promise.resolve<{ oidc_test?: string }>({}),
    getSiteThemeSettings(),
  ]);
  const initialTestReport = resolvedParams.oidc_test
    ? getOidcTestReport(resolvedParams.oidc_test, user.id)
    : null;
  const initialLastLoginError = getLastOidcLoginError();

  const configuredAppBaseUrl = process.env.APP_BASE_URL?.trim().replace(/\/+$/, '') || null;
  const fwdProto = hdrs.get('x-forwarded-proto')?.split(',')[0]?.trim().toLowerCase();
  const fwdHost =
    hdrs.get('x-forwarded-host')?.split(',')[0]?.trim() || hdrs.get('host')?.trim() || '';
  const defaultProto =
    fwdProto === 'http' || fwdProto === 'https'
      ? fwdProto
      : fwdHost.startsWith('localhost') || fwdHost.startsWith('127.0.0.1')
        ? 'http'
        : 'https';
  const origin =
    configuredAppBaseUrl || (fwdHost ? `${defaultProto}://${fwdHost}` : 'https://your-host');
  const callbackUrl = `${origin}/api/auth/oidc/callback`;

  return (
    <SettingsShell
      user={user}
      activeTab="sso"
      siteTheme={themeSettings.siteTheme}
      title="Corporate SSO (OIDC)"
      description="Configure OpenID Connect login and group-to-role mapping via this UI or .env environment variables."
    >
      <SsoSettingsClient
        initialSettings={settings}
        callbackUrl={callbackUrl}
        configuredAppBaseUrl={configuredAppBaseUrl}
        initialTestReport={initialTestReport}
        initialLastLoginError={initialLastLoginError}
      />
    </SettingsShell>
  );
}
