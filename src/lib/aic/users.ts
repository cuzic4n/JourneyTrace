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

export interface UserMembershipItem {
  id: string;
  name: string;
}

export interface UserSnapshot {
  id: string;
  userName: string;
  mail: string | null;
  displayName?: string | null;
  accountStatus: string | null;
  isLocked: boolean;
  isExpired: boolean;
  lockoutUntil: string | null;
  accountExpiresAt: string | null;
  fetchedAt: string;
  devices: SafeMfaDevice[];
  organizations?: UserMembershipItem[];
  roles?: UserMembershipItem[];
  groups?: UserMembershipItem[];
  profileAttributes?: Record<string, string>;
  activeSessionCount?: number | null;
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
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const USER_SNAPSHOT_FIELDS =
  '*,memberOfOrg/_id,memberOfOrg/name,memberOfOrg/description,effectiveRoles/_id,effectiveRoles/name,roles/_id,roles/name,effectiveGroups/_id,effectiveGroups/name,authzRoles/_id,authzRoles/name';

interface ExtractedMembershipItem extends UserMembershipItem {
  canonicalId: string;
  refPath?: string;
}

function extractCanonicalId(rawId: string): string {
  const clean = rawId.trim();
  if (clean.includes('/') && !clean.includes('=')) {
    const last = clean.split('/').pop()?.trim();
    if (last) return last;
  }
  return clean;
}

function isUnresolvedMembershipLabel(label: string, id: string, canonicalId: string): boolean {
  const clean = label.trim();
  return !clean || clean === id || clean === canonicalId || UUID_RE.test(clean);
}

function parseCollectionFromRef(refPath: string | undefined): string | null {
  if (!refPath) return null;
  const parts = refPath.split('/').filter(Boolean);
  if (
    parts.length >= 3 &&
    (parts[0] === 'managed' || parts[0] === 'internal') &&
    SAFE_OBJECT_NAME_RE.test(parts[1]!)
  ) {
    return `${parts[0]}/${parts[1]}`;
  }
  return null;
}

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

const SAFE_PROFILE_ATTRIBUTE_KEYS = [
  'givenName',
  'sn',
  'telephoneNumber',
  'country',
  'city',
  'department',
  'title',
  'description',
] as const;

function extractMemberships(
  row: Record<string, unknown>,
  keys: readonly string[],
): ExtractedMembershipItem[] {
  const byCanonicalId = new Map<string, ExtractedMembershipItem>();
  const orderedKeys: string[] = [];

  for (const key of keys) {
    const raw = row[key];
    if (!Array.isArray(raw)) continue;

    for (const entry of raw) {
      let id = '';
      let name = '';
      let refPath: string | undefined;

      if (typeof entry === 'string' && entry.trim()) {
        const clean = entry.trim();
        id = clean;
        if (clean.includes('/') && !clean.includes('=')) {
          refPath = clean;
        }
        const commaPart = clean.split(',')[0] ?? clean;
        name = commaPart.replace(/^(?:cn|uid|ou)=/i, '').split('/').pop() || clean;
      } else if (entry && typeof entry === 'object' && !Array.isArray(entry)) {
        const obj = entry as Record<string, unknown>;
        const refProps =
          obj._refProperties &&
          typeof obj._refProperties === 'object' &&
          !Array.isArray(obj._refProperties)
            ? (obj._refProperties as Record<string, unknown>)
            : null;
        const ref = pickString(obj, '_ref', '_refResourceId', '_id', 'id');
        const label =
          pickString(obj, 'name', 'displayName', 'title', 'cn', 'description') ??
          (refProps ? pickString(refProps, 'name', 'displayName', 'title', 'description') : null) ??
          (ref ? ref.split('/').pop() ?? ref : null);
        id = ref ?? label ?? '';
        name = label ?? id;
        const rawRef = pickString(obj, '_ref');
        if (rawRef && rawRef.includes('/')) {
          refPath = rawRef;
        }
      }

      if (!id) continue;
      const canonicalId = extractCanonicalId(id);
      const existing = byCanonicalId.get(canonicalId);

      if (!existing) {
        const item: ExtractedMembershipItem = {
          id,
          name,
          canonicalId,
          ...(refPath ? { refPath } : {}),
        };
        byCanonicalId.set(canonicalId, item);
        orderedKeys.push(canonicalId);
      } else {
        const existingResolved = !isUnresolvedMembershipLabel(
          existing.name,
          existing.id,
          existing.canonicalId,
        );
        const incomingResolved = !isUnresolvedMembershipLabel(name, id, canonicalId);
        if (!existingResolved && incomingResolved) {
          existing.name = name;
        }
        if (!existing.refPath && refPath) {
          existing.refPath = refPath;
        }
      }
    }
  }

  return orderedKeys.map((k) => byCanonicalId.get(k)!);
}

function extractSafeProfileAttributes(
  row: Record<string, unknown>,
): Record<string, string> {
  const attrs: Record<string, string> = {};
  for (const key of SAFE_PROFILE_ATTRIBUTE_KEYS) {
    const val = row[key];
    if (typeof val === 'string' && val.trim().length > 0) {
      attrs[key] = val.trim().slice(0, 200);
    }
  }
  return attrs;
}

async function resolveMembershipNames(
  tenant: TenantWithSecrets,
  token: string,
  items: ExtractedMembershipItem[],
  defaultCollection: string,
): Promise<UserMembershipItem[]> {
  if (items.length === 0) {
    return [];
  }

  const unresolved = items
    .filter((item) => isUnresolvedMembershipLabel(item.name, item.id, item.canonicalId))
    .slice(0, 25);

  if (unresolved.length > 0) {
    const byCollection = new Map<string, Set<string>>();
    for (const item of unresolved) {
      const collection = parseCollectionFromRef(item.refPath) ?? defaultCollection;
      const bucket = byCollection.get(collection) ?? new Set<string>();
      bucket.add(item.canonicalId);
      byCollection.set(collection, bucket);
    }

    const resolvedLabels = new Map<string, string>();
    await Promise.all(
      Array.from(byCollection.entries()).map(async ([collection, idSet]) => {
        const ids = Array.from(idSet);
        if (ids.length === 0) return;
        try {
          const queryFilter = ids
            .map((targetId) => `_id eq "${escapeCrestFilterValue(targetId)}"`)
            .join(' or ');
          const searchParams = new URLSearchParams({
            _queryFilter: queryFilter,
            _fields: '_id,name,displayName,cn,description',
            _pageSize: String(ids.length),
          });
          const res = await aicFetch(tenant, `/openidm/${collection}?${searchParams.toString()}`, {
            method: 'GET',
            headers: {
              authorization: `Bearer ${token}`,
            },
          });
          const payload = (await res.json()) as { result?: unknown[] };
          const rows = Array.isArray(payload.result) ? payload.result : [];
          for (const rawRow of rows) {
            if (!rawRow || typeof rawRow !== 'object' || Array.isArray(rawRow)) continue;
            const row = rawRow as Record<string, unknown>;
            const rowId = pickString(row, '_id', 'id');
            const label = pickString(row, 'name', 'displayName', 'cn', 'description');
            if (rowId && label) {
              resolvedLabels.set(rowId, label);
            }
          }
        } catch {
          // Preserve raw identifier gracefully if collection lookup is unsupported or unauthorized
        }
      }),
    );

    return items.map((item) => ({
      id: item.id,
      name: resolvedLabels.get(item.canonicalId) ?? item.name,
    }));
  }

  return items.map((item) => ({
    id: item.id,
    name: item.name,
  }));
}

function parseIdmUserSummary(
  row: Record<string, unknown>,
  usernameAttribute: string,
  emailAttribute: string,
): Omit<UserSnapshot, 'fetchedAt' | 'devices' | 'activeSessionCount' | 'organizations' | 'roles' | 'groups'> & {
  organizations: ExtractedMembershipItem[];
  roles: ExtractedMembershipItem[];
  groups: ExtractedMembershipItem[];
} {
  const id = pickString(row, '_id', 'id') ?? '';
  const userName = pickString(row, usernameAttribute, 'userName') ?? id;
  const mail = pickString(row, emailAttribute, 'mail');
  const givenName = pickString(row, 'givenName');
  const sn = pickString(row, 'sn');
  const combinedName = [givenName, sn].filter(Boolean).join(' ').trim();
  const displayName =
    pickString(row, 'cn', 'displayName') ?? (combinedName || null);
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

  const organizations = extractMemberships(row, [
    'memberOfOrg',
    'memberOfOrgIDs',
    'effectiveOrganizations',
    'orgs',
  ]);
  const roles = extractMemberships(row, ['effectiveRoles', 'roles', 'authzRoles']);
  const groups = extractMemberships(row, ['effectiveGroups', 'memberOf', 'groups']);
  const profileAttributes = extractSafeProfileAttributes(row);

  return {
    id,
    userName,
    mail,
    ...(displayName ? { displayName } : {}),
    accountStatus,
    isLocked,
    isExpired,
    lockoutUntil: lockoutUntil ?? null,
    accountExpiresAt,
    organizations,
    roles,
    groups,
    ...(Object.keys(profileAttributes).length > 0 ? { profileAttributes } : {}),
  };
}

async function fetchActiveSessionCount(
  tenant: TenantWithSecrets,
  token: string,
  lookupId: string,
): Promise<number | null> {
  try {
    const realm = assertSafePathSegment(
      tenant.realm?.trim() || 'alpha',
      'Tenant realm',
      'INVALID_REALM',
    );
    const safeLookupId = assertSafePathSegment(lookupId, 'User ID', 'INVALID_USER_ID');
    const path = `${amRealmBasePath(realm)}/users/${encodeURIComponent(safeLookupId)}/sessions?_queryFilter=true`;
    const res = await aicFetch(tenant, path, {
      method: 'GET',
      headers: {
        authorization: `Bearer ${token}`,
        'accept-api-version': 'resource=2.0, protocol=1.0',
      },
    });
    const payload = (await res.json()) as { result?: unknown[]; resultCount?: number };
    if (Array.isArray(payload.result)) {
      return payload.result.length;
    }
    if (typeof payload.resultCount === 'number' && Number.isFinite(payload.resultCount)) {
      return payload.resultCount;
    }
    return null;
  } catch {
    return null;
  }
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

  const { realm, managedUserObject, usernameAttribute, emailAttribute } = resolveSchemaConfig(tenant);
  const token = await getServiceAccountAccessToken(tenant);

  const fetchIdmById = async (targetId: string): Promise<Record<string, unknown>> => {
    const safeTargetId = assertSafePathSegment(targetId, 'User ID', 'INVALID_USER_ID');
    const basePath = `/openidm/managed/${encodeURIComponent(managedUserObject)}/${encodeURIComponent(safeTargetId)}`;
    const fieldsQuery = new URLSearchParams({ _fields: USER_SNAPSHOT_FIELDS }).toString();
    try {
      const res = await aicFetch(tenant, `${basePath}?${fieldsQuery}`, {
        method: 'GET',
        headers: {
          authorization: `Bearer ${token}`,
        },
      });
      return (await res.json()) as Record<string, unknown>;
    } catch (err) {
      if (err instanceof AicApiError && err.status === 400) {
        const res = await aicFetch(tenant, basePath, {
          method: 'GET',
          headers: {
            authorization: `Bearer ${token}`,
          },
        });
        return (await res.json()) as Record<string, unknown>;
      }
      throw err;
    }
  };

  let idmRow: Record<string, unknown>;
  try {
    idmRow = await fetchIdmById(trimmedUserId);
  } catch (err) {
    if (err instanceof AicApiError && err.status === 404) {
      const resolved = await resolveUser(tenant, trimmedUserId);
      if (!resolved) {
        throw new AicApiError(404, 'User not found in AIC', 'USER_NOT_FOUND');
      }
      idmRow = await fetchIdmById(resolved.id);
    } else {
      throw err;
    }
  }

  const {
    organizations: rawOrganizations,
    roles: rawRoles,
    groups: rawGroups,
    ...restProfile
  } = parseIdmUserSummary(idmRow, usernameAttribute, emailAttribute);

  const candidateLookupIds: string[] = [];
  const seenCandidateIds = new Set<string>();
  for (const rawCandidate of [trimmedUserId, restProfile.userName, restProfile.id]) {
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
  let recognizedAmLookupId: string | null = null;
  const membershipsPromise = Promise.all([
    resolveMembershipNames(tenant, token, rawOrganizations, `managed/${realm}_organization`),
    resolveMembershipNames(tenant, token, rawRoles, `managed/${realm}_role`),
    resolveMembershipNames(tenant, token, rawGroups, `managed/${realm}_group`),
  ]);

  for (const lookupId of candidateLookupIds) {
    factorResults = await Promise.all(
      MFA_FACTORS.map((factor) => fetch2faFactorDevices(tenant, token, lookupId, factor)),
    );
    // Stop once AM recognizes the candidate user path (even if 0 devices are enrolled);
    // keep trying remaining IDM identifiers only when all 4 factor paths returned 404.
    if (!factorResults.every((result) => result.notFound)) {
      recognizedAmLookupId = lookupId;
      break;
    }
  }

  const [[organizations, roles, groups], activeSessionCount] = await Promise.all([
    membershipsPromise,
    recognizedAmLookupId
      ? fetchActiveSessionCount(tenant, token, recognizedAmLookupId)
      : Promise.resolve(null),
  ]);

  const devices = factorResults.flatMap((result) => result.devices);

  return {
    ...restProfile,
    ...(organizations.length > 0 ? { organizations } : {}),
    ...(roles.length > 0 ? { roles } : {}),
    ...(groups.length > 0 ? { groups } : {}),
    fetchedAt: new Date().toISOString(),
    devices,
    ...(activeSessionCount !== null ? { activeSessionCount } : {}),
  };
}
