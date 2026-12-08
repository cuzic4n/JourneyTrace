import { asc, eq } from 'drizzle-orm';
import { getDb, type Database } from '@/db';
import { tenants } from '@/db/schema';
import { HttpRequestError } from '@/lib/auth/rbac';
import { decryptSecret, encryptSecret } from '@/lib/crypto/secrets';
import {
  DEFAULT_DEBUG_LOG_SOURCES,
  resolveTenantLogSources,
  type DebugLogSource,
} from '@/lib/logs/sources';
import { validateTenantFqdn, type ValidateTenantFqdnOptions } from '@/lib/security/ssrf';
import type { TenantSchedule } from './schedule';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface SafeTenant {
  id: string;
  name: string;
  fqdn: string;
  realm: string;
  serviceAccountId: string;
  hasServiceAccountJwk: boolean;
  logApiKey: string;
  hasLogApiSecret: boolean;
  managedUserObject: string | null;
  usernameAttribute: string | null;
  emailAttribute: string | null;
  isActive: boolean;
  schedule: TenantSchedule | null;
  logSources: DebugLogSource[];
  createdBy: string | null;
  createdAt: Date;
  updatedAt: Date;
  isDemo?: boolean;
}

export interface TenantWithSecrets {
  id: string;
  name: string;
  fqdn: string;
  realm: string;
  serviceAccountId: string;
  serviceAccountJwk: string;
  logApiKey: string;
  logApiSecret: string;
  managedUserObject: string | null;
  usernameAttribute: string | null;
  emailAttribute: string | null;
  isActive: boolean;
  schedule: TenantSchedule | null;
  logSources?: DebugLogSource[];
  createdBy: string | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface CreateTenantInput {
  name: string;
  fqdn: string;
  realm?: string;
  serviceAccountId: string;
  serviceAccountJwk: string;
  logApiKey: string;
  logApiSecret: string;
  managedUserObject?: string | null;
  usernameAttribute?: string | null;
  emailAttribute?: string | null;
  isActive?: boolean;
  schedule?: TenantSchedule | null;
  logSources?: DebugLogSource[] | null;
  createdBy?: string | null;
}

export interface UpdateTenantInput {
  name?: string;
  fqdn?: string;
  realm?: string;
  serviceAccountId?: string;
  serviceAccountJwk?: string | null;
  logApiKey?: string;
  logApiSecret?: string | null;
  managedUserObject?: string | null;
  usernameAttribute?: string | null;
  emailAttribute?: string | null;
  isActive?: boolean;
  schedule?: TenantSchedule | null;
  logSources?: DebugLogSource[] | null;
}

export interface TenantRepoOptions {
  db?: Database;
  validateFqdnOpts?: ValidateTenantFqdnOptions;
}

type TenantRow = typeof tenants.$inferSelect;

function normalizeOptionalText(value: string | null | undefined): string | null {
  if (value == null) {
    return null;
  }
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

async function resolveSafeHostname(
  fqdnOrUrl: string,
  validateOpts?: ValidateTenantFqdnOptions,
): Promise<string> {
  try {
    const validated = await validateTenantFqdn(fqdnOrUrl, validateOpts);
    return validated.hostname;
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Invalid tenant FQDN';
    throw new HttpRequestError(400, message, 'INVALID_TENANT_FQDN');
  }
}

function toSafeTenant(row: TenantRow): SafeTenant {
  return {
    id: row.id,
    name: row.name,
    fqdn: row.fqdn,
    realm: row.realm,
    serviceAccountId: row.serviceAccountId,
    hasServiceAccountJwk: row.serviceAccountJwkEnc.length > 0,
    logApiKey: row.logApiKey,
    hasLogApiSecret: row.logApiSecretEnc.length > 0,
    managedUserObject: row.managedUserObject ?? null,
    usernameAttribute: row.usernameAttribute ?? null,
    emailAttribute: row.emailAttribute ?? null,
    isActive: row.isActive,
    schedule: row.scheduleJson ?? null,
    logSources: resolveTenantLogSources(row.logSources),
    createdBy: row.createdBy ?? null,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

/** Lists all configured AIC tenants without returning encrypted or plaintext secrets. */
export async function listTenantsSafe(db?: Database): Promise<SafeTenant[]> {
  const database = db ?? getDb();
  const rows = await database.select().from(tenants).orderBy(asc(tenants.name));
  return rows.map(toSafeTenant);
}

/** Loads a single tenant by ID without returning encrypted or plaintext secrets. */
export async function getTenantSafe(id: string, db?: Database): Promise<SafeTenant | null> {
  if (!UUID_RE.test(id)) {
    return null;
  }
  const database = db ?? getDb();
  const rows = await database.select().from(tenants).where(eq(tenants.id, id)).limit(1);
  return rows[0] ? toSafeTenant(rows[0]) : null;
}

/**
 * Loads a single tenant by ID for server-side AIC API calls, decrypting its
 * Service Account JWK and Log API secret in memory only.
 */
export async function getTenantWithSecrets(
  id: string,
  db?: Database,
): Promise<TenantWithSecrets | null> {
  if (!UUID_RE.test(id)) {
    return null;
  }
  const database = db ?? getDb();
  const rows = await database.select().from(tenants).where(eq(tenants.id, id)).limit(1);
  const row = rows[0];
  if (!row) {
    return null;
  }

  return {
    id: row.id,
    name: row.name,
    fqdn: row.fqdn,
    realm: row.realm,
    serviceAccountId: row.serviceAccountId,
    serviceAccountJwk: decryptSecret(row.serviceAccountJwkEnc),
    logApiKey: row.logApiKey,
    logApiSecret: decryptSecret(row.logApiSecretEnc),
    managedUserObject: row.managedUserObject ?? null,
    usernameAttribute: row.usernameAttribute ?? null,
    emailAttribute: row.emailAttribute ?? null,
    isActive: row.isActive,
    schedule: row.scheduleJson ?? null,
    logSources: resolveTenantLogSources(row.logSources),
    createdBy: row.createdBy ?? null,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

/** Validates FQDN against SSRF rules, encrypts tenant secrets, and inserts a new tenant row. */
export async function createTenant(
  input: CreateTenantInput,
  opts?: TenantRepoOptions,
): Promise<SafeTenant> {
  const database = opts?.db ?? getDb();
  const fqdn = await resolveSafeHostname(input.fqdn, opts?.validateFqdnOpts);

  const serviceAccountJwk = input.serviceAccountJwk.trim();
  const logApiSecret = input.logApiSecret.trim();
  if (!serviceAccountJwk) {
    throw new HttpRequestError(400, 'Service Account JWK is required', 'VALIDATION_ERROR');
  }
  if (!logApiSecret) {
    throw new HttpRequestError(400, 'Log API secret is required', 'VALIDATION_ERROR');
  }

  const realm = input.realm?.trim() || 'alpha';
  const [created] = await database
    .insert(tenants)
    .values({
      name: input.name.trim(),
      fqdn,
      realm,
      serviceAccountId: input.serviceAccountId.trim(),
      serviceAccountJwkEnc: encryptSecret(serviceAccountJwk),
      logApiKey: input.logApiKey.trim(),
      logApiSecretEnc: encryptSecret(logApiSecret),
      managedUserObject: normalizeOptionalText(input.managedUserObject),
      usernameAttribute: normalizeOptionalText(input.usernameAttribute),
      emailAttribute: normalizeOptionalText(input.emailAttribute),
      isActive: input.isActive ?? true,
      scheduleJson: input.schedule ?? null,
      logSources:
        input.logSources !== undefined
          ? input.logSources === null
            ? null
            : resolveTenantLogSources(input.logSources)
          : [...DEFAULT_DEBUG_LOG_SOURCES],
      createdBy: input.createdBy ?? null,
    })
    .returning();

  return toSafeTenant(created);
}

/**
 * Updates an existing tenant row, preserving previously stored encrypted secrets
 * whenever `serviceAccountJwk` or `logApiSecret` is omitted, null, or blank.
 */
export async function updateTenant(
  id: string,
  input: UpdateTenantInput,
  opts?: TenantRepoOptions,
): Promise<SafeTenant | null> {
  if (!UUID_RE.test(id)) {
    return null;
  }

  const database = opts?.db ?? getDb();
  const existingRows = await database.select().from(tenants).where(eq(tenants.id, id)).limit(1);
  const existing = existingRows[0];
  if (!existing) {
    return null;
  }

  const fqdn =
    input.fqdn !== undefined
      ? await resolveSafeHostname(input.fqdn, opts?.validateFqdnOpts)
      : existing.fqdn;

  const trimmedJwk = typeof input.serviceAccountJwk === 'string' ? input.serviceAccountJwk.trim() : '';
  const trimmedLogSecret = typeof input.logApiSecret === 'string' ? input.logApiSecret.trim() : '';

  const [updated] = await database
    .update(tenants)
    .set({
      name: input.name !== undefined ? input.name.trim() : existing.name,
      fqdn,
      realm: input.realm !== undefined ? input.realm.trim() || 'alpha' : existing.realm,
      serviceAccountId:
        input.serviceAccountId !== undefined
          ? input.serviceAccountId.trim()
          : existing.serviceAccountId,
      serviceAccountJwkEnc:
        trimmedJwk.length > 0 ? encryptSecret(trimmedJwk) : existing.serviceAccountJwkEnc,
      logApiKey: input.logApiKey !== undefined ? input.logApiKey.trim() : existing.logApiKey,
      logApiSecretEnc:
        trimmedLogSecret.length > 0 ? encryptSecret(trimmedLogSecret) : existing.logApiSecretEnc,
      managedUserObject:
        input.managedUserObject !== undefined
          ? normalizeOptionalText(input.managedUserObject)
          : existing.managedUserObject,
      usernameAttribute:
        input.usernameAttribute !== undefined
          ? normalizeOptionalText(input.usernameAttribute)
          : existing.usernameAttribute,
      emailAttribute:
        input.emailAttribute !== undefined
          ? normalizeOptionalText(input.emailAttribute)
          : existing.emailAttribute,
      isActive: input.isActive !== undefined ? input.isActive : existing.isActive,
      scheduleJson: input.schedule !== undefined ? input.schedule : existing.scheduleJson,
      logSources:
        input.logSources !== undefined
          ? input.logSources === null
            ? null
            : resolveTenantLogSources(input.logSources)
          : existing.logSources,
      updatedAt: new Date(),
    })
    .where(eq(tenants.id, id))
    .returning();

  return updated ? toSafeTenant(updated) : null;
}

/** Deletes a tenant by ID, returning false when the ID is invalid or absent. */
export async function deleteTenant(id: string, db?: Database): Promise<boolean> {
  if (!UUID_RE.test(id)) {
    return false;
  }
  const database = db ?? getDb();
  const deleted = await database
    .delete(tenants)
    .where(eq(tenants.id, id))
    .returning({ id: tenants.id });
  return deleted.length > 0;
}

/**
 * Ensures a tenant is active (`isActive === true`) before running any live outbound
 * PingOne AIC request, throwing `HttpRequestError(409, ..., 'TENANT_PAUSED')` when paused.
 */
export function assertTenantActiveForLiveCall(tenant: Pick<SafeTenant, 'isActive'>): void {
  if (!tenant.isActive) {
    throw new HttpRequestError(
      409,
      'Tenant is paused. Enable "Tenant Active" in Settings to run live AIC queries.',
      'TENANT_PAUSED',
    );
  }
}
