import { HttpRequestError } from '@/lib/auth/rbac';
import type { TenantWithSecrets } from '@/lib/tenants/repository';
import { getServiceAccountAccessToken } from './auth';
import { AicApiError, assertSafePathSegment } from './errors';
import { aicFetch, amRealmBasePath } from './http';

export type MfaFactorType = 'webauthn' | 'oath' | 'push' | 'bound';

export interface SafeMfaDevice {
  id: string;
  factor: MfaFactorType;
  deviceName: string;
  createdAt: string | null;
  lastUsedAt: string | null;
}

export interface UserSnapshot {
  id: string;
  userName: string;
  mail: string | null;
  accountStatus: string | null;
  isLocked: boolean;
  isExpired: boolean;
  lockoutUntil: string | null;
  accountExpiresAt: string | null;
  fetchedAt: string;
  devices: SafeMfaDevice[];
}

export interface ResolvedAicUser {
  id: string;
  userName: string;
  mail?: string;
}

const MFA_FACTORS: readonly MfaFactorType[] = ['webauthn', 'oath', 'push', 'bound'];
const MFA_FACTOR_PATH_SEGMENT: Record<MfaFactorType, string> = {
  webauthn: 'webauthn',
  oath: 'oath',
  push: 'push',
  bound: 'binding',
};
const SAFE_OBJECT_NAME_RE = /^[a-zA-Z0-9_-]+$/;
const SAFE_ATTRIBUTE_NAME_RE = /^[a-zA-Z_][a-zA-Z0-9_.-]*$/;

/**
 * Escapes control characters, backslashes, and double quotes before interpolating
 * an untrusted user identifier into a PingIDM CREST `_queryFilter` double-quoted literal.
 */
export function escapeCrestFilterValue(input: string): string {
  return input
    .replace(/[\u0000-\u001f\u007f]/g, '')
    .replace(/\\/g, '\\\\')
    .replace(/"/g, '\\"');
}

function resolveSchemaConfig(tenant: TenantWithSecrets): {
  realm: string;
  managedUserObject: string;
  usernameAttribute: string;
  emailAttribute: string;
} {
  const realm = assertSafePathSegment(tenant.realm?.trim() || 'alpha', 'Tenant realm', 'INVALID_REALM');
  const managedUserObject = tenant.managedUserObject?.trim() || `${realm}_user`;
  const usernameAttribute = tenant.usernameAttribute?.trim() || 'userName';
  const emailAttribute = tenant.emailAttribute?.trim() || 'mail';

  if (!SAFE_OBJECT_NAME_RE.test(managedUserObject)) {
    throw new HttpRequestError(400, 'Invalid tenant managed user object name', 'INVALID_TENANT_SCHEMA');
  }
  if (!SAFE_ATTRIBUTE_NAME_RE.test(usernameAttribute) || !SAFE_ATTRIBUTE_NAME_RE.test(emailAttribute)) {
    throw new HttpRequestError(400, 'Invalid tenant user attribute name', 'INVALID_TENANT_SCHEMA');
  }

  return { realm, managedUserObject, usernameAttribute, emailAttribute };
}

function normalizeTimestamp(value: unknown): string | null {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return new Date(value).toISOString();
  }
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (!trimmed) {
      return null;
    }
    if (/^\d+$/.test(trimmed)) {
      const num = Number(trimmed);
      if (Number.isFinite(num)) {
        return new Date(num).toISOString();
      }
    }
    const parsed = Date.parse(trimmed);
    if (!Number.isNaN(parsed)) {
      return new Date(parsed).toISOString();
    }
  }
  return null;
}

function pickString(row: Record<string, unknown>, ...keys: string[]): string | null {
  for (const key of keys) {
    const val = row[key];
    if (typeof val === 'string' && val.trim().length > 0) {
      return val.trim();
    }
  }
  return null;
}

function sanitizeMfaDevice(raw: unknown, factor: MfaFactorType): SafeMfaDevice | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return null;
  }
  const record = raw as Record<string, unknown>;
  const id = pickString(record, 'uuid', '_id', 'id') ?? `${factor}-unknown`;
  const deviceName = pickString(record, 'deviceName', 'name', 'description') ?? factor;
  const createdAt = normalizeTimestamp(
    record.createdAt ?? record.createdDate ?? record.created,
  );
  const lastUsedAt = normalizeTimestamp(
    record.lastUsedAt ?? record.lastAccessDate ?? record.lastUsedDate ?? record.lastUsed,
  );

  // Explicit allowlist guarantees raw publicKey, sharedSecret, recoveryCodes, key,
  // credentialId, and communicationId blobs are never returned.
  return {
    id,
    factor,
    deviceName,
    createdAt,
    lastUsedAt,
  };
}

function parseIdmUserSummary(
  row: Record<string, unknown>,
  usernameAttribute: string,
  emailAttribute: string,
): Omit<UserSnapshot, 'fetchedAt' | 'devices'> {
  const id = pickString(row, '_id', 'id') ?? '';
  const userName = pickString(row, usernameAttribute, 'userName') ?? id;
  const mail = pickString(row, emailAttribute, 'mail');
  const accountStatus = pickString(row, 'accountStatus');

  const lockoutUntil =
    normalizeTimestamp(
      row.lockoutExpirationTime ?? row.lockoutUntil ?? row.pwdAccountLockedTime,
    ) ?? pickString(row, 'pwdAccountLockedTime');

  const accountExpiresAt = normalizeTimestamp(
    row.accountExpiresAt ?? row.accountExpirationTime ?? row.pwdExpirationTime,
  );

  const isLocked =
    accountStatus?.toLowerCase() === 'locked' ||
    row.isLocked === true ||
    row.locked === true ||
    Boolean(lockoutUntil) ||
    row['ds-pwp-account-disabled'] === true ||
    row['ds-pwp-account-disabled'] === 'TRUE';

  const parsedExpiryMs = accountExpiresAt ? Date.parse(accountExpiresAt) : Number.NaN;
  const isExpired =
    row.isExpired === true ||
    row.accountExpired === true ||
    row.passwordExpired === true ||
    (Number.isFinite(parsedExpiryMs) && parsedExpiryMs <= Date.now());

  return {
    id,
    userName,
    mail,
    accountStatus,
    isLocked,
    isExpired,
    lockoutUntil: lockoutUntil ?? null,
    accountExpiresAt,
  };
}

async function fetch2faFactorDevices(
  tenant: TenantWithSecrets,
  token: string,
  lookupId: string,
  factor: MfaFactorType,
): Promise<{ notFound: boolean; devices: SafeMfaDevice[] }> {
  const realm = assertSafePathSegment(tenant.realm?.trim() || 'alpha', 'Tenant realm', 'INVALID_REALM');
  const safeLookupId = assertSafePathSegment(lookupId, 'User ID', 'INVALID_USER_ID');
  const factorPath = MFA_FACTOR_PATH_SEGMENT[factor];
  const path = `${amRealmBasePath(realm)}/users/${encodeURIComponent(safeLookupId)}/devices/2fa/${factorPath}?_queryFilter=true`;

  try {
    const res = await aicFetch(tenant, path, {
      method: 'GET',
      headers: {
        authorization: `Bearer ${token}`,
        'accept-api-version': 'resource=1.0',
      },
    });
    const payload = (await res.json()) as { result?: unknown } | unknown[];
    const items = Array.isArray(payload)
      ? payload
      : Array.isArray(payload?.result)
        ? payload.result
        : [];
    const devices = items
      .map((item) => sanitizeMfaDevice(item, factor))
      .filter((item): item is SafeMfaDevice => item !== null);
    return { notFound: false, devices };
  } catch (err) {
    if (err instanceof AicApiError && err.status === 404) {
      return { notFound: true, devices: [] };
    }
    throw err;
  }
}

/**
 * Resolves a PingIDM user by username or email using an escaped CREST `_queryFilter`.
 */
export async function resolveUser(
  tenant: TenantWithSecrets,
  query: string,
): Promise<ResolvedAicUser | null> {
  const trimmed = query.trim();
  if (!trimmed) {
    return null;
  }

  const { managedUserObject, usernameAttribute, emailAttribute } = resolveSchemaConfig(tenant);
  const escaped = escapeCrestFilterValue(trimmed);
  const queryFilter =
    usernameAttribute === emailAttribute
      ? `${usernameAttribute} eq "${escaped}"`
      : `${usernameAttribute} eq "${escaped}" or ${emailAttribute} eq "${escaped}"`;

  const fields = Array.from(new Set(['_id', usernameAttribute, emailAttribute])).join(',');
  const searchParams = new URLSearchParams({
    _queryFilter: queryFilter,
    _fields: fields,
    _pageSize: '2',
  });

  const token = await getServiceAccountAccessToken(tenant);
  const response = await aicFetch(
    tenant,
    `/openidm/managed/${encodeURIComponent(managedUserObject)}?${searchParams.toString()}`,
    {
      method: 'GET',
      headers: {
        authorization: `Bearer ${token}`,
      },
    },
  );

  const data = (await response.json()) as { result?: unknown[] };
  const first = Array.isArray(data.result) ? data.result[0] : undefined;
  if (!first || typeof first !== 'object' || Array.isArray(first)) {
    return null;
  }

  const row = first as Record<string, unknown>;
  const id = pickString(row, '_id', 'id');
  if (!id) {
    return null;
  }

  const userName = pickString(row, usernameAttribute, 'userName') ?? id;
  const mail = pickString(row, emailAttribute, 'mail') ?? undefined;

  return {
    id,
    userName,
    ...(mail ? { mail } : {}),
  };
}

/**
 * Fetches an ephemeral, strictly read-only IDM profile summary and sanitized AM 2FA
 * device metadata for `userId`, stripping all raw cryptographic keys, shared secrets,
 * credential IDs, and recovery codes.
 */
export async function getUserSnapshot(
  tenant: TenantWithSecrets,
  userId: string,
): Promise<UserSnapshot> {
  const trimmedUserId = assertSafePathSegment(userId, 'User ID', 'INVALID_USER_ID');

  const { managedUserObject, usernameAttribute, emailAttribute } = resolveSchemaConfig(tenant);
  const token = await getServiceAccountAccessToken(tenant);

  const fetchIdmById = async (targetId: string): Promise<Record<string, unknown>> => {
    const safeTargetId = assertSafePathSegment(targetId, 'User ID', 'INVALID_USER_ID');
    const res = await aicFetch(
      tenant,
      `/openidm/managed/${encodeURIComponent(managedUserObject)}/${encodeURIComponent(safeTargetId)}`,
      {
        method: 'GET',
        headers: {
          authorization: `Bearer ${token}`,
        },
      },
    );
    return (await res.json()) as Record<string, unknown>;
  };

  let idmRow: Record<string, unknown>;
  try {
    idmRow = await fetchIdmById(trimmedUserId);
  } catch (err) {
    if (err instanceof AicApiError && err.status === 404) {
      const resolved = await resolveUser(tenant, trimmedUserId);
      if (!resolved) {
        throw new AicApiError(404, 'User not found in PingOne AIC', 'USER_NOT_FOUND');
      }
      idmRow = await fetchIdmById(resolved.id);
    } else {
      throw err;
    }
  }

  const profile = parseIdmUserSummary(idmRow, usernameAttribute, emailAttribute);

  const candidateLookupIds: string[] = [];
  const seenCandidateIds = new Set<string>();
  for (const rawCandidate of [trimmedUserId, profile.userName, profile.id]) {
    const trimmedCandidate = rawCandidate.trim();
    if (!trimmedCandidate) {
      continue;
    }
    const safeCandidate = assertSafePathSegment(trimmedCandidate, 'User ID', 'INVALID_USER_ID');
    if (!seenCandidateIds.has(safeCandidate)) {
      seenCandidateIds.add(safeCandidate);
      candidateLookupIds.push(safeCandidate);
    }
  }

  let factorResults: Array<{ notFound: boolean; devices: SafeMfaDevice[] }> = [];
  for (const lookupId of candidateLookupIds) {
    factorResults = await Promise.all(
      MFA_FACTORS.map((factor) => fetch2faFactorDevices(tenant, token, lookupId, factor)),
    );
    // Stop once AM recognizes the candidate user path (even if 0 devices are enrolled);
    // keep trying remaining IDM identifiers only when all 4 factor paths returned 404.
    if (!factorResults.every((result) => result.notFound)) {
      break;
    }
  }

  const devices = factorResults.flatMap((result) => result.devices);

  return {
    ...profile,
    fetchedAt: new Date().toISOString(),
    devices,
  };
}
