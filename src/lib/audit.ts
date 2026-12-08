import { and, desc, eq, type SQL } from 'drizzle-orm';
import { getDb, type Database } from '@/db';
import { auditLogs, tenants, users, type UserRole } from '@/db/schema';
import { hashTarget } from '@/lib/crypto/secrets';
import type { DbExecutor, SessionUser } from '@/lib/auth/session';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Returns `true` when `AUDIT_HASH_TARGETS` enables SHA-256 hashing of target
 * user identifiers (`true`, `1`, `yes`); defaults to `false` (plaintext targets).
 */
export function shouldHashAuditTargets(env: NodeJS.ProcessEnv = process.env): boolean {
  const flag = env.AUDIT_HASH_TARGETS?.trim().toLowerCase();
  return flag === 'true' || flag === '1' || flag === 'yes';
}

export interface RecordAuditLogInput {
  actor: SessionUser;
  tenantId?: string | null;
  action: string;
  targetIdentifier?: string;
  trackingId?: string;
  treeName?: string;
}

/**
 * Inserts an immutable lookup/security audit record into `audit_logs`. Stores trimmed
 * plaintext `targetIdentifier` by default for troubleshooting, or a SHA-256 hex digest
 * when `AUDIT_HASH_TARGETS=true`.
 */
export async function recordAuditLog(
  input: RecordAuditLogInput,
  executor?: DbExecutor,
): Promise<void> {
  const db = executor ?? getDb();
  const trimmedTenantId = input.tenantId?.trim() ?? null;
  const safeTenantId = trimmedTenantId && UUID_RE.test(trimmedTenantId) ? trimmedTenantId : null;

  const trimmedTarget = input.targetIdentifier?.trim();
  const targetHash = trimmedTarget
    ? shouldHashAuditTargets()
      ? hashTarget(trimmedTarget)
      : trimmedTarget
    : null;

  const trimmedTrackingId = input.trackingId?.trim() || null;
  const trimmedTreeName = input.treeName?.trim() || null;

  await db.insert(auditLogs).values({
    actorUserId: input.actor.id,
    actorRole: input.actor.role,
    tenantId: safeTenantId,
    action: input.action,
    targetHash,
    trackingId: trimmedTrackingId,
    treeName: trimmedTreeName,
  });
}

export interface AuditLogEntry {
  id: string;
  actorUserId: string;
  actorName: string | null;
  actorRole: string;
  tenantId: string | null;
  tenantName: string | null;
  action: string;
  targetHash: string | null;
  trackingId: string | null;
  treeName: string | null;
  createdAt: Date;
}

export interface ListAuditLogsFilter {
  limit?: number;
  action?: string;
  actorRole?: UserRole;
  tenantId?: string;
}

/**
 * Lists immutable audit log entries ordered newest-first without exposing
 * actor email addresses or password hashes.
 */
export async function listAuditLogs(
  filter: ListAuditLogsFilter = {},
  db?: Database,
): Promise<AuditLogEntry[]> {
  const database = db ?? getDb();
  const limit = Math.min(Math.max(filter.limit ?? 100, 1), 500);

  const conditions: SQL[] = [];
  if (filter.action) {
    conditions.push(eq(auditLogs.action, filter.action));
  }
  if (filter.actorRole) {
    conditions.push(eq(auditLogs.actorRole, filter.actorRole));
  }
  if (filter.tenantId) {
    conditions.push(eq(auditLogs.tenantId, filter.tenantId));
  }

  const baseQuery = database
    .select({
      id: auditLogs.id,
      actorUserId: auditLogs.actorUserId,
      actorName: users.name,
      actorRole: auditLogs.actorRole,
      tenantId: auditLogs.tenantId,
      tenantName: tenants.name,
      action: auditLogs.action,
      targetHash: auditLogs.targetHash,
      trackingId: auditLogs.trackingId,
      treeName: auditLogs.treeName,
      createdAt: auditLogs.createdAt,
    })
    .from(auditLogs)
    .leftJoin(users, eq(auditLogs.actorUserId, users.id))
    .leftJoin(tenants, eq(auditLogs.tenantId, tenants.id));

  const filteredQuery = conditions.length > 0 ? baseQuery.where(and(...conditions)) : baseQuery;

  return filteredQuery.orderBy(desc(auditLogs.createdAt)).limit(limit);
}
