'use client';

import type { ReactNode } from 'react';
import { useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  ArrowLeft,
  KeyRound,
  LogOut,
  Palette,
  ScrollText,
  Server,
  ShieldAlert,
  Users,
} from 'lucide-react';
import { JourneyTraceLogo } from '@/components/JourneyTraceLogo';
import { ThemeToggle } from '@/components/ThemeToggle';
import type { SessionUser } from '@/lib/auth/session';
import {
  SITE_THEME_HEADER_ACCENT,
  getSiteThemeDefinition,
  type SiteThemeId,
} from '@/lib/theme/site-themes';

interface SettingsShellProps {
  user: SessionUser;
  activeTab: 'tenants' | 'users' | 'audit' | 'sso' | 'theme' | 'restricted';
  title: string;
  description: string;
  siteTheme?: SiteThemeId;
  children: ReactNode;
}

export function SettingsShell({
  user,
  activeTab,
  title,
  description,
  siteTheme = 'classic',
  children,
}: SettingsShellProps) {
  const router = useRouter();
  const [signingOut, setSigningOut] = useState(false);
  const themeDef = getSiteThemeDefinition(siteTheme);
  const headerAccentClass = SITE_THEME_HEADER_ACCENT[siteTheme] ?? null;

  async function handleSignOut() {
    setSigningOut(true);
    try {
      await fetch('/api/auth/logout', { method: 'POST' });
      router.push('/login');
      router.refresh();
    } finally {
      setSigningOut(false);
    }
  }

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 dark:bg-slate-950 dark:text-slate-100">
      <header className="border-b border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
        {headerAccentClass ? <div aria-hidden="true" className={`h-0.5 w-full ${headerAccentClass}`} /> : null}
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-4 px-4 py-3.5 sm:px-6">
          <div className="flex flex-wrap items-center gap-4">
            <Link
              href="/"
              className="inline-flex min-h-10 items-center gap-2 rounded-lg px-2.5 py-1.5 text-sm font-medium text-slate-700 transition-colors hover:bg-slate-100 hover:text-slate-900 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 dark:text-slate-300 dark:hover:bg-slate-800 dark:hover:text-slate-100"
            >
              <ArrowLeft className="h-4 w-4" aria-hidden="true" />
              <span>Workbench</span>
            </Link>

            <div className="flex items-center gap-2.5">
              <JourneyTraceLogo size={32} siteTheme={siteTheme} className="shrink-0" />
              <span className="text-sm font-semibold tracking-tight">JourneyTrace</span>
            </div>

            {user.role === 'iam_engineer' ? (
              <nav aria-label="Settings navigation" className="flex items-center gap-1.5">
                <Link
                  href="/settings/tenants"
                  aria-current={activeTab === 'tenants' ? 'page' : undefined}
                  className={`inline-flex min-h-10 items-center gap-2 rounded-lg px-3 py-1.5 text-sm font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 ${
                    activeTab === 'tenants'
                      ? 'bg-blue-50 text-blue-700 dark:bg-blue-950/60 dark:text-blue-300'
                      : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-slate-100'
                  }`}
                >
                  <Server className="h-4 w-4" aria-hidden="true" />
                  <span>Tenants</span>
                </Link>
                <Link
                  href="/settings/users"
                  aria-current={activeTab === 'users' ? 'page' : undefined}
                  className={`inline-flex min-h-10 items-center gap-2 rounded-lg px-3 py-1.5 text-sm font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 ${
                    activeTab === 'users'
                      ? 'bg-blue-50 text-blue-700 dark:bg-blue-950/60 dark:text-blue-300'
                      : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-slate-100'
                  }`}
                >
                  <Users className="h-4 w-4" aria-hidden="true" />
                  <span>Users &amp; Invites</span>
                </Link>
                <Link
                  href="/settings/audit"
                  aria-current={activeTab === 'audit' ? 'page' : undefined}
                  className={`inline-flex min-h-10 items-center gap-2 rounded-lg px-3 py-1.5 text-sm font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 ${
                    activeTab === 'audit'
                      ? 'bg-blue-50 text-blue-700 dark:bg-blue-950/60 dark:text-blue-300'
                      : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-slate-100'
                  }`}
                >
                  <ScrollText className="h-4 w-4" aria-hidden="true" />
                  <span>Audit Logs</span>
                </Link>
                <Link
                  href="/settings/sso"
                  aria-current={activeTab === 'sso' ? 'page' : undefined}
                  className={`inline-flex min-h-10 items-center gap-2 rounded-lg px-3 py-1.5 text-sm font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 ${
                    activeTab === 'sso'
                      ? 'bg-blue-50 text-blue-700 dark:bg-blue-950/60 dark:text-blue-300'
                      : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-slate-100'
                  }`}
                >
                  <KeyRound className="h-4 w-4" aria-hidden="true" />
                  <span>SSO / OIDC</span>
                </Link>
                <Link
                  href="/settings/theme"
                  aria-current={activeTab === 'theme' ? 'page' : undefined}
                  className={`inline-flex min-h-10 items-center gap-2 rounded-lg px-3 py-1.5 text-sm font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 ${
                    activeTab === 'theme'
                      ? 'bg-blue-50 text-blue-700 dark:bg-blue-950/60 dark:text-blue-300'
                      : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-slate-100'
                  }`}
                >
                  <Palette className="h-4 w-4" aria-hidden="true" />
                  <span>Site Theme</span>
                  {siteTheme !== 'classic' ? (
                    <span className="rounded bg-amber-100 px-1.5 py-0.5 text-[9px] font-bold tracking-wider text-amber-800 dark:bg-amber-900/60 dark:text-amber-200">
                      {themeDef.shortTag}
                    </span>
                  ) : null}
                </Link>
              </nav>
            ) : null}
          </div>

          <div className="flex items-center gap-3">
            <ThemeToggle />
            <div className="text-right text-xs">
              <div className="font-medium text-slate-900 dark:text-slate-100">{user.name}</div>
              <div className="text-slate-500 dark:text-slate-400">
                {user.role === 'iam_engineer' ? 'IAM Engineer' : 'Tier-2 Support'}
              </div>
            </div>
            <button
              type="button"
              onClick={handleSignOut}
              disabled={signingOut}
              className="inline-flex min-h-10 items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 disabled:opacity-60 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
            >
              <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{signingOut ? 'Signing out…' : 'Sign Out'}</span>
            </button>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-7xl px-4 py-8 sm:px-6">
        <div className="mb-6">
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900 dark:text-slate-100">
            {title}
          </h1>
          <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">{description}</p>
        </div>

        {children}
      </main>
    </div>
  );
}

export function SettingsAccessRestricted({ user }: { user: SessionUser }) {
  return (
    <SettingsShell
      user={user}
      activeTab="restricted"
      title="Settings Access Restricted"
      description="Tenant credentials, schedules, and team invite management require the IAM Engineer role."
    >
      <section className="max-w-xl rounded-xl border border-amber-200 bg-amber-50 p-6 dark:border-amber-900/70 dark:bg-amber-950/40">
        <div className="flex items-start gap-3">
          <ShieldAlert
            className="mt-0.5 h-6 w-6 shrink-0 text-amber-700 dark:text-amber-300"
            aria-hidden="true"
          />
          <div>
            <h2 className="text-base font-semibold text-amber-950 dark:text-amber-100">
              403 — Insufficient Permissions
            </h2>
            <p className="mt-1 text-sm text-amber-900/90 dark:text-amber-200/90">
              Your account ({user.email}) is assigned the <strong>Tier-2 Support</strong> role.
              Contact an IAM Engineer to configure AIC tenants or invite team members.
            </p>
            <div className="mt-4">
              <Link
                href="/"
                className="inline-flex min-h-11 items-center gap-2 rounded-lg bg-slate-900 px-4 py-2 text-sm font-semibold text-white transition-colors hover:bg-slate-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 dark:bg-slate-100 dark:text-slate-900 dark:hover:bg-slate-200"
              >
                <ArrowLeft className="h-4 w-4" aria-hidden="true" />
                <span>Return to Journey Workbench</span>
              </Link>
            </div>
          </div>
        </div>
      </section>
    </SettingsShell>
  );
}
