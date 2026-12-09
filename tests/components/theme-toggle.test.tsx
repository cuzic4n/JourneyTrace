import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { ThemeToggle } from '@/components/ThemeToggle';

describe('ThemeToggle', () => {
  it('renders an accessible Light / Dark / System segmented group in SSR', () => {
    const html = renderToStaticMarkup(<ThemeToggle />);

    expect(html).toContain('role="group"');
    expect(html).toContain('aria-label="Color theme"');
    expect(html).toContain('aria-label="Light theme"');
    expect(html).toContain('aria-label="Dark theme"');
    expect(html).toContain('aria-label="Match system theme"');
    // Server snapshot defaults to "system".
    expect(html).toContain('aria-label="Match system theme" aria-pressed="true"');
  });

  it('supports visible button labels when showLabels is enabled', () => {
    const html = renderToStaticMarkup(<ThemeToggle showLabels />);

    expect(html).toContain('>Light<');
    expect(html).toContain('>Dark<');
    expect(html).toContain('>System<');
  });
});
