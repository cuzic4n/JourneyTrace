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

export interface FakeTenantsState {
  users: StoredUser[];
  sessions: StoredSession[];
  tenants: StoredTenant[];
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

function parseJsonColumn<T = TenantScheduleRecord>(value: unknown): T | null {
  if (value === null || value === undefined) return null;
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

/**
 * In-memory fake Postgres pool supporting users, sessions, tenants, and audit_logs
 * for testing real Drizzle queries in tenant route and repository tests.
 */
export function createFakeTenantsDb(): { db: Database; state: FakeTenantsState } {
  const state: FakeTenantsState = {
    users: [],
    sessions: [],
    tenants: [],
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

      // SELECT ... FROM "users"
      const selectUsersMatch =
        /^select\s+(.+?)\s+from\s+"users"(?:\s+where\s+"users"\."([^"]+)"\s*=\s*\$1)?(?:\s+order by\s+"users"\."([^"]+)"\s+(asc|desc))?(?:\s+limit\s+\$?\d+)?$/i.exec(
          normalized,
        );
      if (selectUsersMatch) {
        const cols = parseColumnList(selectUsersMatch[1]);
        const filterField = selectUsersMatch[2];
        const orderField = selectUsersMatch[3];
        const orderDir = selectUsersMatch[4]?.toLowerCase();

        let matched = [...state.users];
        if (filterField) {
          matched = matched.filter((u) => u[filterField as keyof StoredUser] === params[0]);
        }
        if (orderField) {
          matched.sort((a, b) => {
            const av = a[orderField as keyof StoredUser];
            const bv = b[orderField as keyof StoredUser];
            const cmp =
              av instanceof Date && bv instanceof Date
                ? av.getTime() - bv.getTime()
                : String(av ?? '').localeCompare(String(bv ?? ''));
            return orderDir === 'desc' ? -cmp : cmp;
          });
        }
        return {
          rows: matched.map((u) =>
            projectRow(cols, { users: u as unknown as Record<string, unknown> }, 'users'),
          ),
          rowCount: matched.length,
        };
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
        undoStack.push(() => {
          const idx = state.users.indexOf(stored);
          if (idx >= 0) state.users.splice(idx, 1);
        });

        return {
          rows: returningCols.length ? [projectRow(returningCols, { users: record }, 'users')] : [],
          rowCount: 1,
        };
      }

      // UPDATE "users" SET ... WHERE "users"."id" = $N [RETURNING ...]
      const updateUsersMatch =
        /^update\s+"users"\s+set\s+(.+?)\s+where\s+"users"\."id"\s*=\s*\$(\d+)(?:\s+returning\s+(.+))?$/i.exec(
          normalized,
        );
      if (updateUsersMatch) {
        const setAssignments = splitTopLevelCommas(updateUsersMatch[1]);
        const whereParamIdx = Number(updateUsersMatch[2]) - 1;
        const targetId = String(params[whereParamIdx]);
        const returningCols = updateUsersMatch[3]
          ? parseColumnList(updateUsersMatch[3])
          : [];

        const existing = state.users.find((u) => u.id === targetId);
        if (!existing) {
          return { rows: [], rowCount: 0 };
        }

        const snapshot = { ...existing };
        for (const assignment of setAssignments) {
          const eqMatch = /^"([^"]+)"\s*=\s*(.+)$/.exec(assignment);
          if (!eqMatch) {
            throw new Error(`Unsupported update assignment: ${assignment}`);
          }
          const col = eqMatch[1];
          const expr = eqMatch[2].trim();
          const paramMatch = /^\$(\d+)/.exec(expr);
          let newVal: unknown;
          if (paramMatch) {
            newVal = params[Number(paramMatch[1]) - 1];
          } else if (expr.toLowerCase() === 'null') {
            newVal = null;
          } else if (expr.toLowerCase() === 'now()') {
            newVal = new Date();
          } else {
            throw new Error(`Unsupported update value expr: ${expr}`);
          }
          (existing as unknown as Record<string, unknown>)[col] =
            col === 'created_at' ? toTimestamp(newVal) : (newVal ?? null);
        }

        undoStack.push(() => {
          Object.assign(existing, snapshot);
        });

        return {
          rows: returningCols.length
            ? [projectRow(returningCols, { users: existing as unknown as Record<string, unknown> }, 'users')]
            : [],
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

        const record: Record<string, unknown> = {
          created_at: new Date(),
        };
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
            const paramIdx = Number(paramMatch[1]) - 1;
            const val = params[paramIdx];
            if (col === 'schedule_json') {
              record[col] = parseJsonColumn(val);
            } else if (col === 'log_sources') {
              record[col] = parseJsonColumn<DebugLogSource[]>(val);
            } else if (col === 'created_at' || col === 'updated_at') {
              record[col] = toTimestamp(val);
            } else {
              record[col] = val ?? null;
            }
          }
        });

        const stored = record as unknown as StoredTenant;
        state.tenants.push(stored);
        undoStack.push(() => {
          const idx = state.tenants.indexOf(stored);
          if (idx >= 0) state.tenants.splice(idx, 1);
        });

        return {
          rows: returningCols.length
            ? [projectRow(returningCols, { tenants: record }, 'tenants')]
            : [],
          rowCount: 1,
        };
      }

      // SELECT ... FROM "tenants" ...
      const selectTenantsMatch =
        /^select\s+(.+?)\s+from\s+"tenants"(?:\s+where\s+"tenants"\."([^"]+)"\s*=\s*\$1)?(?:\s+order by\s+"tenants"\."([^"]+)"\s+(asc|desc))?(?:\s+limit\s+\$?\d+)?$/i.exec(
          normalized,
        );
      if (selectTenantsMatch) {
        const cols = parseColumnList(selectTenantsMatch[1]);
        const filterField = selectTenantsMatch[2];
        const orderField = selectTenantsMatch[3];
        const orderDir = selectTenantsMatch[4]?.toLowerCase();

        let matched = [...state.tenants];
        if (filterField) {
          matched = matched.filter((t) => t[filterField as keyof StoredTenant] === params[0]);
        }
        if (orderField) {
          matched.sort((a, b) => {
            const av = a[orderField as keyof StoredTenant];
            const bv = b[orderField as keyof StoredTenant];
            const cmp =
              av instanceof Date && bv instanceof Date
                ? av.getTime() - bv.getTime()
                : String(av ?? '').localeCompare(String(bv ?? ''));
            return orderDir === 'desc' ? -cmp : cmp;
          });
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
          rows: matched.map((t) =>
            projectRow(cols, { tenants: t as unknown as Record<string, unknown> }, 'tenants'),
          ),
          rowCount: matched.length,
        };
      }

      // UPDATE "tenants" SET ... WHERE "tenants"."id" = $N [RETURNING ...]
      const updateTenantsMatch =
        /^update\s+"tenants"\s+set\s+(.+?)\s+where\s+"tenants"\."id"\s*=\s*\$(\d+)(?:\s+returning\s+(.+))?$/i.exec(
          normalized,
        );
      if (updateTenantsMatch) {
        const setAssignments = splitTopLevelCommas(updateTenantsMatch[1]);
        const whereParamIdx = Number(updateTenantsMatch[2]) - 1;
        const targetId = String(params[whereParamIdx]);
        const returningCols = updateTenantsMatch[3]
          ? parseColumnList(updateTenantsMatch[3])
          : [];

        const existing = state.tenants.find((t) => t.id === targetId);
        if (!existing) {
          return { rows: [], rowCount: 0 };
        }

        const snapshot = { ...existing };
        for (const assignment of setAssignments) {
          const eqMatch = /^"([^"]+)"\s*=\s*(.+)$/.exec(assignment);
          if (!eqMatch) {
            throw new Error(`Unsupported update assignment: ${assignment}`);
          }
          const col = eqMatch[1];
          const expr = eqMatch[2].trim();
          const paramMatch = /^\$(\d+)/.exec(expr);
          let newVal: unknown;
          if (paramMatch) {
            newVal = params[Number(paramMatch[1]) - 1];
          } else if (expr.toLowerCase() === 'null') {
            newVal = null;
          } else if (expr.toLowerCase() === 'now()') {
            newVal = new Date();
          } else {
            throw new Error(`Unsupported update value expr: ${expr}`);
          }

          if (col === 'schedule_json') {
            (existing as unknown as Record<string, unknown>)[col] = parseJsonColumn(newVal);
          } else if (col === 'log_sources') {
            (existing as unknown as Record<string, unknown>)[col] = parseJsonColumn<DebugLogSource[]>(newVal);
          } else if (col === 'updated_at' || col === 'created_at') {
            (existing as unknown as Record<string, unknown>)[col] = toTimestamp(newVal);
          } else {
            (existing as unknown as Record<string, unknown>)[col] = newVal ?? null;
          }
        }

        undoStack.push(() => {
          Object.assign(existing, snapshot);
        });

        return {
          rows: returningCols.length
            ? [projectRow(returningCols, { tenants: existing as unknown as Record<string, unknown> }, 'tenants')]
            : [],
          rowCount: 1,
        };
      }

      // DELETE FROM "tenants" WHERE "tenants"."id" = $1 [RETURNING ...]
      const deleteTenantsMatch =
        /^delete\s+from\s+"tenants"\s+where\s+"tenants"\."id"\s*=\s*\$1(?:\s+returning\s+(.+))?$/i.exec(
          normalized,
        );
      if (deleteTenantsMatch) {
        const targetId = String(params[0]);
        const returningCols = deleteTenantsMatch[1]
          ? parseColumnList(deleteTenantsMatch[1])
          : [];
        const idx = state.tenants.findIndex((t) => t.id === targetId);
        if (idx < 0) {
          return { rows: [], rowCount: 0 };
        }
        const [removed] = state.tenants.splice(idx, 1);
        undoStack.push(() => {
          state.tenants.splice(idx, 0, removed);
        });

        return {
          rows: returningCols.length
            ? [projectRow(returningCols, { tenants: removed as unknown as Record<string, unknown> }, 'tenants')]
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

        const stored = record as unknown as StoredAuditLog;
        state.auditLogs.push(stored);
        return {
          rows: returningCols.length
            ? [projectRow(returningCols, { audit_logs: record }, 'audit_logs')]
            : [],
          rowCount: 1,
        };
      }

      throw new Error(`Unsupported query in fake-tenants-db: ${normalized}`);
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
