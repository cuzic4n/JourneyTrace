import type { ReactNode } from 'react';
import { JourneyTraceLogo } from '@/components/JourneyTraceLogo';
import { ThemeToggle } from '@/components/ThemeToggle';
import { getSiteThemeDefinition, type SiteThemeId } from '@/lib/theme/site-themes';
import { getSiteThemeSettings } from '@/lib/theme/site-theme-store';
import { AuthJourneyBackdrop } from './AuthJourneyBackdrop';
import { SeasonalAmbientEffects } from './SeasonalAmbientEffects';

interface AuthShellProps {
  title: string;
  subtitle: string;
  badge?: string;
  children: ReactNode;
  footer?: ReactNode;
  siteTheme?: SiteThemeId;
  ambientEffects?: boolean;
}

const SHELL_THEME_STYLES: Record<
  SiteThemeId,
  {
    badge: string;
    cardRing: string;
    leftPort: string;
    rightTopPort: string;
  }
> = {
  classic: {
    badge:
      'border-blue-200 bg-blue-50 text-blue-700 dark:border-blue-900 dark:bg-blue-950/60 dark:text-blue-300',
    cardRing: 'ring-blue-500/15 dark:ring-blue-400/20',
    leftPort: 'bg-blue-500 ring-blue-500/25 dark:bg-sky-400 dark:ring-sky-400/25',
    rightTopPort: 'bg-emerald-500 dark:bg-emerald-400',
  },
  christmas: {
    badge:
      'border-red-200 bg-red-50 text-red-700 dark:border-red-800/80 dark:bg-red-950/70 dark:text-red-300',
    cardRing: 'ring-emerald-600/20 dark:ring-emerald-500/25',
    leftPort: 'bg-red-600 ring-red-500/25 dark:bg-rose-400 dark:ring-rose-400/25',
    rightTopPort: 'bg-emerald-600 dark:bg-emerald-400',
  },
  new_years_2027: {
    badge:
      'border-amber-200 bg-amber-50 text-amber-800 dark:border-amber-700/80 dark:bg-amber-950/60 dark:text-amber-200',
    cardRing: 'ring-amber-500/25 dark:ring-amber-400/25',
    leftPort: 'bg-indigo-600 ring-amber-400/35 dark:bg-amber-300 dark:ring-amber-300/25',
    rightTopPort: 'bg-amber-500 dark:bg-amber-400',
  },
  halloween: {
    badge:
      'border-orange-200 bg-orange-50 text-orange-800 dark:border-orange-800/80 dark:bg-orange-950/60 dark:text-orange-300',
    cardRing: 'ring-purple-500/25 dark:ring-orange-500/25',
    leftPort: 'bg-orange-600 ring-purple-500/25 dark:bg-lime-400 dark:ring-lime-400/25',
    rightTopPort: 'bg-orange-500 dark:bg-orange-400',
  },
  thanksgiving: {
    badge:
      'border-amber-300 bg-amber-50 text-amber-900 dark:border-amber-800/80 dark:bg-amber-950/60 dark:text-amber-300',
    cardRing: 'ring-amber-600/20 dark:ring-amber-500/25',
    leftPort: 'bg-amber-600 ring-amber-500/25 dark:bg-amber-400 dark:ring-amber-400/25',
    rightTopPort: 'bg-orange-600 dark:bg-orange-400',
  },
};

export async function AuthShell({
  title,
  subtitle,
  badge,
  children,
  footer,
  siteTheme,
  ambientEffects,
}: AuthShellProps) {
  const persisted =
    siteTheme !== undefined && ambientEffects !== undefined
      ? null
      : await getSiteThemeSettings();
  const activeTheme = siteTheme ?? persisted?.siteTheme ?? 'christmas';
  const activeAmbient = ambientEffects ?? persisted?.ambientEffects ?? true;
  const themeDef = getSiteThemeDefinition(activeTheme);
  const themeStyles = SHELL_THEME_STYLES[activeTheme] ?? SHELL_THEME_STYLES.classic;
  const effectiveBadge = badge ?? (themeDef.badgeLabel || undefined);

  return (
    <main className="relative flex min-h-screen flex-col items-center justify-center overflow-hidden px-4 py-12">
      <AuthJourneyBackdrop siteTheme={activeTheme} />
      <SeasonalAmbientEffects siteTheme={activeTheme} enabled={activeAmbient} />
      <div className="absolute right-4 top-4 z-20">
        <ThemeToggle showLabels />
      </div>
      <div className="relative z-10 w-full max-w-md">
        <div className="mb-6 flex flex-col items-center text-center">
          <JourneyTraceLogo
            size={56}
            siteTheme={activeTheme}
            className="mb-3 drop-shadow-sm"
          />
          {effectiveBadge ? (
            <span
              className={`mb-2 inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-medium ${themeStyles.badge}`}
            >
              {effectiveBadge}
            </span>
          ) : null}
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900 dark:text-slate-100">
            {title}
          </h1>
          <p className="mt-1.5 text-balance text-sm text-slate-600 dark:text-slate-400">
            {subtitle}
          </p>
        </div>

        <section
          className={`relative rounded-2xl border border-slate-200/90 bg-white/95 p-6 shadow-xl shadow-slate-900/5 ring-1 backdrop-blur-md dark:border-slate-700/80 dark:bg-slate-900/95 dark:shadow-black/40 ${themeStyles.cardRing}`}
        >
          {/* Active Journey Node Connector Ports (visible on md+ framing the backdrop wires) */}
          <span
            aria-hidden="true"
            className={`pointer-events-none absolute -left-2 top-1/2 hidden h-3.5 w-3.5 -translate-y-1/2 rounded-full border-2 border-white shadow-xs ring-2 md:block dark:border-slate-900 ${themeStyles.leftPort}`}
          />
          <span
            aria-hidden="true"
            className={`pointer-events-none absolute -right-1.5 top-[34%] hidden h-3 w-3 rounded-full border-2 border-white shadow-xs md:block dark:border-slate-900 ${themeStyles.rightTopPort}`}
          />
          <span
            aria-hidden="true"
            className="pointer-events-none absolute -right-1.5 top-[68%] hidden h-3 w-3 rounded-full border-2 border-white bg-slate-300 shadow-xs md:block dark:border-slate-900 dark:bg-slate-600"
          />
          {children}
        </section>

        {footer ? (
          <div className="mt-4 text-center text-xs text-slate-500 dark:text-slate-400">
            {footer}
          </div>
        ) : null}
      </div>
    </main>
  );
}
