'use client';

import { useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import {
  Check,
  CheckCircle2,
  Loader2,
  Palette,
  Sparkles,
  XCircle,
} from 'lucide-react';
import { JourneyTraceLogo } from '@/components/JourneyTraceLogo';
import { AuthJourneyBackdrop } from '@/components/auth/AuthJourneyBackdrop';
import { SeasonalAmbientEffects } from '@/components/auth/SeasonalAmbientEffects';
import {
  SITE_THEMES,
  getSiteThemeDefinition,
  type SiteThemeId,
  type SiteThemeSettings,
} from '@/lib/theme/site-themes';

interface SiteThemeSettingsClientProps {
  initialSettings: SiteThemeSettings;
}

const PREVIEW_THUMB_BG: Record<SiteThemeId, string> = {
  classic: 'bg-gradient-to-br from-slate-100 via-blue-50 to-slate-200 dark:from-slate-900 dark:via-slate-800 dark:to-blue-950',
  christmas:
    'bg-gradient-to-br from-emerald-950 via-emerald-900 to-red-950',
  new_years_2027:
    'bg-gradient-to-br from-slate-950 via-indigo-950 to-amber-950',
  halloween:
    'bg-gradient-to-br from-slate-950 via-purple-950 to-orange-950',
  thanksgiving:
    'bg-gradient-to-br from-stone-900 via-orange-950 to-amber-900',
};

const PREVIEW_THUMB_ACCENT: Record<SiteThemeId, string> = {
  classic: 'stroke-blue-500 dark:stroke-sky-400',
  christmas: 'stroke-emerald-400',
  new_years_2027: 'stroke-amber-300',
  halloween: 'stroke-orange-400',
  thanksgiving: 'stroke-amber-400',
};

export function SiteThemeSettingsClient({ initialSettings }: SiteThemeSettingsClientProps) {
  const router = useRouter();
  const [savedSettings, setSavedSettings] = useState<SiteThemeSettings>(initialSettings);
  const [previewTheme, setPreviewTheme] = useState<SiteThemeId>(initialSettings.siteTheme);
  const [previewAmbient, setPreviewAmbient] = useState<boolean>(initialSettings.ambientEffects);

  const [saving, setSaving] = useState(false);
  const [saveMessage, setSaveMessage] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const savedThemeRef = useRef<SiteThemeId>(savedSettings.siteTheme);
  useEffect(() => {
    savedThemeRef.current = savedSettings.siteTheme;
  }, [savedSettings.siteTheme]);

  // Live-preview the selected theme's site-wide color tokens immediately on <html>
  useEffect(() => {
    document.documentElement.dataset.siteTheme = previewTheme;
  }, [previewTheme]);

  // Restore the persisted live theme when navigating away without activating preview changes
  useEffect(() => {
    return () => {
      document.documentElement.dataset.siteTheme = savedThemeRef.current;
    };
  }, []);

  const liveDef = getSiteThemeDefinition(savedSettings.siteTheme);
  const previewDef = getSiteThemeDefinition(previewTheme);
  const isDirty =
    previewTheme !== savedSettings.siteTheme || previewAmbient !== savedSettings.ambientEffects;

  async function handleActivateSiteWide() {
    setSaving(true);
    setSaveMessage(null);
    setErrorMessage(null);

    try {
      const res = await fetch('/api/settings/theme', {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          siteTheme: previewTheme,
          ambientEffects: previewAmbient,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        settings?: SiteThemeSettings;
        error?: string;
      };
      if (!res.ok || !data.settings) {
        setErrorMessage(data.error ?? `Unable to update site theme (HTTP ${res.status})`);
        return;
      }

      setSavedSettings(data.settings);
      setPreviewTheme(data.settings.siteTheme);
      setPreviewAmbient(data.settings.ambientEffects);
      const updatedDef = getSiteThemeDefinition(data.settings.siteTheme);
      setSaveMessage(
        `${updatedDef.name} theme is now live site-wide across login, auth, and header branding.`,
      );
      router.refresh();
    } catch {
      setErrorMessage('Network error while saving site theme settings.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="space-y-6">
      {/* Control Center Status & Activation Bar */}
      <section className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-slate-200 bg-white px-5 py-4 shadow-xs dark:border-slate-800 dark:bg-slate-900">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1.5 rounded-full border border-blue-200 bg-blue-50 px-2.5 py-0.5 text-[11px] font-semibold text-blue-800 dark:border-blue-800 dark:bg-blue-950/60 dark:text-blue-200">
              <Palette className="h-3 w-3" aria-hidden="true" />
              <span>SITE THEME CONTROL CENTER</span>
            </span>
            <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-800 dark:border-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-200">
              <CheckCircle2 className="h-3 w-3" aria-hidden="true" />
              <span>LIVE: {liveDef.name.toUpperCase()}</span>
            </span>
          </div>
          <p className="text-xs text-slate-600 dark:text-slate-400">
            Click any theme below to live-preview its login canvas, seasonal logo, and ambient
            particles before activating it site-wide.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          {isDirty ? (
            <button
              type="button"
              disabled={saving}
              onClick={() => {
                setPreviewTheme(savedSettings.siteTheme);
                setPreviewAmbient(savedSettings.ambientEffects);
                setErrorMessage(null);
              }}
              className="inline-flex min-h-9 items-center rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50 disabled:opacity-60 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
            >
              Reset Preview
            </button>
          ) : null}

          <button
            type="button"
            onClick={() => void handleActivateSiteWide()}
            disabled={saving || !isDirty}
            className={`inline-flex min-h-9 items-center gap-1.5 rounded-lg px-4 py-1.5 text-xs font-semibold shadow-xs transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 ${
              isDirty
                ? 'bg-blue-600 text-white hover:bg-blue-700 disabled:opacity-60'
                : 'cursor-default border border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-200'
            }`}
          >
            {saving ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
            ) : (
              <Check className="h-3.5 w-3.5" aria-hidden="true" />
            )}
            <span>{isDirty ? 'Activate Site-Wide' : 'Active Site-Wide'}</span>
          </button>
        </div>
      </section>

      {errorMessage ? (
        <div
          role="alert"
          className="flex items-start gap-2.5 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs text-rose-800 dark:border-rose-900/70 dark:bg-rose-950/50 dark:text-rose-200"
        >
          <XCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          <span>{errorMessage}</span>
        </div>
      ) : null}

      {saveMessage ? (
        <div
          role="status"
          className="flex items-start gap-2.5 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-xs text-emerald-800 dark:border-emerald-900/70 dark:bg-emerald-950/50 dark:text-emerald-200"
        >
          <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          <span>{saveMessage}</span>
        </div>
      ) : null}

      {/* Interactive Live Preview + Theme Details Panel */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
        {/* Framed Live Login Canvas Preview */}
        <div className="relative min-h-[380px] overflow-hidden rounded-xl border border-slate-200 bg-slate-50 shadow-xs lg:col-span-8 dark:border-slate-800 dark:bg-slate-950">
          <AuthJourneyBackdrop siteTheme={previewTheme} alwaysShowGraph />
          <SeasonalAmbientEffects siteTheme={previewTheme} enabled={previewAmbient} />

          <div className="relative z-10 flex h-full min-h-[380px] flex-col items-center justify-center px-4 py-8">
            <div className="absolute left-3.5 top-3.5 inline-flex items-center gap-1.5 rounded-full border border-slate-200/80 bg-white/85 px-2.5 py-1 text-[10px] font-semibold tracking-wide text-slate-700 backdrop-blur-sm dark:border-slate-700/80 dark:bg-slate-900/85 dark:text-slate-200">
              <span>LOGIN NODE PREVIEW · {previewDef.shortTag}</span>
            </div>

            <div className="w-full max-w-[260px]">
              <div className="mb-3 flex flex-col items-center text-center">
                <JourneyTraceLogo size={40} siteTheme={previewTheme} className="mb-1.5 drop-shadow-sm" />
                {previewDef.badgeLabel ? (
                  <span className="mb-1 rounded-full border border-slate-300/80 bg-white/90 px-2 py-0.5 text-[10px] font-medium text-slate-700 dark:border-slate-700 dark:bg-slate-900/90 dark:text-slate-200">
                    {previewDef.badgeLabel}
                  </span>
                ) : null}
                <div className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  JourneyTrace
                </div>
                <div className="text-[10px] text-slate-500 dark:text-slate-400">
                  AIC Journey Replay &amp; Debugger
                </div>
              </div>

              <div className="relative rounded-xl border border-slate-200/90 bg-white/95 p-3.5 shadow-lg dark:border-slate-700/80 dark:bg-slate-900/95">
                <span
                  aria-hidden="true"
                  className="absolute -left-1.5 top-1/2 h-2.5 w-2.5 -translate-y-1/2 rounded-full border border-white bg-blue-500 dark:border-slate-900 dark:bg-sky-400"
                />
                <span
                  aria-hidden="true"
                  className="absolute -right-1.5 top-[36%] h-2.5 w-2.5 rounded-full border border-white bg-emerald-500 dark:border-slate-900 dark:bg-emerald-400"
                />
                <div className="space-y-2">
                  <div className="flex h-7 items-center justify-center rounded-md bg-slate-900 text-[10px] font-semibold text-white dark:bg-slate-100 dark:text-slate-900">
                    Sign in with SSO
                  </div>
                  <div className="h-6 rounded-md border border-slate-200 bg-slate-50 dark:border-slate-700 dark:bg-slate-950" />
                  <div className="h-6 rounded-md border border-slate-200 bg-slate-50 dark:border-slate-700 dark:bg-slate-950" />
                  <div className="flex h-7 items-center justify-center rounded-md bg-blue-600 text-[10px] font-semibold text-white">
                    Sign In
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>

        {/* Selected Theme Details & Ambient Toggle */}
        <aside className="flex flex-col justify-between gap-5 rounded-xl border border-slate-200 bg-white p-5 shadow-xs lg:col-span-4 dark:border-slate-800 dark:bg-slate-900">
          <div className="space-y-3">
            <div className="flex items-start justify-between gap-3">
              <div>
                <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  {previewDef.seasonLabel}
                </div>
                <h2 className="mt-0.5 text-lg font-semibold text-slate-900 dark:text-slate-100">
                  {previewDef.name}
                </h2>
              </div>
              <JourneyTraceLogo size={44} siteTheme={previewTheme} className="shrink-0" />
            </div>

            <p className="text-xs leading-relaxed text-slate-600 dark:text-slate-400">
              {previewDef.description}
            </p>

            <div className="flex items-center gap-2 pt-1">
              <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                Palette:
              </span>
              <div className="flex items-center gap-1.5">
                {previewDef.swatches.map((hex) => (
                  <span
                    key={hex}
                    title={hex}
                    style={{ backgroundColor: hex }}
                    className="h-4 w-4 rounded-full border border-slate-300/80 shadow-2xs dark:border-slate-700"
                  />
                ))}
              </div>
            </div>
          </div>

          <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 dark:border-slate-800 dark:bg-slate-950/60">
            <div className="flex items-center justify-between gap-3">
              <div className="min-w-0">
                <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-900 dark:text-slate-100">
                  <Sparkles className="h-3.5 w-3.5 text-amber-500" aria-hidden="true" />
                  <span>
                    Ambient Effects
                    {previewDef.hasAmbientEffect ? ` (${previewDef.ambientLabel})` : ''}
                  </span>
                </div>
                <p className="mt-1 text-[11px] leading-relaxed text-slate-500 dark:text-slate-400">
                  Shown only on login, setup, and invite pages — kept hidden inside the replay
                  workbench.
                </p>
              </div>

              <button
                type="button"
                role="switch"
                aria-checked={previewAmbient}
                aria-label="Toggle ambient seasonal effects"
                disabled={!previewDef.hasAmbientEffect}
                onClick={() => setPreviewAmbient((prev) => !prev)}
                className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer items-center rounded-full border-2 border-transparent transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 disabled:cursor-not-allowed disabled:opacity-45 ${
                  previewAmbient && previewDef.hasAmbientEffect
                    ? 'bg-blue-600'
                    : 'bg-slate-300 dark:bg-slate-700'
                }`}
              >
                <span
                  className={`inline-block h-4 w-4 transform rounded-full bg-white shadow-xs transition-transform ${
                    previewAmbient && previewDef.hasAmbientEffect
                      ? 'translate-x-5'
                      : 'translate-x-0.5'
                  }`}
                />
              </button>
            </div>
          </div>
        </aside>
      </div>

      {/* 5-Theme Selector Grid */}
      <section aria-labelledby="theme-grid-heading" className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3
            id="theme-grid-heading"
            className="text-xs font-semibold uppercase tracking-wider text-slate-600 dark:text-slate-400"
          >
            Select Site Theme ({SITE_THEMES.length} Available)
          </h3>
          <span className="text-[11px] text-slate-500 dark:text-slate-400">
            Vector SVG journey canvas · Zero heavy image assets
          </span>
        </div>

        <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2 lg:grid-cols-5">
          {SITE_THEMES.map((theme) => {
            const isSelected = previewTheme === theme.id;
            const isLive = savedSettings.siteTheme === theme.id;

            return (
              <button
                key={theme.id}
                type="button"
                onClick={() => {
                  setPreviewTheme(theme.id);
                  setSaveMessage(null);
                }}
                aria-pressed={isSelected}
                className={`group flex flex-col justify-between rounded-xl border p-3 text-left transition-all focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 ${
                  isSelected
                    ? 'border-blue-600 bg-white ring-2 ring-blue-500/20 dark:border-blue-400 dark:bg-slate-900 dark:ring-blue-400/25'
                    : 'border-slate-200 bg-white hover:border-slate-300 hover:shadow-xs dark:border-slate-800 dark:bg-slate-900 dark:hover:border-slate-700'
                }`}
              >
                <div>
                  {/* Miniature Journey Theme Thumbnail */}
                  <div
                    className={`relative h-24 w-full overflow-hidden rounded-lg border border-slate-200/70 dark:border-slate-700/70 ${PREVIEW_THUMB_BG[theme.id]}`}
                  >
                    <svg
                      viewBox="0 0 200 100"
                      className="h-full w-full opacity-90"
                      aria-hidden="true"
                    >
                      <path
                        d="M 16 64 C 46 64, 48 34, 80 34"
                        fill="none"
                        className={PREVIEW_THUMB_ACCENT[theme.id]}
                        strokeWidth="2.2"
                      />
                      <path
                        d="M 120 34 C 152 34, 152 62, 182 62"
                        fill="none"
                        className={PREVIEW_THUMB_ACCENT[theme.id]}
                        strokeWidth="2.2"
                      />
                      <rect
                        x="76"
                        y="26"
                        width="48"
                        height="48"
                        rx="8"
                        className="fill-white/95 stroke-slate-300 dark:fill-slate-900/95 dark:stroke-slate-600"
                        strokeWidth="1.5"
                      />
                    </svg>

                    <div className="pointer-events-none absolute inset-0 flex items-center justify-center pt-1">
                      <JourneyTraceLogo size={24} siteTheme={theme.id} />
                    </div>

                    {isLive ? (
                      <span className="absolute left-2 top-2 inline-flex items-center gap-1 rounded-md bg-emerald-600 px-1.5 py-0.5 text-[9px] font-bold tracking-wide text-white shadow-xs">
                        <Check className="h-2.5 w-2.5" aria-hidden="true" />
                        <span>LIVE</span>
                      </span>
                    ) : null}
                  </div>

                  <div className="mt-3 flex items-baseline justify-between gap-2">
                    <span className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                      {theme.name}
                    </span>
                    <span className="text-[9.5px] font-semibold tracking-wider text-slate-400 dark:text-slate-500">
                      {theme.seasonLabel}
                    </span>
                  </div>

                  <p className="mt-1.5 line-clamp-3 text-[11px] leading-relaxed text-slate-600 dark:text-slate-400">
                    {theme.description}
                  </p>
                </div>

                <div className="mt-3 flex items-center justify-between border-t border-slate-100 pt-2.5 dark:border-slate-800">
                  <div className="flex items-center gap-1">
                    {theme.swatches.map((hex) => (
                      <span
                        key={hex}
                        style={{ backgroundColor: hex }}
                        className="h-3 w-3 rounded-full border border-slate-300/70 dark:border-slate-700"
                      />
                    ))}
                  </div>
                  <span className="text-[10px] font-medium text-slate-500 dark:text-slate-400">
                    {theme.ambientLabel}
                  </span>
                </div>
              </button>
            );
          })}
        </div>
      </section>
    </div>
  );
}
