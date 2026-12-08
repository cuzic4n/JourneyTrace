import crypto from 'node:crypto';
import { drizzle } from 'drizzle-orm/node-postgres';
import * as schema from '@/db/schema';
import type { Database } from '@/db';
import type { TenantScheduleRecord, UserRole } from '@/db/schema';
import type { DebugLogSource } from '@/lib/logs/sources';

export interface StoredUser {
  id: string;
  email: string;
  name: string;
  password_hash: string;
  role: UserRole;
  created_at: Date;
}

export interface StoredSession {
  id: string;
  user_id: string;
  expires_at: Date;
  created_at: Date;
}

export interface StoredTenant {
  id: string;
  name: string;
  fqdn: string;
  realm: string;
  service_account_id: string;
  service_account_jwk_enc: string;
  log_api_key: string;
  log_api_secret_enc: string;
  managed_user_object: string | null;
  username_attribute: string | null;
  email_attribute: string | null;
  is_active: boolean;
  schedule_json: TenantScheduleRecord | null;
  log_sources?: DebugLogSource[] | null;
  created_by: string | null;
  created_at: Date;
  updated_at: Date;
}

export interface StoredJourneyCache {
  id: string;
  tenant_id: string;
  realm: string;
  tree_name: string;
  rev: string;
  tree_json: Record<string, unknown>;
  nodes_json: Record<string, unknown>;
  scripts_json: Record<string, unknown>;
  synced_at: Date;
}

export interface StoredAuditLog {
  id: string;
  actor_user_id: string;
  actor_role: string;
  tenant_id: string | null;
  action: string;
  target_hash: string | null;
  tracking_id: string | null;
  tree_name: string | null;
  created_at: Date;
}

export interface FakeAicState {
  users: StoredUser[];
  sessions: StoredSession[];
  tenants: StoredTenant[];
  journeyCache: StoredJourneyCache[];
  auditLogs: StoredAuditLog[];
  executedQueries: string[];
}

interface QueryObject {
  text: string;
  values?: unknown[];
}

function parseColumnList(segment: string): string[] {
  return segment
    .split(',')
    .map((part) => part.trim())
    .map((part) => {
      const qualifiedMatch = /^"([^"]+)"\."([^"]+)"$/.exec(part);
      if (qualifiedMatch) {
        return `${qualifiedMatch[1]}.${qualifiedMatch[2]}`;
      }
      const simpleMatch = /^"([^"]+)"$/.exec(part);
      if (simpleMatch) {
        return simpleMatch[1];
      }
      return part;
    });
}

function toTimestamp(value: unknown): Date {
  if (value instanceof Date) return value;
  if (typeof value === 'string' || typeof value === 'number') return new Date(value);
  throw new Error(`Invalid timestamp value: ${String(value)}`);
}

function formatCell(value: unknown): unknown {
  if (value instanceof Date) return value.toISOString();
  return value;
}

function parseJsonValue<T>(value: unknown): T {
  if (typeof value === 'string') {
    return JSON.parse(value) as T;
  }
  return value as T;
}

function projectRow(
  cols: string[],
  rowByTable: Record<string, Record<string, unknown>>,
  defaultTable: string,
): unknown[] {
  return cols.map((col) => {
    if (col.includes('.')) {
      const [table, field] = col.split('.');
      return formatCell(rowByTable[table]?.[field] ?? null);
    }
    return formatCell(rowByTable[defaultTable]?.[col] ?? null);
  });
}

function splitTopLevelCommas(input: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let inSingleQuote = false;
  let current = '';
  for (let i = 0; i < input.length; i++) {
    const ch = input[i];
    if (ch === "'" && input[i - 1] !== '\\') {
      inSingleQuote = !inSingleQuote;
    } else if (!inSingleQuote) {
      if (ch === '(') depth++;
      if (ch === ')') depth--;
      if (ch === ',' && depth === 0) {
        parts.push(current.trim());
        current = '';
        continue;
      }
    }
    current += ch;
  }
  if (current.trim()) parts.push(current.trim());
  return parts;
}

function stripOuterParens(expr: string): string {
  let trimmed = expr.trim();
  while (trimmed.startsWith('(') && trimmed.endsWith(')')) {
    let depth = 0;
    let wrapsEntire = true;
    for (let i = 0; i < trimmed.length; i++) {
      if (trimmed[i] === '(') depth++;
      if (trimmed[i] === ')') depth--;
      if (depth === 0 && i < trimmed.length - 1) {
        wrapsEntire = false;
        break;
      }
    }
    if (!wrapsEntire) break;
    trimmed = trimmed.slice(1, -1).trim();
  }
  return trimmed;
}

function evalSimpleAndWhere(
  whereClause: string,
  row: Record<string, unknown>,
  params: unknown[],
): boolean {
  const parts = stripOuterParens(whereClause).split(/\s+and\s+/i);
  return parts.every((part) => {
    const match = /^(?:"[^"]+"\.)?"([^"]+)"\s*=\s*\$(\d+)$/.exec(stripOuterParens(part));
    if (!match) {
      throw new Error(`Unsupported WHERE predicate in fake-aic-db: ${part}`);
    }
    const field = match[1];
    const paramIdx = Number(match[2]) - 1;
    return row[field] === params[paramIdx];
  });
}

/**
 * In-memory fake Postgres pool supporting users, sessions, tenants, journey_cache,
 * and audit_logs for Drizzle tests of AIC journey caching and route handlers.
 */
export function createFakeAicDb(): { db: Database; state: FakeAicState } {
  const state: FakeAicState = {
    users: [],
    sessions: [],
    tenants: [],
    journeyCache: [],
    auditLogs: [],
    executedQueries: [],
  };

  function createClient() {
    let undoStack: Array<() => void> = [];

    const executeQuery = async (
      queryOrText: string | QueryObject,
      inlineParams?: unknown[],
    ): Promise<{ rows: unknown[]; rowCount?: number }> => {
      const text = typeof queryOrText === 'string' ? queryOrText : queryOrText.text;
      const params =
        typeof queryOrText === 'string'
          ? (inlineParams ?? [])
          : (queryOrText.values ?? inlineParams ?? []);

      const normalized = text.trim();
      const lower = normalized.toLowerCase();
      state.executedQueries.push(normalized);

      if (lower === 'begin') {
        undoStack = [];
        return { rows: [] };
      }
      if (lower === 'commit') {
        undoStack = [];
        return { rows: [] };
      }
      if (lower === 'rollback') {
        for (let i = undoStack.length - 1; i >= 0; i--) {
          undoStack[i]();
        }
        undoStack = [];
        return { rows: [] };
      }

      // INSERT INTO "users"
      const insertUsersMatch =
        /^insert into "users"\s*\(([^)]+)\)\s*values\s*\(([^)]+)\)(?:\s*returning\s+(.+))?$/i.exec(
          normalized,
        );
      if (insertUsersMatch) {
        const insertCols = parseColumnList(insertUsersMatch[1]);
        const valueExprs = splitTopLevelCommas(insertUsersMatch[2]);
        const returningCols = insertUsersMatch[3] ? parseColumnList(insertUsersMatch[3]) : [];

        const record: Record<string, unknown> = {
          id: crypto.randomUUID(),
          created_at: new Date(),
        };
        insertCols.forEach((col, idx) => {
          const expr = valueExprs[idx];
          if (expr !== 'default') {
            const paramIdx = Number(expr.slice(1)) - 1;
            record[col] = params[paramIdx];
          }
        });

        const stored = record as unknown as StoredUser;
        state.users.push(stored);
        return {
          rows: returningCols.length ? [projectRow(returningCols, { users: record }, 'users')] : [],
          rowCount: 1,
        };
      }

      // INSERT INTO "sessions"
      const insertSessionsMatch =
        /^insert into "sessions"\s*\(([^)]+)\)\s*values\s*\(([^)]+)\)(?:\s*returning\s+(.+))?$/i.exec(
          normalized,
        );
      if (insertSessionsMatch) {
        const insertCols = parseColumnList(insertSessionsMatch[1]);
        const valueExprs = splitTopLevelCommas(insertSessionsMatch[2]);
        const returningCols = insertSessionsMatch[3]
          ? parseColumnList(insertSessionsMatch[3])
          : [];

        const record: Record<string, unknown> = { created_at: new Date() };
        insertCols.forEach((col, idx) => {
          const expr = valueExprs[idx];
          if (expr !== 'default') {
            const paramIdx = Number(expr.slice(1)) - 1;
            const rawVal = params[paramIdx];
            record[col] = col === 'expires_at' ? toTimestamp(rawVal) : rawVal;
          }
        });

        const stored = record as unknown as StoredSession;
        state.sessions.push(stored);
        return {
          rows: returningCols.length
            ? [projectRow(returningCols, { sessions: record }, 'sessions')]
            : [],
          rowCount: 1,
        };
      }

      // SELECT ... FROM "sessions" INNER JOIN "users"
      const joinSessionMatch =
        /^select\s+(.+?)\s+from\s+"sessions"\s+inner join\s+"users"\s+on\s+"sessions"\."user_id"\s*=\s*"users"\."id"\s+where\s+\("sessions"\."id"\s*=\s*\$1\s+and\s+"sessions"\."expires_at"\s*>\s*(now\(\)|\$2)\)$/i.exec(
          normalized,
        );
      if (joinSessionMatch) {
        const cols = parseColumnList(joinSessionMatch[1]);
        const sessionId = String(params[0]);
        const cutoff =
          joinSessionMatch[2].toLowerCase() === 'now()'
            ? Date.now()
            : toTimestamp(params[1]).getTime();

        const session = state.sessions.find(
          (s) => s.id === sessionId && s.expires_at.getTime() > cutoff,
        );
        if (!session) return { rows: [], rowCount: 0 };
        const user = state.users.find((u) => u.id === session.user_id);
        if (!user) return { rows: [], rowCount: 0 };

        return {
          rows: [
            projectRow(
              cols,
              {
                sessions: session as unknown as Record<string, unknown>,
                users: user as unknown as Record<string, unknown>,
              },
              'sessions',
            ),
          ],
          rowCount: 1,
        };
      }

      // INSERT INTO "tenants"
      const insertTenantsMatch =
        /^insert into "tenants"\s*\(([^)]+)\)\s*values\s*\(([^)]+)\)(?:\s*returning\s+(.+))?$/i.exec(
          normalized,
        );
      if (insertTenantsMatch) {
        const insertCols = parseColumnList(insertTenantsMatch[1]);
        const valueExprs = splitTopLevelCommas(insertTenantsMatch[2]);
        const returningCols = insertTenantsMatch[3]
          ? parseColumnList(insertTenantsMatch[3])
          : [];

        const now = new Date();
        const record: Record<string, unknown> = {
          id: crypto.randomUUID(),
          realm: 'alpha',
          managed_user_object: null,
          username_attribute: null,
          email_attribute: null,
          is_active: true,
          schedule_json: null,
          log_sources: null,
          created_by: null,
          created_at: now,
          updated_at: now,
        };

        insertCols.forEach((col, idx) => {
          const expr = valueExprs[idx];
          if (expr !== 'default') {
            const paramMatch = /^\$(\d+)/.exec(expr);
            if (!paramMatch) {
              throw new Error(`Unsupported insert expression for ${col}: ${expr}`);
            }
            const val = params[Number(paramMatch[1]) - 1];
            if (col === 'schedule_json') {
              record[col] = val == null ? null : parseJsonValue<TenantScheduleRecord>(val);
            } else if (col === 'log_sources') {
              record[col] = val == null ? null : parseJsonValue<DebugLogSource[]>(val);
            } else if (col === 'created_at' || col === 'updated_at') {
              record[col] = toTimestamp(val);
            } else {
              record[col] = val ?? null;
            }
          }
        });

        const stored = record as unknown as StoredTenant;
        state.tenants.push(stored);
        return {
          rows: returningCols.length
            ? [projectRow(returningCols, { tenants: record }, 'tenants')]
            : [],
          rowCount: 1,
        };
      }

      // SELECT ... FROM "tenants"
      const selectTenantsMatch =
        /^select\s+(.+?)\s+from\s+"tenants"(?:\s+where\s+(.+?))?(?:\s+limit\s+\$?\d+)?$/i.exec(
          normalized,
        );
      if (selectTenantsMatch) {
        const cols = parseColumnList(selectTenantsMatch[1]);
        const whereClause = selectTenantsMatch[2];
        let matched = [...state.tenants];
        if (whereClause) {
          matched = matched.filter((t) =>
            evalSimpleAndWhere(whereClause, t as unknown as Record<string, unknown>, params),
          );
        }
        return {
          rows: matched.map((t) =>
            projectRow(cols, { tenants: t as unknown as Record<string, unknown> }, 'tenants'),
          ),
          rowCount: matched.length,
        };
      }

      // SELECT ... FROM "journey_cache"
      const selectJourneyMatch =
        /^select\s+(.+?)\s+from\s+"journey_cache"(?:\s+where\s+(.+?))?(?:\s+limit\s+(?:\$\d+|\d+))?$/i.exec(
          normalized,
        );
      if (selectJourneyMatch) {
        const cols = parseColumnList(selectJourneyMatch[1]);
        const whereClause = selectJourneyMatch[2];
        let matched = [...state.journeyCache];
        if (whereClause) {
          matched = matched.filter((j) =>
            evalSimpleAndWhere(whereClause, j as unknown as Record<string, unknown>, params),
          );
        }
        if (/limit\s+/i.test(normalized)) {
          const limitParamMatch = /limit\s+\$(\d+)/i.exec(normalized);
          const limitNumMatch = /limit\s+(\d+)/i.exec(normalized);
          const limitNum = limitParamMatch
            ? Number(params[Number(limitParamMatch[1]) - 1])
            : Number(limitNumMatch![1]);
          matched = matched.slice(0, limitNum);
        }
        return {
          rows: matched.map((j) =>
            projectRow(cols, { journey_cache: j as unknown as Record<string, unknown> }, 'journey_cache'),
          ),
          rowCount: matched.length,
        };
      }

      // INSERT INTO "journey_cache" ... [ON CONFLICT (...) DO UPDATE SET ...] [RETURNING ...]
      const insertJourneyMatch =
        /^insert into "journey_cache"\s*\(([^)]+)\)\s*values\s*\(([^)]+)\)(?:\s+on conflict\s*\(([^)]+)\)\s*do update set\s+(.+?))?(?:\s+returning\s+(.+))?$/i.exec(
          normalized,
        );
      if (insertJourneyMatch) {
        const insertCols = parseColumnList(insertJourneyMatch[1]);
        const valueExprs = splitTopLevelCommas(insertJourneyMatch[2]);
        const conflictCols = insertJourneyMatch[3] ? parseColumnList(insertJourneyMatch[3]) : [];
        const updateSetExprs = insertJourneyMatch[4]
          ? splitTopLevelCommas(insertJourneyMatch[4])
          : [];
        const returningCols = insertJourneyMatch[5]
          ? parseColumnList(insertJourneyMatch[5])
          : [];

        const record: Record<string, unknown> = {
          id: crypto.randomUUID(),
          synced_at: new Date(),
        };

        insertCols.forEach((col, idx) => {
          const expr = valueExprs[idx];
          if (expr !== 'default') {
            const paramMatch = /^\$(\d+)/.exec(expr);
            if (!paramMatch) {
              throw new Error(`Unsupported journey_cache insert expr for ${col}: ${expr}`);
            }
            const val = params[Number(paramMatch[1]) - 1];
            if (col === 'tree_json' || col === 'nodes_json' || col === 'scripts_json') {
              record[col] = parseJsonValue<Record<string, unknown>>(val);
            } else if (col === 'synced_at') {
              record[col] = toTimestamp(val);
            } else {
              record[col] = val;
            }
          }
        });

        let targetRecord = record;
        const existing =
          conflictCols.length > 0
            ? state.journeyCache.find((row) =>
                conflictCols.every(
                  (col) => (row as unknown as Record<string, unknown>)[col] === record[col],
                ),
              )
            : undefined;

        if (existing) {
          for (const assignment of updateSetExprs) {
            const eqMatch = /^"([^"]+)"\s*=\s*(.+)$/.exec(assignment);
            if (!eqMatch) {
              throw new Error(`Unsupported conflict update assignment: ${assignment}`);
            }
            const col = eqMatch[1];
            const expr = eqMatch[2].trim();
            const paramMatch = /^\$(\d+)/.exec(expr);
            if (paramMatch) {
              const val = params[Number(paramMatch[1]) - 1];
              if (col === 'tree_json' || col === 'nodes_json' || col === 'scripts_json') {
                (existing as unknown as Record<string, unknown>)[col] =
                  parseJsonValue<Record<string, unknown>>(val);
              } else if (col === 'synced_at') {
                (existing as unknown as Record<string, unknown>)[col] = toTimestamp(val);
              } else {
                (existing as unknown as Record<string, unknown>)[col] = val;
              }
            } else if (/^"excluded"\."([^"]+)"$/i.test(expr)) {
              const exCol = /^"excluded"\."([^"]+)"$/i.exec(expr)![1];
              (existing as unknown as Record<string, unknown>)[col] = record[exCol];
            } else if (expr.toLowerCase() === 'now()') {
              (existing as unknown as Record<string, unknown>)[col] = new Date();
            } else {
              throw new Error(`Unsupported conflict update expr: ${expr}`);
            }
          }
          targetRecord = existing as unknown as Record<string, unknown>;
        } else {
          state.journeyCache.push(record as unknown as StoredJourneyCache);
        }

        return {
          rows: returningCols.length
            ? [projectRow(returningCols, { journey_cache: targetRecord }, 'journey_cache')]
            : [],
          rowCount: 1,
        };
      }

      // INSERT INTO "audit_logs"
      const insertAuditMatch =
        /^insert into "audit_logs"\s*\(([^)]+)\)\s*values\s*\(([^)]+)\)(?:\s*returning\s+(.+))?$/i.exec(
          normalized,
        );
      if (insertAuditMatch) {
        const insertCols = parseColumnList(insertAuditMatch[1]);
        const valueExprs = splitTopLevelCommas(insertAuditMatch[2]);
        const returningCols = insertAuditMatch[3] ? parseColumnList(insertAuditMatch[3]) : [];

        const record: Record<string, unknown> = {
          id: crypto.randomUUID(),
          tenant_id: null,
          target_hash: null,
          tracking_id: null,
          tree_name: null,
          created_at: new Date(),
        };
        insertCols.forEach((col, idx) => {
          const expr = valueExprs[idx];
          if (expr !== 'default') {
            const paramIdx = Number(expr.slice(1)) - 1;
            record[col] = params[paramIdx] ?? null;
          }
        });

        state.auditLogs.push(record as unknown as StoredAuditLog);
        return {
          rows: returningCols.length
            ? [projectRow(returningCols, { audit_logs: record }, 'audit_logs')]
            : [],
          rowCount: 1,
        };
      }

      throw new Error(`Unsupported query in fake-aic-db: ${normalized}`);
    };

    return {
      query: executeQuery,
      release: () => {},
    };
  }

  const fakePool = {
    connect: async () => createClient(),
    query: async (q: string | QueryObject, params?: unknown[]) => {
      const client = createClient();
      try {
        return await client.query(q, params);
      } finally {
        client.release();
      }
    },
  };

  const db = drizzle(fakePool as unknown as import('pg').Pool, { schema });
  return { db, state };
}
