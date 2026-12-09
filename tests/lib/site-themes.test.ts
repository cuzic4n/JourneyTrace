import { describe, expect, it } from 'vitest';
import {
  getSiteThemeDefinition,
  normalizeSiteThemeId,
  SITE_THEME_IDS,
  SITE_THEMES,
} from '@/lib/theme/site-themes';

describe('site theme catalog helpers', () => {
  it('exposes classic, christmas, new_years_2027, halloween, and thanksgiving themes with valid swatches', () => {
    expect(SITE_THEME_IDS).toEqual([
      'classic',
      'christmas',
      'new_years_2027',
      'halloween',
      'thanksgiving',
    ]);
    expect(SITE_THEMES).toHaveLength(5);

    for (const theme of SITE_THEMES) {
      expect(theme.name.length).toBeGreaterThan(0);
      expect(theme.description.length).toBeGreaterThan(0);
      expect(theme.swatches).toHaveLength(4);
      for (const hex of theme.swatches) {
        expect(hex).toMatch(/^#[0-9a-f]{6}$/i);
      }
      expect(getSiteThemeDefinition(theme.id)).toEqual(theme);
    }

    expect(getSiteThemeDefinition('classic').hasAmbientEffect).toBe(false);
    expect(getSiteThemeDefinition('christmas').ambientLabel).toBe('Falling Snow');
    expect(getSiteThemeDefinition('new_years_2027').ambientLabel).toBe('Gold Confetti');
    expect(getSiteThemeDefinition('halloween').ambientLabel).toBe('Rising Embers');
    expect(getSiteThemeDefinition('thanksgiving').ambientLabel).toBe('Falling Leaves');
  });

  it('normalizes valid theme IDs and falls back cleanly to classic for unknown inputs', () => {
    expect(normalizeSiteThemeId('CHRISTMAS')).toBe('christmas');
    expect(normalizeSiteThemeId(' new_years_2027 ')).toBe('new_years_2027');
    expect(normalizeSiteThemeId('halloween')).toBe('halloween');
    expect(normalizeSiteThemeId('thanksgiving')).toBe('thanksgiving');
    expect(normalizeSiteThemeId('')).toBe('classic');
    expect(normalizeSiteThemeId(null)).toBe('classic');
    expect(normalizeSiteThemeId(undefined)).toBe('classic');
    expect(normalizeSiteThemeId('easter')).toBe('classic');
  });
});
