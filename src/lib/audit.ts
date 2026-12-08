import { getDb } from '@/db';
import { auditLogs } from '@/db/schema';
import { hashTarget } from '@/lib/crypto/secrets';
import type { DbExecutor, SessionUser } from '@/lib/auth/session';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface RecordAuditLogInput {
  actor: SessionUser;
  tenantId?: string | null;
  action: string;
  targetIdentifier?: string;
  trackingId?: string;
  treeName?: string;
}

/**
 * Inserts an immutable lookup/security audit record into `audit_logs`, hashing any
 * `targetIdentifier` with SHA-256 so plaintext end-user PII is never persisted.
 */
export async function recordAuditLog(
  input: RecordAuditLogInput,
  executor?: DbExecutor,
): Promise<void> {
  const db = executor ?? getDb();
  const trimmedTenantId = input.tenantId?.trim() ?? null;
  const safeTenantId = trimmedTenantId && UUID_RE.test(trimmedTenantId) ? trimmedTenantId : null;

  const trimmedTarget = input.targetIdentifier?.trim();
  const targetHash = trimmedTarget ? hashTarget(trimmedTarget) : null;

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
