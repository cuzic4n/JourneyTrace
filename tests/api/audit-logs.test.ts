import crypto from 'node:crypto';
import { drizzle } from 'drizzle-orm/node-postgres';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as schema from '@/db/schema';
import type { Database } from '@/db';
import type { UserRole } from '@/db/schema';
import { SESSION_COOKIE_NAME, createSession } from '@/lib/auth/session';
import { hashTarget } from '@/lib/crypto/secrets';

interface StoredUser {
  id: string;
  email: string;
  name: string;
  password_hash: string;
  role: UserRole;
  created_at: Date;
}

interface StoredSession {
  id: string;
  user_id: string;
  expires_at: Date;
  created_at: Date;
}

interface StoredTenant {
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
  schedule_json: unknown;
  created_by: string | null;
  created_at: Date;
  updated_at: Date;
}

interface StoredAuditLog {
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

function parseCols(segment: string): string[] {
  return segment
    .split(',')
    .map((p) => p.trim())
    .map((p) => {
      const qualified = /^"([^"]+)"\."([^"]+)"$/.exec(p);
      if (qualified) return `${qualified[1]}.${qualified[2]}`;
      const simple = /^"([^"]+)"$/.exec(p);
      if (simple) return simple[1];
      return p;
    });
}

function splitTopLevelCommas(input: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let inQuote = false;
  let cur = '';
  for (let i = 0; i < input.length; i++) {
    const ch = input[i];
    if (ch === "'" && input[i - 1] !== '\\') {
      inQuote = !inQuote;
    } else if (!inQuote) {
      if (ch === '(') depth++;
      if (ch === ')') depth--;
      if (ch === ',' && depth === 0) {
        parts.push(cur.trim());
        cur = '';
        continue;
      }
    }
    cur += ch;
  }
  if (cur.trim()) parts.push(cur.trim());
  return parts;
}

function formatCell(value: unknown): unknown {
  return value instanceof Date ? value.toISOString() : value;
}

function projectRow(
  cols: string[],
  rowByTable: Record<string, Record<string, unknown> | undefined>,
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

function createFakeAuditDb(): {
  db: Database;
  state: {
    users: StoredUser[];
    sessions: StoredSession[];
    tenants: StoredTenant[];
    auditLogs: StoredAuditLog[];
  };
} {
  const state = {
    users: [] as StoredUser[],
    sessions: [] as StoredSession[],
    tenants: [] as StoredTenant[],
    auditLogs: [] as StoredAuditLog[],
  };

  const executeQuery = async (
    queryOrText: string | { text: string; values?: unknown[] },
    inlineParams?: unknown[],
  ): Promise<{ rows: unknown[]; rowCount?: number }> => {
    const text = (typeof queryOrText === 'string' ? queryOrText : queryOrText.text).trim();
    const params =
      typeof queryOrText === 'string'
        ? (inlineParams ?? [])
        : (queryOrText.values ?? inlineParams ?? []);

    // INSERT INTO "users"
    const insertUsers =
      /^insert into "users"\s*\(([^)]+)\)\s*values\s*\(([^)]+)\)(?:\s*returning\s+(.+))?$/i.exec(
        text,
      );
    if (insertUsers) {
      const cols = parseCols(insertUsers[1]);
      const exprs = splitTopLevelCommas(insertUsers[2]);
      const retCols = insertUsers[3] ? parseCols(insertUsers[3]) : [];
      const record: Record<string, unknown> = {
        id: crypto.randomUUID(),
        created_at: new Date(),
      };
      cols.forEach((col, i) => {
        if (exprs[i] !== 'default') {
          record[col] = params[Number(exprs[i].slice(1)) - 1];
        }
      });
      state.users.push(record as unknown as StoredUser);
      return {
        rows: retCols.length ? [projectRow(retCols, { users: record }, 'users')] : [],
        rowCount: 1,
      };
    }

    // INSERT INTO "sessions"
    const insertSessions =
      /^insert into "sessions"\s*\(([^)]+)\)\s*values\s*\(([^)]+)\)(?:\s*returning\s+(.+))?$/i.exec(
        text,
      );
    if (insertSessions) {
      const cols = parseCols(insertSessions[1]);
      const exprs = splitTopLevelCommas(insertSessions[2]);
      const record: Record<string, unknown> = { created_at: new Date() };
      cols.forEach((col, i) => {
        if (exprs[i] !== 'default') {
          const val = params[Number(exprs[i].slice(1)) - 1];
          record[col] = col === 'expires_at' ? new Date(val as string | number | Date) : val;
        }
      });
      state.sessions.push(record as unknown as StoredSession);
      return { rows: [], rowCount: 1 };
    }

    // SELECT ... FROM "sessions" INNER JOIN "users"
    const joinSession =
      /^select\s+(.+?)\s+from\s+"sessions"\s+inner join\s+"users"\s+on\s+"sessions"\."user_id"\s*=\s*"users"\."id"\s+where\s+\("sessions"\."id"\s*=\s*\$1\s+and\s+"sessions"\."expires_at"\s*>\s*(now\(\)|\$2)\)$/i.exec(
        text,
      );
    if (joinSession) {
      const cols = parseCols(joinSession[1]);
      const sessionId = String(params[0]);
      const session = state.sessions.find(
        (s) => s.id === sessionId && s.expires_at.getTime() > Date.now(),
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
    const insertTenants =
      /^insert into "tenants"\s*\(([^)]+)\)\s*values\s*\(([^)]+)\)(?:\s*returning\s+(.+))?$/i.exec(
        text,
      );
    if (insertTenants) {
      const cols = parseCols(insertTenants[1]);
      const exprs = splitTopLevelCommas(insertTenants[2]);
      const retCols = insertTenants[3] ? parseCols(insertTenants[3]) : [];
      const now = new Date();
      const record: Record<string, unknown> = {
        id: crypto.randomUUID(),
        realm: 'alpha',
        managed_user_object: null,
        username_attribute: null,
        email_attribute: null,
        is_active: true,
        schedule_json: null,
        created_by: null,
        created_at: now,
        updated_at: now,
      };
      cols.forEach((col, i) => {
        if (exprs[i] !== 'default') {
          record[col] = params[Number(exprs[i].slice(1)) - 1] ?? null;
        }
      });
      state.tenants.push(record as unknown as StoredTenant);
      return {
        rows: retCols.length ? [projectRow(retCols, { tenants: record }, 'tenants')] : [],
        rowCount: 1,
      };
    }

    // INSERT INTO "audit_logs"
    const insertAudit =
      /^insert into "audit_logs"\s*\(([^)]+)\)\s*values\s*\(([^)]+)\)(?:\s*returning\s+(.+))?$/i.exec(
        text,
      );
    if (insertAudit) {
      const cols = parseCols(insertAudit[1]);
      const exprs = splitTopLevelCommas(insertAudit[2]);
      const retCols = insertAudit[3] ? parseCols(insertAudit[3]) : [];
      const record: Record<string, unknown> = {
        id: crypto.randomUUID(),
        tenant_id: null,
        target_hash: null,
        tracking_id: null,
        tree_name: null,
        created_at: new Date(),
      };
      cols.forEach((col, i) => {
        if (exprs[i] !== 'default') {
          record[col] = params[Number(exprs[i].slice(1)) - 1] ?? null;
        }
      });
      state.auditLogs.push(record as unknown as StoredAuditLog);
      return {
        rows: retCols.length ? [projectRow(retCols, { audit_logs: record }, 'audit_logs')] : [],
        rowCount: 1,
      };
    }

    // SELECT ... FROM "audit_logs" [LEFT JOIN ...] [WHERE ...] [ORDER BY ...] [LIMIT ...]
    const selectAudit =
      /^select\s+(.+?)\s+from\s+"audit_logs"(?:\s+left join\s+"users"\s+on\s+"audit_logs"\."actor_user_id"\s*=\s*"users"\."id")?(?:\s+left join\s+"tenants"\s+on\s+"audit_logs"\."tenant_id"\s*=\s*"tenants"\."id")?(?:\s+where\s+(.+?))?(?:\s+order by\s+"audit_logs"\."created_at"\s+(asc|desc))?(?:\s+limit\s+\$(\d+))?$/i.exec(
        text,
      );
    if (selectAudit) {
      const cols = parseCols(selectAudit[1]);
      const whereClause = selectAudit[2];
      const orderDir = selectAudit[3]?.toLowerCase() ?? 'desc';
      const limitParamIdx = selectAudit[4] ? Number(selectAudit[4]) - 1 : null;

      let matched = [...state.auditLogs];
      if (whereClause) {
        const condMatches = [...whereClause.matchAll(/"audit_logs"\."([^"]+)"\s*=\s*\$(\d+)/gi)];
        for (const m of condMatches) {
          const field = m[1] as keyof StoredAuditLog;
          const expected = params[Number(m[2]) - 1];
          matched = matched.filter((row) => row[field] === expected);
        }
      }

      matched.sort((a, b) => {
        const diff = a.created_at.getTime() - b.created_at.getTime();
        return orderDir === 'desc' ? -diff : diff;
      });

      if (limitParamIdx !== null) {
        const limitNum = Number(params[limitParamIdx]);
        matched = matched.slice(0, limitNum);
      }

      return {
        rows: matched.map((row) => {
          const user = state.users.find((u) => u.id === row.actor_user_id);
          const tenant = row.tenant_id
            ? state.tenants.find((t) => t.id === row.tenant_id)
            : undefined;
          return projectRow(
            cols,
            {
              audit_logs: row as unknown as Record<string, unknown>,
              users: user as unknown as Record<string, unknown> | undefined,
              tenants: tenant as unknown as Record<string, unknown> | undefined,
            },
            'audit_logs',
          );
        }),
        rowCount: matched.length,
      };
    }

    throw new Error(`Unsupported query in fake-audit-db: ${text}`);
  };

  const fakePool = {
    connect: async () => ({ query: executeQuery, release: () => {} }),
    query: async (q: string | { text: string; values?: unknown[] }, params?: unknown[]) =>
      executeQuery(q, params),
  };

  return {
    db: drizzle(fakePool as unknown as import('pg').Pool, { schema }),
    state,
  };
}

const mockCookieStore = {
  get: vi.fn<(name: string) => { value: string } | undefined>(),
};

let fakeDbBundle = createFakeAuditDb();

vi.mock('next/headers', () => ({
  cookies: async () => mockCookieStore,
}));

vi.mock('@/db', () => ({
  getDb: () => fakeDbBundle.db,
}));

import { recordAuditLog } from '@/lib/audit';
import { GET as auditLogsGet } from '@/app/api/audit-logs/route';

describe('GET /api/audit-logs', () => {
  const originalAuditHashTargets = process.env.AUDIT_HASH_TARGETS;

  beforeEach(() => {
    delete process.env.AUDIT_HASH_TARGETS;
    fakeDbBundle = createFakeAuditDb();
    mockCookieStore.get.mockReset();
    mockCookieStore.get.mockReturnValue(undefined);
  });

  afterEach(() => {
    if (originalAuditHashTargets === undefined) {
      delete process.env.AUDIT_HASH_TARGETS;
    } else {
      process.env.AUDIT_HASH_TARGETS = originalAuditHashTargets;
    }
  });

  it('returns 401 when unauthenticated', async () => {
    const res = await auditLogsGet(new Request('http://localhost/api/audit-logs'));
    expect(res.status).toBe(401);
  });

  it('returns 403 for tier2_support', async () => {
    const [support] = await fakeDbBundle.db
      .insert(schema.users)
      .values({
        email: 'tier2@example.com',
        name: 'Tier 2 Analyst',
        passwordHash: 'scrypt:salt:hash',
        role: 'tier2_support',
      })
      .returning();

    const { token } = await createSession(support.id);
    mockCookieStore.get.mockImplementation((name) =>
      name === SESSION_COOKIE_NAME ? { value: token } : undefined,
    );

    const res = await auditLogsGet(new Request('http://localhost/api/audit-logs'));
    expect(res.status).toBe(403);
  });

  it('returns audit_logs rows with plaintext target identifiers by default ordered newest-first for iam_engineer', async () => {
    const [admin] = await fakeDbBundle.db
      .insert(schema.users)
      .values({
        email: 'admin@example.com',
        name: 'Lead Engineer',
        passwordHash: 'scrypt:secret:hash',
        role: 'iam_engineer',
      })
      .returning();

    const [support] = await fakeDbBundle.db
      .insert(schema.users)
      .values({
        email: 'support@example.com',
        name: 'Support Analyst',
        passwordHash: 'scrypt:secret:hash2',
        role: 'tier2_support',
      })
      .returning();

    const [tenant] = await fakeDbBundle.db
      .insert(schema.tenants)
      .values({
        name: 'Dev Sandbox',
        fqdn: 'openam-dev.forgeblocks.com',
        realm: 'alpha',
        serviceAccountId: 'sa-1',
        serviceAccountJwkEnc: 'v1:00:00:00',
        logApiKey: 'key-1',
        logApiSecretEnc: 'v1:00:00:00',
      })
      .returning();

    await recordAuditLog({
      actor: {
        id: support.id,
        email: support.email,
        name: support.name,
        role: support.role,
      },
      tenantId: tenant.id,
      action: 'runs.search',
      targetIdentifier: 'alice.customer@example.com',
      trackingId: 'trk-1001',
      treeName: 'ComplexLoginJourney',
    });

    // Ensure distinct createdAt ordering
    fakeDbBundle.state.auditLogs[0].created_at = new Date('2026-12-08T01:00:00.000Z');

    await recordAuditLog({
      actor: {
        id: admin.id,
        email: admin.email,
        name: admin.name,
        role: admin.role,
      },
      action: 'ai.debug',
      targetIdentifier: 'bob.customer@example.com',
      trackingId: 'trk-2002',
      treeName: 'RegistrationJourney',
    });
    fakeDbBundle.state.auditLogs[1].created_at = new Date('2026-12-08T02:00:00.000Z');

    const { token } = await createSession(admin.id);
    mockCookieStore.get.mockImplementation((name) =>
      name === SESSION_COOKIE_NAME ? { value: token } : undefined,
    );

    const res = await auditLogsGet(new Request('http://localhost/api/audit-logs'));
    expect(res.status).toBe(200);

    const body = (await res.json()) as {
      logs: Array<Record<string, unknown>>;
      hashTargetsEnabled?: boolean;
    };
    expect(body.hashTargetsEnabled).toBe(false);
    expect(body.logs).toHaveLength(2);

    // Newest first
    expect(body.logs[0]).toMatchObject({
      actorUserId: admin.id,
      actorRole: 'iam_engineer',
      tenantId: null,
      action: 'ai.debug',
      targetHash: 'bob.customer@example.com',
      trackingId: 'trk-2002',
      treeName: 'RegistrationJourney',
      createdAt: '2026-12-08T02:00:00.000Z',
    });

    expect(body.logs[1]).toMatchObject({
      actorUserId: support.id,
      actorRole: 'tier2_support',
      tenantId: tenant.id,
      tenantName: 'Dev Sandbox',
      action: 'runs.search',
      targetHash: 'alice.customer@example.com',
      trackingId: 'trk-1001',
      treeName: 'ComplexLoginJourney',
      createdAt: '2026-12-08T01:00:00.000Z',
    });

    const serialized = JSON.stringify(body).toLowerCase();
    expect(serialized).not.toContain('support@example.com');
    expect(serialized).not.toContain('admin@example.com');
    expect(serialized).not.toContain('scrypt:');
  });

  it('hashes targets via SHA-256 and sets hashTargetsEnabled=true when AUDIT_HASH_TARGETS=true', async () => {
    process.env.AUDIT_HASH_TARGETS = 'true';

    const [admin] = await fakeDbBundle.db
      .insert(schema.users)
      .values({
        email: 'admin@example.com',
        name: 'Lead Engineer',
        passwordHash: 'scrypt:secret:hash',
        role: 'iam_engineer',
      })
      .returning();

    await recordAuditLog({
      actor: { id: admin.id, email: admin.email, name: admin.name, role: admin.role },
      action: 'runs.search',
      targetIdentifier: 'Alice.Hashed@Example.com',
    });

    const { token } = await createSession(admin.id);
    mockCookieStore.get.mockImplementation((name) =>
      name === SESSION_COOKIE_NAME ? { value: token } : undefined,
    );

    const res = await auditLogsGet(new Request('http://localhost/api/audit-logs'));
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      logs: Array<Record<string, unknown>>;
      hashTargetsEnabled?: boolean;
    };
    expect(body.hashTargetsEnabled).toBe(true);
    expect(body.logs[0].targetHash).toBe(hashTarget('alice.hashed@example.com'));
    expect(JSON.stringify(body).toLowerCase()).not.toContain('alice.hashed');
  });

  it('filters by action, actorRole, tenantId, and limit, and rejects invalid tenantId', async () => {
    const [admin] = await fakeDbBundle.db
      .insert(schema.users)
      .values({
        email: 'admin@example.com',
        name: 'Lead Engineer',
        passwordHash: 'scrypt:secret:hash',
        role: 'iam_engineer',
      })
      .returning();

    const [support] = await fakeDbBundle.db
      .insert(schema.users)
      .values({
        email: 'support@example.com',
        name: 'Support Analyst',
        passwordHash: 'scrypt:secret:hash2',
        role: 'tier2_support',
      })
      .returning();

    const [tenant] = await fakeDbBundle.db
      .insert(schema.tenants)
      .values({
        name: 'Staging Tenant',
        fqdn: 'openam-stage.forgeblocks.com',
        realm: 'alpha',
        serviceAccountId: 'sa-1',
        serviceAccountJwkEnc: 'v1:00:00:00',
        logApiKey: 'key-1',
        logApiSecretEnc: 'v1:00:00:00',
      })
      .returning();

    await recordAuditLog({
      actor: { id: support.id, email: support.email, name: support.name, role: support.role },
      tenantId: tenant.id,
      action: 'user.snapshot',
      targetIdentifier: 'charlie@example.com',
    });

    await recordAuditLog({
      actor: { id: admin.id, email: admin.email, name: admin.name, role: admin.role },
      tenantId: tenant.id,
      action: 'tenant.test',
    });

    const { token } = await createSession(admin.id);
    mockCookieStore.get.mockImplementation((name) =>
      name === SESSION_COOKIE_NAME ? { value: token } : undefined,
    );

    const filteredRes = await auditLogsGet(
      new Request(
        `http://localhost/api/audit-logs?action=user.snapshot&actorRole=tier2_support&tenantId=${tenant.id}&limit=10`,
      ),
    );
    expect(filteredRes.status).toBe(200);
    const filteredBody = (await filteredRes.json()) as { logs: Array<Record<string, unknown>> };
    expect(filteredBody.logs).toHaveLength(1);
    expect(filteredBody.logs[0].action).toBe('user.snapshot');
    expect(filteredBody.logs[0].actorRole).toBe('tier2_support');

    const badRes = await auditLogsGet(
      new Request('http://localhost/api/audit-logs?tenantId=not-a-uuid'),
    );
    expect(badRes.status).toBe(400);
  });
});
