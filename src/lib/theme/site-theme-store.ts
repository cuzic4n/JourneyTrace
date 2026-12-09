import { eq } from 'drizzle-orm';
import { getDb, type Database } from '@/db';
import { siteSettings } from '@/db/schema';
import {
  normalizeSiteThemeId,
  type SiteThemeId,
  type SiteThemeSettings,
} from './site-themes';

export const SITE_SETTINGS_ROW_ID = 'default';

export const DEFAULT_SITE_THEME_SETTINGS: SiteThemeSettings = {
  siteTheme: 'christmas',
  ambientEffects: true,
  updatedAt: null,
};

/**
 * Loads the persisted site-wide theme configuration, falling back safely to
 * `classic` if the database or `site_settings` table has not been initialized yet.
 */
export async function getSiteThemeSettings(db?: Database): Promise<SiteThemeSettings> {
  try {
    const database = db ?? getDb();
    const rows = await database
      .select()
      .from(siteSettings)
      .where(eq(siteSettings.id, SITE_SETTINGS_ROW_ID))
      .limit(1);

    const row = rows[0];
    if (!row) {
      return DEFAULT_SITE_THEME_SETTINGS;
    }

    return {
      siteTheme: normalizeSiteThemeId(row.siteTheme),
      ambientEffects: row.ambientEffects,
      updatedAt: row.updatedAt ? row.updatedAt.toISOString() : null,
    };
  } catch {
    return DEFAULT_SITE_THEME_SETTINGS;
  }
}

export interface SaveSiteThemeInput {
  siteTheme: SiteThemeId;
  ambientEffects: boolean;
}

/**
 * Persists the site-wide seasonal theme & ambient effect toggle in Postgres.
 */
export async function saveSiteThemeSettings(
  input: SaveSiteThemeInput,
  actorId: string | null,
  db?: Database,
): Promise<SiteThemeSettings> {
  const database = db ?? getDb();
  const siteTheme = normalizeSiteThemeId(input.siteTheme);
  const ambientEffects = Boolean(input.ambientEffects);
  const now = new Date();

  await database
    .insert(siteSettings)
    .values({
      id: SITE_SETTINGS_ROW_ID,
      siteTheme,
      ambientEffects,
      updatedBy: actorId,
      updatedAt: now,
    })
    .onConflictDoUpdate({
      target: siteSettings.id,
      set: {
        siteTheme,
        ambientEffects,
        updatedBy: actorId,
        updatedAt: now,
      },
    });

  return getSiteThemeSettings(database);
}
