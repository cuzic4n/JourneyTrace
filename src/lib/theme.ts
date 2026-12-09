export const THEME_STORAGE_KEY = 'journeytrace-theme';
export const THEME_CHANGE_EVENT = 'journeytrace:theme-change';

export type ThemePreference = 'light' | 'dark' | 'system';
export type ResolvedTheme = 'light' | 'dark';

/**
 * Normalizes a persisted or external theme value to a valid preference.
 */
export function parseThemePreference(value: unknown): ThemePreference {
  if (value === 'light' || value === 'dark' || value === 'system') {
    return value;
  }
  return 'system';
}

/**
 * Resolves a user preference plus OS color-scheme flag into a concrete light/dark mode.
 */
export function resolveTheme(
  preference: ThemePreference,
  systemPrefersDark: boolean,
): ResolvedTheme {
  if (preference === 'light' || preference === 'dark') {
    return preference;
  }
  return systemPrefersDark ? 'dark' : 'light';
}

/**
 * Checks the browser's current OS color-scheme preference.
 */
export function getSystemPrefersDark(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return false;
  }
  return window.matchMedia('(prefers-color-scheme: dark)').matches;
}

/**
 * Reads the persisted theme preference from localStorage safely.
 */
export function readThemePreference(): ThemePreference {
  if (typeof window === 'undefined') {
    return 'system';
  }
  try {
    return parseThemePreference(window.localStorage.getItem(THEME_STORAGE_KEY));
  } catch {
    return 'system';
  }
}

/**
 * Applies the resolved theme class and color-scheme to the document root.
 */
export function syncThemeToDocument(preference: ThemePreference): ResolvedTheme {
  const resolved = resolveTheme(preference, getSystemPrefersDark());
  if (typeof document !== 'undefined' && document.documentElement) {
    const root = document.documentElement;
    root.classList.remove('light', 'dark');
    root.classList.add(resolved);
    root.style.colorScheme = resolved;
  }
  return resolved;
}

/**
 * Persists a new theme preference, syncs DOM classes, and notifies listeners.
 */
export function applyThemePreference(preference: ThemePreference): ResolvedTheme {
  const normalized = parseThemePreference(preference);
  if (typeof window !== 'undefined') {
    try {
      if (normalized === 'system') {
        window.localStorage.removeItem(THEME_STORAGE_KEY);
      } else {
        window.localStorage.setItem(THEME_STORAGE_KEY, normalized);
      }
    } catch {
      // Ignore storage quota / privacy mode failures and still apply in-memory.
    }
  }
  const resolved = syncThemeToDocument(normalized);
  if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
    window.dispatchEvent(new Event(THEME_CHANGE_EVENT));
  }
  return resolved;
}

/**
 * Subscribes to theme changes from UI clicks, cross-tab storage, and OS preference updates.
 */
export function subscribeThemePreference(onStoreChange: () => void): () => void {
  if (typeof window === 'undefined') {
    return () => {};
  }

  const handleLocalChange = () => {
    onStoreChange();
  };

  const handleStorage = (event: StorageEvent) => {
    if (event.key === null || event.key === THEME_STORAGE_KEY) {
      syncThemeToDocument(readThemePreference());
      onStoreChange();
    }
  };

  const handleMediaChange = () => {
    const pref = readThemePreference();
    if (pref === 'system') {
      syncThemeToDocument('system');
      onStoreChange();
    }
  };

  window.addEventListener(THEME_CHANGE_EVENT, handleLocalChange);
  window.addEventListener('storage', handleStorage);

  const mediaQuery =
    typeof window.matchMedia === 'function'
      ? window.matchMedia('(prefers-color-scheme: dark)')
      : null;

  if (mediaQuery) {
    if (typeof mediaQuery.addEventListener === 'function') {
      mediaQuery.addEventListener('change', handleMediaChange);
    } else if (typeof mediaQuery.addListener === 'function') {
      mediaQuery.addListener(handleMediaChange);
    }
  }

  return () => {
    window.removeEventListener(THEME_CHANGE_EVENT, handleLocalChange);
    window.removeEventListener('storage', handleStorage);
    if (mediaQuery) {
      if (typeof mediaQuery.removeEventListener === 'function') {
        mediaQuery.removeEventListener('change', handleMediaChange);
      } else if (typeof mediaQuery.removeListener === 'function') {
        mediaQuery.removeListener(handleMediaChange);
      }
    }
  };
}

/**
 * Returns an inline initialization script that applies the stored theme before first paint.
 */
export function getThemeInitScript(): string {
  return `(function(){try{var k='${THEME_STORAGE_KEY}';var v=window.localStorage.getItem(k);var m=window.matchMedia&&window.matchMedia('(prefers-color-scheme: dark)').matches;var t=(v==='light'||v==='dark')?v:(m?'dark':'light');var r=document.documentElement;r.classList.remove('light','dark');r.classList.add(t);r.style.colorScheme=t;}catch(e){}})();`;
}
