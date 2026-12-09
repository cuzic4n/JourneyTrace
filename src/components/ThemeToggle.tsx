'use client';

import { useSyncExternalStore } from 'react';
import { Monitor, Moon, Sun } from 'lucide-react';
import {
  applyThemePreference,
  readThemePreference,
  subscribeThemePreference,
  type ThemePreference,
} from '@/lib/theme';

const THEME_OPTIONS: ReadonlyArray<{
  value: ThemePreference;
  label: string;
  description: string;
  Icon: typeof Sun;
}> = [
  { value: 'light', label: 'Light', description: 'Light theme', Icon: Sun },
  { value: 'dark', label: 'Dark', description: 'Dark theme', Icon: Moon },
  { value: 'system', label: 'System', description: 'Match system theme', Icon: Monitor },
];

function getServerThemePreference(): ThemePreference {
  return 'system';
}

interface ThemeToggleProps {
  showLabels?: boolean;
}

export function ThemeToggle({ showLabels = false }: ThemeToggleProps) {
  const preference = useSyncExternalStore(
    subscribeThemePreference,
    readThemePreference,
    getServerThemePreference,
  );

  return (
    <div
      role="group"
      aria-label="Color theme"
      className="inline-flex items-center gap-0.5 rounded-lg border border-slate-300 bg-slate-100/90 p-0.5 shadow-xs dark:border-slate-700 dark:bg-slate-800/90"
    >
      {THEME_OPTIONS.map(({ value, label, description, Icon }) => {
        const active = preference === value;
        return (
          <button
            key={value}
            type="button"
            onClick={() => applyThemePreference(value)}
            aria-label={description}
            aria-pressed={active}
            title={description}
            className={`inline-flex min-h-7 items-center gap-1 rounded-md px-2 py-1 text-[11px] font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-blue-600 ${
              active
                ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-700 dark:text-slate-50'
                : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100'
            }`}
          >
            <Icon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            {showLabels ? <span>{label}</span> : <span className="sr-only">{label}</span>}
          </button>
        );
      })}
    </div>
  );
}
