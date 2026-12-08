import crypto from 'node:crypto';
import { drizzle } from 'drizzle-orm/node-postgres';
import * as schema from '@/db/schema';
import type { Database } from '@/db';
import type { UserRole } from '@/db/schema';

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

export interface StoredInvite {
  id: string;
  token_hash: string;
  email: string;
  role: UserRole;
  invited_by: string;
  expires_at: Date;
  used_at: Date | null;
  created_at: Date;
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

export interface FakeAuthState {
  users: StoredUser[];
  sessions: StoredSession[];
  invites: StoredInvite[];
  auditLogs: StoredAuditLog[];
  executedQueries: string[];
}

interface QueryObject {
  text: string;
  values?: unknown[];
  rowMode?: 'array';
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
  if (value instanceof Date) {
    return value;
  }
  if (typeof value === 'string' || typeof value === 'number') {
    return new Date(value);
  }
  throw new Error(`Invalid timestamp value: ${String(value)}`);
}

function formatCell(value: unknown): unknown {
  if (value instanceof Date) {
    return value.toISOString();
  }
  return value;
}

function projectRow(
  cols: string[],
  rowByTable: Record<string, Record<string, unknown>>,
  defaultTable: string,
): unknown[] {
  return cols.map((col) => {
    if (col === 'count(*)') {
      return String(rowByTable[defaultTable]?.__count ?? 0);
    }
    if (col.includes('.')) {
      const [table, field] = col.split('.');
      return formatCell(rowByTable[table]?.[field] ?? null);
    }
    return formatCell(rowByTable[defaultTable]?.[col] ?? null);
  });
}

/**
 * Creates a transactional in-memory Drizzle database backed by a fake pg.Pool
 * supporting BEGIN/COMMIT/ROLLBACK, pg_advisory_xact_lock serialization,
 * unique constraints, and the auth/audit tables.
 */
export function createFakeAuthDb(): { db: Database; state: FakeAuthState } {
  const state: FakeAuthState = {
    users: [],
    sessions: [],
    invites: [],
    auditLogs: [],
    executedQueries: [],
  };

  const advisoryLocks = new Map<string, Promise<void>>();

  async function acquireAdvisoryLock(lockKey: string, heldLocks: Map<string, () => void>) {
    if (heldLocks.has(lockKey)) {
      return;
    }
    while (advisoryLocks.has(lockKey)) {
      await advisoryLocks.get(lockKey);
    }
    let releaseFn!: () => void;
    const promise = new Promise<void>((resolve) => {
      releaseFn = () => {
        advisoryLocks.delete(lockKey);
        resolve();
      };
    });
    advisoryLocks.set(lockKey, promise);
    heldLocks.set(lockKey, releaseFn);
  }

  function releaseClientLocks(heldLocks: Map<string, () => void>) {
    for (const release of heldLocks.values()) {
      release();
    }
    heldLocks.clear();
  }

  function createClient() {
    let undoStack: Array<() => void> = [];
    const heldLocks = new Map<string, () => void>();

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
        releaseClientLocks(heldLocks);
        return { rows: [] };
      }
      if (lower === 'rollback') {
        for (let i = undoStack.length - 1; i >= 0; i--) {
          undoStack[i]();
        }
        undoStack = [];
        releaseClientLocks(heldLocks);
        return { rows: [] };
      }

      const lockMatch = /^select\s+pg_advisory_xact_lock\(([^)]+)\)$/i.exec(normalized);
      if (lockMatch) {
        await acquireAdvisoryLock(lockMatch[1].trim(), heldLocks);
        return { rows: [[true]] };
      }

      // SELECT count(*) FROM "users"
      if (/^select\s+count\(\*\)\s+from\s+"users"$/i.test(normalized)) {
        return { rows: [[String(state.users.length)]], rowCount: 1 };
      }

      // SELECT ... FROM "users" ...
      const selectUsersMatch =
        /^select\s+(.+?)\s+from\s+"users"(?:\s+where\s+"users"\."([^"]+)"\s*=\s*\$1)?(?:\s+limit\s+\$?\d+)?$/i.exec(
          normalized,
        );
      if (selectUsersMatch) {
        const cols = parseColumnList(selectUsersMatch[1]);
        const filterField = selectUsersMatch[2];
        let matched = state.users;
        if (filterField) {
          matched = matched.filter((u) => u[filterField as keyof StoredUser] === params[0]);
        }
        if (/limit\s+/i.test(normalized)) {
          const limitNum = Number(
            normalized.match(/limit\s+\$(\d+)/i)
              ? params[Number(normalized.match(/limit\s+\$(\d+)/i)![1]) - 1]
              : normalized.match(/limit\s+(\d+)/i)![1],
          );
          matched = matched.slice(0, limitNum);
        }
        return {
          rows: matched.map((u) =>
            projectRow(cols, { users: u as unknown as Record<string, unknown> }, 'users'),
          ),
          rowCount: matched.length,
        };
      }

      // INSERT INTO "users" (...) VALUES (...) [RETURNING ...]
      const insertUsersMatch =
        /^insert into "users"\s*\(([^)]+)\)\s*values\s*\(([^)]+)\)(?:\s*returning\s+(.+))?$/i.exec(
          normalized,
        );
      if (insertUsersMatch) {
        const insertCols = parseColumnList(insertUsersMatch[1]);
        const valueExprs = insertUsersMatch[2].split(',').map((s) => s.trim());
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

        const email = String(record.email);
        if (state.users.some((u) => u.email === email)) {
          const err = new Error('duplicate key value violates unique constraint "users_email_unique"') as Error & {
            code: string;
          };
          err.code = '23505';
          throw err;
        }

        const stored = record as unknown as StoredUser;
        state.users.push(stored);
        undoStack.push(() => {
          const idx = state.users.indexOf(stored);
          if (idx >= 0) state.users.splice(idx, 1);
        });

        return {
          rows: returningCols.length
            ? [projectRow(returningCols, { users: record }, 'users')]
            : [],
          rowCount: 1,
        };
      }

      // INSERT INTO "sessions" (...) VALUES (...) [RETURNING ...]
      const insertSessionsMatch =
        /^insert into "sessions"\s*\(([^)]+)\)\s*values\s*\(([^)]+)\)(?:\s*returning\s+(.+))?$/i.exec(
          normalized,
        );
      if (insertSessionsMatch) {
        const insertCols = parseColumnList(insertSessionsMatch[1]);
        const valueExprs = insertSessionsMatch[2].split(',').map((s) => s.trim());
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
        undoStack.push(() => {
          const idx = state.sessions.indexOf(stored);
          if (idx >= 0) state.sessions.splice(idx, 1);
        });

        return {
          rows: returningCols.length
            ? [projectRow(returningCols, { sessions: record }, 'sessions')]
            : [],
          rowCount: 1,
        };
      }

      // SELECT ... FROM "sessions" INNER JOIN "users" ...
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
        if (!session) {
          return { rows: [], rowCount: 0 };
        }
        const user = state.users.find((u) => u.id === session.user_id);
        if (!user) {
          return { rows: [], rowCount: 0 };
        }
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

      // DELETE FROM "sessions" WHERE "sessions"."id" = $1
      if (/^delete\s+from\s+"sessions"\s+where\s+"sessions"\."id"\s*=\s*\$1$/i.test(normalized)) {
        const sessionId = String(params[0]);
        const before = state.sessions.length;
        state.sessions = state.sessions.filter((s) => s.id !== sessionId);
        return { rows: [], rowCount: before - state.sessions.length };
      }

      // INSERT INTO "invites" (...) VALUES (...) [RETURNING ...]
      const insertInvitesMatch =
        /^insert into "invites"\s*\(([^)]+)\)\s*values\s*\(([^)]+)\)(?:\s*returning\s+(.+))?$/i.exec(
          normalized,
        );
      if (insertInvitesMatch) {
        const insertCols = parseColumnList(insertInvitesMatch[1]);
        const valueExprs = insertInvitesMatch[2].split(',').map((s) => s.trim());
        const returningCols = insertInvitesMatch[3]
          ? parseColumnList(insertInvitesMatch[3])
          : [];

        const record: Record<string, unknown> = {
          id: crypto.randomUUID(),
          used_at: null,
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

        const stored = record as unknown as StoredInvite;
        state.invites.push(stored);
        undoStack.push(() => {
          const idx = state.invites.indexOf(stored);
          if (idx >= 0) state.invites.splice(idx, 1);
        });

        return {
          rows: returningCols.length
            ? [projectRow(returningCols, { invites: record }, 'invites')]
            : [],
          rowCount: 1,
        };
      }

      // SELECT ... FROM "invites" ...
      const selectInvitesMatch =
        /^select\s+(.+?)\s+from\s+"invites"(?:\s+where\s+"invites"\."([^"]+)"\s*=\s*\$1)?(?:\s+order by\s+"invites"\."created_at"\s+desc)?$/i.exec(
          normalized,
        );
      if (selectInvitesMatch) {
        const cols = parseColumnList(selectInvitesMatch[1]);
        const filterField = selectInvitesMatch[2];
        let matched = [...state.invites];
        if (filterField) {
          matched = matched.filter((inv) => inv[filterField as keyof StoredInvite] === params[0]);
        }
        if (/order by/i.test(normalized)) {
          matched.sort((a, b) => b.created_at.getTime() - a.created_at.getTime());
        }
        return {
          rows: matched.map((inv) =>
            projectRow(cols, { invites: inv as unknown as Record<string, unknown> }, 'invites'),
          ),
          rowCount: matched.length,
        };
      }

      // UPDATE "invites" SET "used_at" = $1 WHERE ("invites"."token_hash" = $2 and "invites"."used_at" is null and "invites"."expires_at" > NOW()) RETURNING ...
      const updateInviteMatch =
        /^update\s+"invites"\s+set\s+"used_at"\s*=\s*\$1\s+where\s+\("invites"\."token_hash"\s*=\s*\$2\s+and\s+"invites"\."used_at"\s+is\s+null\s+and\s+"invites"\."expires_at"\s*>\s*(now\(\)|\$3)\)(?:\s+returning\s+(.+))?$/i.exec(
          normalized,
        );
      if (updateInviteMatch) {
        const usedAt = toTimestamp(params[0]);
        const tokenHash = String(params[1]);
        const cutoff =
          updateInviteMatch[1].toLowerCase() === 'now()'
            ? Date.now()
            : toTimestamp(params[2]).getTime();
        const returningCols = updateInviteMatch[2]
          ? parseColumnList(updateInviteMatch[2])
          : [];

        const match = state.invites.find(
          (inv) =>
            inv.token_hash === tokenHash &&
            inv.used_at === null &&
            inv.expires_at.getTime() > cutoff,
        );
        if (!match) {
          return { rows: [], rowCount: 0 };
        }
        const prevUsedAt = match.used_at;
        match.used_at = usedAt;
        undoStack.push(() => {
          match.used_at = prevUsedAt;
        });

        return {
          rows: returningCols.length
            ? [
                projectRow(
                  returningCols,
                  { invites: match as unknown as Record<string, unknown> },
                  'invites',
                ),
              ]
            : [],
          rowCount: 1,
        };
      }

      // INSERT INTO "audit_logs" (...) VALUES (...) [RETURNING ...]
      const insertAuditMatch =
        /^insert into "audit_logs"\s*\(([^)]+)\)\s*values\s*\(([^)]+)\)(?:\s*returning\s+(.+))?$/i.exec(
          normalized,
        );
      if (insertAuditMatch) {
        const insertCols = parseColumnList(insertAuditMatch[1]);
        const valueExprs = insertAuditMatch[2].split(',').map((s) => s.trim());
        const returningCols = insertAuditMatch[3]
          ? parseColumnList(insertAuditMatch[3])
          : [];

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
        undoStack.push(() => {
          const idx = state.auditLogs.indexOf(stored);
          if (idx >= 0) state.auditLogs.splice(idx, 1);
        });

        return {
          rows: returningCols.length
            ? [projectRow(returningCols, { audit_logs: record }, 'audit_logs')]
            : [],
          rowCount: 1,
        };
      }

      throw new Error(`Unsupported query in fake-auth-db: ${normalized}`);
    };

    return {
      query: executeQuery,
      release: () => {
        releaseClientLocks(heldLocks);
      },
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
