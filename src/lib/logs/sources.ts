import { z } from 'zod';

/**
 * Official PingOne AIC `/monitoring/logs` sources:
 * https://docs.pingidentity.com/pingoneaic/tenants/audit-debug-log-sources.html
 */
export const ALLOWED_DEBUG_LOG_SOURCES = [
  'am-everything',
  'idm-everything',
  'am-access',
  'am-activity',
  'am-authentication',
  'am-config',
  'am-core',
  'environment-access',
  'idm-access',
  'idm-activity',
  'idm-authentication',
  'idm-config',
  'idm-core',
  'idm-recon',
  'idm-sync',
  'iga-api',
  'jas',
  'ws-everything',
  'ws-activity',
  'ws-config',
  'ws-core',
] as const;

export type DebugLogSource = (typeof ALLOWED_DEBUG_LOG_SOURCES)[number];

export const DEFAULT_DEBUG_LOG_SOURCES: readonly DebugLogSource[] = [
  'am-everything',
  'idm-everything',
];

export type DebugLogSourceCategory = 'am' | 'idm' | 'platform' | 'ws';

export interface DebugLogSourceOption {
  id: DebugLogSource;
  label: string;
  shortLabel: string;
  description: string;
  tier: 'primary' | 'advanced';
  category: DebugLogSourceCategory;
}

export const DEBUG_LOG_SOURCE_CATEGORY_LABELS: Readonly<Record<DebugLogSourceCategory, string>> = {
  am: 'Access Management (AM)',
  idm: 'Identity Management (IDM)',
  platform: 'Platform, Ingress & Governance',
  ws: 'Web Services (Workspaces)',
};

export const DEBUG_LOG_SOURCE_OPTIONS: readonly DebugLogSourceOption[] = [
  {
    id: 'am-everything',
    label: 'AM Everything (Default)',
    shortLabel: 'am-everything',
    description:
      'Recommended default for AM: aggregates AM script exceptions, node debug logs, access, activity, and config events.',
    tier: 'primary',
    category: 'am',
  },
  {
    id: 'idm-everything',
    label: 'IDM Everything (Default)',
    shortLabel: 'idm-everything',
    description:
      'Recommended default for IDM: aggregates IDM managed-object lookup, patch, create, recon, and sync errors from IDM journey nodes.',
    tier: 'primary',
    category: 'idm',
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
    id: 'am-activity',
    label: 'AM Activity',
    shortLabel: 'am-activity',
    description: 'AM session and identity activity audit logs.',
    tier: 'advanced',
    category: 'am',
  },
  {
    id: 'am-authentication',
    label: 'AM Authentication',
    shortLabel: 'am-authentication',
    description:
      'AM tree/node authentication audit events (always pulled in Pass 1 for step replay; enable to also show raw entries in debug logs).',
    tier: 'advanced',
    category: 'am',
  },
  {
    id: 'am-config',
    label: 'AM Config',
    shortLabel: 'am-config',
    description: 'AM configuration change audit events.',
    tier: 'advanced',
    category: 'am',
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
    id: 'idm-access',
    label: 'IDM Access',
    shortLabel: 'idm-access',
    description: 'IDM HTTP/REST endpoint access audit events.',
    tier: 'advanced',
    category: 'idm',
  },
  {
    id: 'idm-activity',
    label: 'IDM Activity',
    shortLabel: 'idm-activity',
    description: 'IDM managed-object create, read, patch, and delete activity audit.',
    tier: 'advanced',
    category: 'idm',
  },
  {
    id: 'idm-authentication',
    label: 'IDM Authentication',
    shortLabel: 'idm-authentication',
    description: 'IDM authentication audit events.',
    tier: 'advanced',
    category: 'idm',
  },
  {
    id: 'idm-config',
    label: 'IDM Config',
    shortLabel: 'idm-config',
    description: 'IDM configuration update audit events.',
    tier: 'advanced',
    category: 'idm',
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
    id: 'idm-recon',
    label: 'IDM Recon',
    shortLabel: 'idm-recon',
    description: 'IDM reconciliation execution logs.',
    tier: 'advanced',
    category: 'idm',
  },
  {
    id: 'idm-sync',
    label: 'IDM Sync',
    shortLabel: 'idm-sync',
    description: 'IDM implicit/live synchronization logs.',
    tier: 'advanced',
    category: 'idm',
  },
  {
    id: 'environment-access',
    label: 'Environment Access',
    shortLabel: 'environment-access',
    description: 'Tenant environment / ingress edge HTTP access logs.',
    tier: 'advanced',
    category: 'platform',
  },
  {
    id: 'iga-api',
    label: 'IGA API',
    shortLabel: 'iga-api',
    description: 'PingOne AIC Identity Governance API audit and debug logs.',
    tier: 'advanced',
    category: 'platform',
  },
  {
    id: 'jas',
    label: 'JAS',
    shortLabel: 'jas',
    description: 'Journey Analytics / Autonomous Identity Service (JAS) logs.',
    tier: 'advanced',
    category: 'platform',
  },
  {
    id: 'ws-everything',
    label: 'WS Everything',
    shortLabel: 'ws-everything',
    description: 'Aggregates all Web Services / Workspaces logs.',
    tier: 'advanced',
    category: 'ws',
  },
  {
    id: 'ws-activity',
    label: 'WS Activity',
    shortLabel: 'ws-activity',
    description: 'Web Services activity audit logs.',
    tier: 'advanced',
    category: 'ws',
  },
  {
    id: 'ws-config',
    label: 'WS Config',
    shortLabel: 'ws-config',
    description: 'Web Services configuration change logs.',
    tier: 'advanced',
    category: 'ws',
  },
  {
    id: 'ws-core',
    label: 'WS Core',
    shortLabel: 'ws-core',
    description: 'Web Services core debug and runtime logs.',
    tier: 'advanced',
    category: 'ws',
  },
];

const ALLOWED_SET = new Set<string>(ALLOWED_DEBUG_LOG_SOURCES);

export function isDebugLogSource(value: unknown): value is DebugLogSource {
  return typeof value === 'string' && ALLOWED_SET.has(value);
}

export function isIdmLogSource(source: DebugLogSource): boolean {
  return source.startsWith('idm-');
}

/**
 * Returns `true` for sources outside `am-*` (`idm-*`, `iga-api`, `jas`, `environment-access`,
 * `ws-*`) which commonly append `/0`, `/1` sub-transaction suffixes to `transactionId`.
 */
export function usesSubTransactionPrefix(source: DebugLogSource): boolean {
  return !source.startsWith('am-');
}

export function getLogSourceCategory(source: DebugLogSource): DebugLogSourceCategory {
  if (source.startsWith('am-')) return 'am';
  if (source.startsWith('idm-')) return 'idm';
  if (source.startsWith('ws-')) return 'ws';
  return 'platform';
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
