import { desc, eq } from 'drizzle-orm';
import { getDb, type Database } from '@/db';
import { alertRules } from '@/db/schema';
import { HttpRequestError } from '@/lib/auth/rbac';
import { decryptSecret, encryptSecret } from '@/lib/crypto/secrets';
import { validateOutboundHttpsUrl, type ValidateTenantFqdnOptions } from '@/lib/security/ssrf';

export interface SafeAlertRule {
  id: string;
  tenantId: string;
  name: string;
  treeName: string | null;
  windowMinutes: number;
  failureRateThresholdPct: number;
  minRuns: number;
  webhookTargetMasked: string;
  enabled: boolean;
  lastEvaluatedAt: string | null;
  lastTriggeredAt: string | null;
  lastStatus: string | null;
  lastSummary: string | null;
  createdBy: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface AlertRuleWithSecret extends SafeAlertRule {
  webhookUrl: string;
}

export interface CreateAlertRuleInput {
  tenantId: string;
  name: string;
  treeName?: string | null;
  windowMinutes: number;
  failureRateThresholdPct: number;
  minRuns: number;
  webhookUrl: string;
  enabled?: boolean;
  createdBy?: string | null;
}

export interface UpdateAlertRuleInput {
  name?: string;
  treeName?: string | null;
  windowMinutes?: number;
  failureRateThresholdPct?: number;
  minRuns?: number;
  webhookUrl?: string | null;
  enabled?: boolean;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function maskWebhookUrl(encryptedUrl: string): string {
  try {
    const raw = decryptSecret(encryptedUrl);
    const parsed = new URL(raw);
    return `${parsed.origin}/…`;
  } catch {
    return 'https://…';
  }
}

function toSafeAlertRule(row: typeof alertRules.$inferSelect): SafeAlertRule {
  return {
    id: row.id,
    tenantId: row.tenantId,
    name: row.name,
    treeName: row.treeName ?? null,
    windowMinutes: row.windowMinutes,
    failureRateThresholdPct: row.failureRateThresholdPct,
    minRuns: row.minRuns,
    webhookTargetMasked: maskWebhookUrl(row.webhookUrlEnc),
    enabled: row.enabled,
    lastEvaluatedAt: row.lastEvaluatedAt ? row.lastEvaluatedAt.toISOString() : null,
    lastTriggeredAt: row.lastTriggeredAt ? row.lastTriggeredAt.toISOString() : null,
    lastStatus: row.lastStatus ?? null,
    lastSummary: row.lastSummary ?? null,
    createdBy: row.createdBy ?? null,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

export async function listAlertRulesSafe(db?: Database): Promise<SafeAlertRule[]> {
  const database = db ?? getDb();
  const rows = await database.select().from(alertRules).orderBy(desc(alertRules.createdAt));
  return rows.map(toSafeAlertRule);
}

export async function getAlertRuleWithSecret(
  id: string,
  db?: Database,
): Promise<AlertRuleWithSecret | null> {
  if (!UUID_RE.test(id)) return null;
  const database = db ?? getDb();
  const rows = await database.select().from(alertRules).where(eq(alertRules.id, id)).limit(1);
  const row = rows[0];
  if (!row) return null;
  return {
    ...toSafeAlertRule(row),
    webhookUrl: decryptSecret(row.webhookUrlEnc),
  };
}

async function validateWebhookOrThrow(
  rawUrl: string,
  ssrfOpts?: ValidateTenantFqdnOptions,
): Promise<string> {
  try {
    const validated = await validateOutboundHttpsUrl(rawUrl, ssrfOpts);
    return validated.url;
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Invalid webhook HTTPS URL';
    throw new HttpRequestError(400, msg, 'INVALID_WEBHOOK_URL');
  }
}

export async function createAlertRule(
  input: CreateAlertRuleInput,
  opts?: { db?: Database; ssrfOpts?: ValidateTenantFqdnOptions },
): Promise<SafeAlertRule> {
  const database = opts?.db ?? getDb();
  const safeUrl = await validateWebhookOrThrow(input.webhookUrl, opts?.ssrfOpts);
  const [created] = await database
    .insert(alertRules)
    .values({
      tenantId: input.tenantId,
      name: input.name.trim(),
      treeName: input.treeName?.trim() || null,
      windowMinutes: input.windowMinutes,
      failureRateThresholdPct: input.failureRateThresholdPct,
      minRuns: input.minRuns,
      webhookUrlEnc: encryptSecret(safeUrl),
      enabled: input.enabled ?? true,
      createdBy: input.createdBy ?? null,
    })
    .returning();

  return toSafeAlertRule(created!);
}

export async function updateAlertRule(
  id: string,
  input: UpdateAlertRuleInput,
  opts?: { db?: Database; ssrfOpts?: ValidateTenantFqdnOptions },
): Promise<SafeAlertRule | null> {
  if (!UUID_RE.test(id)) return null;
  const database = opts?.db ?? getDb();
  const existingRows = await database
    .select()
    .from(alertRules)
    .where(eq(alertRules.id, id))
    .limit(1);
  const existing = existingRows[0];
  if (!existing) return null;

  let nextWebhookEnc = existing.webhookUrlEnc;
  if (typeof input.webhookUrl === 'string' && input.webhookUrl.trim()) {
    const safeUrl = await validateWebhookOrThrow(input.webhookUrl, opts?.ssrfOpts);
    nextWebhookEnc = encryptSecret(safeUrl);
  }

  const [updated] = await database
    .update(alertRules)
    .set({
      name: input.name !== undefined ? input.name.trim() : existing.name,
      treeName:
        input.treeName !== undefined
          ? input.treeName?.trim() || null
          : existing.treeName,
      windowMinutes: input.windowMinutes ?? existing.windowMinutes,
      failureRateThresholdPct:
        input.failureRateThresholdPct ?? existing.failureRateThresholdPct,
      minRuns: input.minRuns ?? existing.minRuns,
      webhookUrlEnc: nextWebhookEnc,
      enabled: input.enabled ?? existing.enabled,
      updatedAt: new Date(),
    })
    .where(eq(alertRules.id, id))
    .returning();

  return updated ? toSafeAlertRule(updated) : null;
}

export async function recordAlertEvaluationResult(
  id: string,
  result: { triggered: boolean; status: string; summary: string },
  db?: Database,
): Promise<SafeAlertRule | null> {
  if (!UUID_RE.test(id)) return null;
  const database = db ?? getDb();
  const now = new Date();
  const [updated] = await database
    .update(alertRules)
    .set({
      lastEvaluatedAt: now,
      ...(result.triggered ? { lastTriggeredAt: now } : {}),
      lastStatus: result.status,
      lastSummary: result.summary,
      updatedAt: now,
    })
    .where(eq(alertRules.id, id))
    .returning();

  return updated ? toSafeAlertRule(updated) : null;
}

export async function deleteAlertRule(id: string, db?: Database): Promise<boolean> {
  if (!UUID_RE.test(id)) return false;
  const database = db ?? getDb();
  const deleted = await database
    .delete(alertRules)
    .where(eq(alertRules.id, id))
    .returning({ id: alertRules.id });
  return deleted.length > 0;
}
