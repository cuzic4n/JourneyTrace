export const SITE_THEME_IDS = [
  'classic',
  'christmas',
  'new_years_2027',
  'halloween',
  'thanksgiving',
] as const;

export type SiteThemeId = (typeof SITE_THEME_IDS)[number];

export interface SiteThemeSettings {
  siteTheme: SiteThemeId;
  ambientEffects: boolean;
  updatedAt: string | null;
}

export interface SiteThemeDefinition {
  id: SiteThemeId;
  name: string;
  shortTag: string;
  seasonLabel: string;
  badgeLabel: string;
  description: string;
  ambientLabel: string;
  hasAmbientEffect: boolean;
  swatches: [string, string, string, string];
}

export const SITE_THEMES: readonly SiteThemeDefinition[] = [
  {
    id: 'classic',
    name: 'Classic',
    shortTag: 'CLASSIC',
    seasonLabel: 'YEAR-ROUND',
    badgeLabel: '',
    description:
      'Clean year-round slate & cobalt journey canvas with crisp high-contrast traces.',
    ambientLabel: 'None',
    hasAmbientEffect: false,
    swatches: ['#0F172A', '#1E3A8A', '#2563EB', '#10B981'],
  },
  {
    id: 'christmas',
    name: 'Christmas',
    shortTag: 'CHRISTMAS',
    seasonLabel: 'DECEMBER',
    badgeLabel: 'Holiday Edition',
    description:
      'Evergreen pine slate, holly crimson, and warm gold accents with gentle snowfall.',
    ambientLabel: 'Falling Snow',
    hasAmbientEffect: true,
    swatches: ['#064E3B', '#B91C1C', '#F59E0B', '#10B981'],
  },
  {
    id: 'new_years_2027',
    name: "New Year's 2027",
    shortTag: '2027',
    seasonLabel: 'LATE DEC - JAN',
    badgeLabel: "New Year's 2027",
    description:
      'Midnight indigo & champagne gold with celebratory 2027 sparkle confetti.',
    ambientLabel: 'Gold Confetti',
    hasAmbientEffect: true,
    swatches: ['#0F172A', '#1E1B4B', '#F59E0B', '#FDE68A'],
  },
  {
    id: 'halloween',
    name: 'Halloween',
    shortTag: 'HALLOWEEN',
    seasonLabel: 'OCTOBER',
    badgeLabel: 'Halloween Edition',
    description:
      "Obsidian midnight violet, jack-o'-lantern ember, and eerie spectral lime traces.",
    ambientLabel: 'Rising Embers',
    hasAmbientEffect: true,
    swatches: ['#1E1B4B', '#4C1D95', '#F97316', '#84CC16'],
  },
  {
    id: 'thanksgiving',
    name: 'Thanksgiving',
    shortTag: 'THANKSGIVING',
    seasonLabel: 'NOVEMBER',
    badgeLabel: 'Harvest Edition',
    description:
      'Warm roasted espresso, harvest amber, and golden-wheat autumn foliage tones.',
    ambientLabel: 'Falling Leaves',
    hasAmbientEffect: true,
    swatches: ['#431407', '#9A3412', '#D97706', '#F59E0B'],
  },
] as const;

export const SITE_THEME_MAP: Record<SiteThemeId, SiteThemeDefinition> = Object.fromEntries(
  SITE_THEMES.map((theme) => [theme.id, theme]),
) as Record<SiteThemeId, SiteThemeDefinition>;

export function normalizeSiteThemeId(raw: string | null | undefined): SiteThemeId {
  const clean = raw?.trim().toLowerCase();
  if (clean && (SITE_THEME_IDS as readonly string[]).includes(clean)) {
    return clean as SiteThemeId;
  }
  return 'classic';
}

export function getSiteThemeDefinition(id: SiteThemeId): SiteThemeDefinition {
  return SITE_THEME_MAP[id] ?? SITE_THEME_MAP.classic;
}

export const SITE_THEME_HEADER_ACCENT: Record<SiteThemeId, string | null> = {
  classic: null,
  christmas: 'bg-gradient-to-r from-emerald-600 via-red-600 to-amber-400',
  new_years_2027: 'bg-gradient-to-r from-indigo-600 via-amber-400 to-sky-400',
  halloween: 'bg-gradient-to-r from-purple-700 via-orange-500 to-lime-400',
  thanksgiving: 'bg-gradient-to-r from-amber-800 via-orange-500 to-amber-400',
};
