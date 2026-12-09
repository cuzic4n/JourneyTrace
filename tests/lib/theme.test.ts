import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  THEME_CHANGE_EVENT,
  THEME_STORAGE_KEY,
  applyThemePreference,
  getThemeInitScript,
  parseThemePreference,
  readThemePreference,
  resolveTheme,
  subscribeThemePreference,
} from '@/lib/theme';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('parseThemePreference', () => {
  it('accepts valid preferences and falls back to system for invalid inputs', () => {
    expect(parseThemePreference('light')).toBe('light');
    expect(parseThemePreference('dark')).toBe('dark');
    expect(parseThemePreference('system')).toBe('system');
    expect(parseThemePreference('')).toBe('system');
    expect(parseThemePreference(null)).toBe('system');
    expect(parseThemePreference(undefined)).toBe('system');
    expect(parseThemePreference('sepia')).toBe('system');
  });
});

describe('resolveTheme', () => {
  it('prefers explicit light or dark over system preference', () => {
    expect(resolveTheme('light', true)).toBe('light');
    expect(resolveTheme('dark', false)).toBe('dark');
  });

  it('follows system preference when set to system', () => {
    expect(resolveTheme('system', true)).toBe('dark');
    expect(resolveTheme('system', false)).toBe('light');
  });
});

describe('getThemeInitScript', () => {
  it('returns an inline bootstrap script that applies theme class before first paint', () => {
    const script = getThemeInitScript();
    expect(script).toContain(THEME_STORAGE_KEY);
    expect(script).toContain('prefers-color-scheme: dark');
    expect(script).toContain('colorScheme');

    // Execute the generated script against stubbed DOM/storage APIs.
    const classes = new Set<string>(['stale']);
    const root = {
      classList: {
        remove: (...tokens: string[]) => tokens.forEach((t) => classes.delete(t)),
        add: (...tokens: string[]) => tokens.forEach((t) => classes.add(t)),
      },
      style: { colorScheme: '' },
    };

    const runInitScript = new Function('window', 'document', script) as (
      win: unknown,
      doc: unknown,
    ) => void;

    runInitScript(
      {
        localStorage: { getItem: () => 'dark' },
        matchMedia: () => ({ matches: false }),
      },
      { documentElement: root },
    );

    expect(classes.has('dark')).toBe(true);
    expect(classes.has('light')).toBe(false);
    expect(root.style.colorScheme).toBe('dark');

    runInitScript(
      {
        localStorage: { getItem: () => null },
        matchMedia: () => ({ matches: false }),
      },
      { documentElement: root },
    );

    expect(classes.has('light')).toBe(true);
    expect(classes.has('dark')).toBe(false);
    expect(root.style.colorScheme).toBe('light');
  });
});

describe('browser theme persistence and subscriptions', () => {
  function setupBrowserMocks(options: { initialStorage?: string | null; prefersDark?: boolean } = {}) {
    const store = new Map<string, string>();
    if (options.initialStorage != null) {
      store.set(THEME_STORAGE_KEY, options.initialStorage);
    }

    const classes = new Set<string>();
    const doc = {
      documentElement: {
        classList: {
          remove: (...tokens: string[]) => tokens.forEach((t) => classes.delete(t)),
          add: (...tokens: string[]) => tokens.forEach((t) => classes.add(t)),
        },
        style: { colorScheme: '' },
      },
    };

    const listeners = new Map<string, Set<(ev: unknown) => void>>();
    const mediaListeners = new Set<() => void>();
    let prefersDark = options.prefersDark ?? false;

    const win = {
      localStorage: {
        getItem: (k: string) => store.get(k) ?? null,
        setItem: (k: string, v: string) => store.set(k, v),
        removeItem: (k: string) => store.delete(k),
      },
      matchMedia: () => ({
        get matches() {
          return prefersDark;
        },
        addEventListener: (_type: string, cb: () => void) => mediaListeners.add(cb),
        removeEventListener: (_type: string, cb: () => void) => mediaListeners.delete(cb),
      }),
      addEventListener: (type: string, cb: (ev: unknown) => void) => {
        if (!listeners.has(type)) listeners.set(type, new Set());
        listeners.get(type)!.add(cb);
      },
      removeEventListener: (type: string, cb: (ev: unknown) => void) => {
        listeners.get(type)?.delete(cb);
      },
      dispatchEvent: (ev: Event) => {
        listeners.get(ev.type)?.forEach((cb) => cb(ev));
        return true;
      },
    };

    vi.stubGlobal('window', win);
    vi.stubGlobal('document', doc);

    return {
      store,
      classes,
      doc,
      win,
      triggerMediaChange: (nextDark: boolean) => {
        prefersDark = nextDark;
        mediaListeners.forEach((cb) => cb());
      },
      triggerStorage: (key: string | null, nextVal: string | null) => {
        if (key === null) {
          store.clear();
        } else if (nextVal === null) {
          store.delete(key);
        } else {
          store.set(key, nextVal);
        }
        listeners.get('storage')?.forEach((cb) => cb({ key }));
      },
    };
  }

  it('persists explicit themes, removes storage entry on system, and syncs DOM classes', () => {
    const env = setupBrowserMocks({ prefersDark: true });
    expect(readThemePreference()).toBe('system');

    expect(applyThemePreference('dark')).toBe('dark');
    expect(env.store.get(THEME_STORAGE_KEY)).toBe('dark');
    expect(env.classes.has('dark')).toBe(true);
    expect(env.doc.documentElement.style.colorScheme).toBe('dark');

    expect(applyThemePreference('light')).toBe('light');
    expect(env.store.get(THEME_STORAGE_KEY)).toBe('light');
    expect(env.classes.has('light')).toBe(true);
    expect(env.classes.has('dark')).toBe(false);
    expect(env.doc.documentElement.style.colorScheme).toBe('light');

    expect(applyThemePreference('system')).toBe('dark');
    expect(env.store.has(THEME_STORAGE_KEY)).toBe(false);
    expect(env.classes.has('dark')).toBe(true);
  });

  it('notifies subscribers on local events, storage updates, and OS theme changes', () => {
    const env = setupBrowserMocks({ prefersDark: false });
    const onStoreChange = vi.fn();
    const unsubscribe = subscribeThemePreference(onStoreChange);

    env.win.dispatchEvent(new Event(THEME_CHANGE_EVENT));
    expect(onStoreChange).toHaveBeenCalledTimes(1);

    env.triggerMediaChange(true);
    expect(onStoreChange).toHaveBeenCalledTimes(2);
    expect(env.classes.has('dark')).toBe(true);

    env.triggerStorage(THEME_STORAGE_KEY, 'light');
    expect(onStoreChange).toHaveBeenCalledTimes(3);
    expect(env.classes.has('light')).toBe(true);

    // Media change does not override explicit light preference.
    env.triggerMediaChange(true);
    expect(onStoreChange).toHaveBeenCalledTimes(3);
    expect(env.classes.has('light')).toBe(true);

    unsubscribe();
    env.win.dispatchEvent(new Event(THEME_CHANGE_EVENT));
    expect(onStoreChange).toHaveBeenCalledTimes(3);
  });
});
