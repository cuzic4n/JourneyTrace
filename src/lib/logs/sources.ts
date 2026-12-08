import { z } from 'zod';

export const ALLOWED_DEBUG_LOG_SOURCES = [
  'am-everything',
  'idm-everything',
  'am-core',
  'am-access',
  'idm-core',
  'idm-activity',
  'idm-sync',
] as const;

export type DebugLogSource = (typeof ALLOWED_DEBUG_LOG_SOURCES)[number];

export const DEFAULT_DEBUG_LOG_SOURCES: readonly DebugLogSource[] = [
  'am-everything',
  'idm-everything',
];

export interface DebugLogSourceOption {
  id: DebugLogSource;
  label: string;
  shortLabel: string;
  description: string;
  tier: 'primary' | 'advanced';
  category: 'am' | 'idm';
}

export const DEBUG_LOG_SOURCE_OPTIONS: readonly DebugLogSourceOption[] = [
  {
    id: 'am-everything',
    label: 'AM Everything',
    shortLabel: 'am-everything',
    description:
      'Access Management script exceptions, node debug logs, and AM access events.',
    tier: 'primary',
    category: 'am',
  },
  {
    id: 'idm-everything',
    label: 'IDM Everything',
    shortLabel: 'idm-everything',
    description:
      'Identity Management managed-object lookup, patch, create, and sync errors triggered by IDM journey nodes.',
    tier: 'primary',
    category: 'idm',
  },
  {
    id: 'am-core',
    label: 'AM Core',
    shortLabel: 'am-core',
    description: 'Narrower AM core debug and script execution logs.',
    tier: 'advanced',
    category: 'am',
  },
  {
    id: 'am-access',
    label: 'AM Access',
    shortLabel: 'am-access',
    description: 'AM HTTP access attempt and outcome audit events.',
    tier: 'advanced',
    category: 'am',
  },
  {
    id: 'idm-core',
    label: 'IDM Core',
    shortLabel: 'idm-core',
    description: 'Narrower IDM core debug and script execution logs.',
    tier: 'advanced',
    category: 'idm',
  },
  {
    id: 'idm-activity',
    label: 'IDM Activity',
    shortLabel: 'idm-activity',
    description: 'IDM managed-object create, patch, and delete activity audit.',
    tier: 'advanced',
    category: 'idm',
  },
  {
    id: 'idm-sync',
    label: 'IDM Sync',
    shortLabel: 'idm-sync',
    description: 'IDM synchronization and reconciliation logs.',
    tier: 'advanced',
    category: 'idm',
  },
];

const ALLOWED_SET = new Set<string>(ALLOWED_DEBUG_LOG_SOURCES);

export function isDebugLogSource(value: unknown): value is DebugLogSource {
  return typeof value === 'string' && ALLOWED_SET.has(value);
}

export function isIdmLogSource(source: DebugLogSource): boolean {
  return source.startsWith('idm-');
}

export const debugLogSourceSchema = z.enum(ALLOWED_DEBUG_LOG_SOURCES);

export const debugLogSourcesSchema = z
  .array(debugLogSourceSchema)
  .max(ALLOWED_DEBUG_LOG_SOURCES.length)
  .transform((items) => Array.from(new Set(items)));

/**
 * Resolves configured tenant debug log sources, defaulting null/undefined to
 * `['am-everything', 'idm-everything']` while preserving an explicit empty array `[]`.
 */
export function resolveTenantLogSources(raw: unknown): DebugLogSource[] {
  if (raw == null) {
    return [...DEFAULT_DEBUG_LOG_SOURCES];
  }
  if (Array.isArray(raw)) {
    const deduped: DebugLogSource[] = [];
    const seen = new Set<DebugLogSource>();
    for (const item of raw) {
      if (isDebugLogSource(item) && !seen.has(item)) {
        seen.add(item);
        deduped.push(item);
      }
    }
    return deduped;
  }
  return [...DEFAULT_DEBUG_LOG_SOURCES];
}

export type ParseDebugSourcesResult =
  | { ok: true; sources: DebugLogSource[] | undefined }
  | { ok: false; error: string };

/**
 * Parses an optional comma-separated `debugSources` query parameter against the strict
 * allowlist (`none` or empty string means `[]`).
 */
export function parseDebugSourcesQueryParam(raw: string | null): ParseDebugSourcesResult {
  if (raw === null) {
    return { ok: true, sources: undefined };
  }
  const trimmed = raw.trim();
  if (trimmed === '' || trimmed.toLowerCase() === 'none') {
    return { ok: true, sources: [] };
  }

  const tokens = trimmed
    .split(',')
    .map((part) => part.trim())
    .filter((part) => part.length > 0);

  const deduped: DebugLogSource[] = [];
  const seen = new Set<DebugLogSource>();
  for (const token of tokens) {
    if (!isDebugLogSource(token)) {
      return {
        ok: false,
        error: `Unsupported log source "${token}". Allowed sources: ${ALLOWED_DEBUG_LOG_SOURCES.join(', ')}`,
      };
    }
    if (!seen.has(token)) {
      seen.add(token);
      deduped.push(token);
    }
  }

  return { ok: true, sources: deduped };
}
