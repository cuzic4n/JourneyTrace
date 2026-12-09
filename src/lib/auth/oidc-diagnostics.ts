import crypto from 'node:crypto';
import type { UserRole } from '@/db/schema';

export type OidcFlowStage =
  | 'discovery'
  | 'authorize_callback'
  | 'state_verify'
  | 'token_exchange'
  | 'id_token_verify'
  | 'userinfo'
  | 'role_mapping';

export type OidcErrorCode =
  | 'token_auth_method_mismatch'
  | 'invalid_scope'
  | 'redirect_uri_mismatch'
  | 'invalid_client'
  | 'invalid_grant_or_pkce'
  | 'token_verification_failed'
  | 'missing_email_claim'
  | 'role_denied'
  | 'access_denied'
  | 'state_or_cookie_expired'
  | 'discovery_failed'
  | 'unknown';

export interface OidcErrorDiagnosis {
  code: OidcErrorCode;
  title: string;
  summary: string;
  rawError: string;
  hint: string;
  checklist: string[];
}

export interface OidcDiagnosticStep {
  stage: OidcFlowStage;
  label: string;
  status: 'pass' | 'warn' | 'fail' | 'skipped';
  durationMs?: number;
  httpStatus?: number;
  detail: string;
  meta?: Record<string, string>;
}

export interface CandidateGroupClaim {
  claimName: string;
  source: 'id_token' | 'userinfo';
  values: string[];
}

export interface OidcRoleMappingAnalysis {
  configuredGroupsClaim: string;
  groupsClaimFoundIn: 'id_token' | 'userinfo' | 'both' | 'none';
  idTokenGroups: string[];
  userInfoGroups: string[];
  effectiveGroups: string[];
  candidateGroupClaims: CandidateGroupClaim[];
  configuredEngineerGroups: string[];
  configuredSupportGroups: string[];
  fallbackRole: UserRole | 'deny';
  matchedRule: 'engineer_group' | 'support_group' | 'fallback_role' | 'denied';
  matchedGroup: string | null;
  resolvedRole: UserRole | null;
  usedFallback: boolean;
  warning: string | null;
}

export interface OidcDiagnosticReport {
  id: string;
  mode: 'test' | 'login_error';
  capturedAt: string;
  ok: boolean;
  issuerUrl: string;
  clientId: string;
  requestedScopes: string;
  grantedScopes: string | null;
  redirectUri: string;
  tokenEndpointAuthMethodUsed: 'client_secret_post';
  tokenEndpointAuthMethodsSupported: string[] | null;
  steps: OidcDiagnosticStep[];
  identity: { email: string; name: string; sub: string | null } | null;
  idTokenHeader: { alg?: string; kid?: string; typ?: string } | null;
  idTokenClaims: Record<string, unknown> | null;
  userInfoClaims: Record<string, unknown> | null;
  roleMapping: OidcRoleMappingAnalysis | null;
  diagnosis: OidcErrorDiagnosis | null;
}

export class OidcFlowError extends Error {
  readonly diagnosis: OidcErrorDiagnosis;
  readonly steps: OidcDiagnosticStep[];

  constructor(diagnosis: OidcErrorDiagnosis, steps: OidcDiagnosticStep[] = []) {
    super(diagnosis.rawError || diagnosis.summary);
    this.name = 'OidcFlowError';
    this.diagnosis = diagnosis;
    this.steps = steps;
  }
}

export function extractGroupsFromClaims(
  claims: Record<string, unknown>,
  groupsClaim: string,
): string[] {
  const raw = claims[groupsClaim];
  if (Array.isArray(raw)) {
    return raw
      .filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
      .map((item) => item.trim());
  }
  if (typeof raw === 'string' && raw.trim().length > 0) {
    return raw
      .split(',')
      .map((item) => item.trim())
      .filter(Boolean);
  }
  return [];
}

export function resolveOidcUserRole(
  groups: string[],
  config: {
    engineerGroups: string[];
    supportGroups: string[];
    defaultRole: UserRole | 'deny';
  },
): UserRole | null {
  const normalizedUserGroups = new Set(groups.map((g) => g.trim().toLowerCase()).filter(Boolean));
  const matches = (targetGroups: string[]) =>
    targetGroups.some((g) => normalizedUserGroups.has(g.trim().toLowerCase()));

  if (config.engineerGroups.length > 0 && matches(config.engineerGroups)) {
    return 'iam_engineer';
  }
  if (config.supportGroups.length > 0 && matches(config.supportGroups)) {
    return 'tier2_support';
  }
  if (config.defaultRole === 'deny') {
    return null;
  }
  return config.defaultRole;
}

export interface DiagnoseOidcErrorInput {
  stage: OidcFlowStage;
  error?: string;
  errorDescription?: string;
  httpStatus?: number;
  redirectUri?: string;
  scopes?: string;
  groupsClaim?: string;
  tokenEndpointAuthMethodsSupported?: string[];
}

function buildRawError(error?: string, errorDescription?: string, httpStatus?: number): string {
  const cleanErr = error?.trim();
  const cleanDesc = errorDescription?.trim();
  if (cleanErr && cleanDesc && cleanErr.toLowerCase() !== cleanDesc.toLowerCase()) {
    return `${cleanErr}: ${cleanDesc}`;
  }
  if (cleanDesc) return cleanDesc;
  if (cleanErr) return cleanErr;
  if (httpStatus) return `OIDC request failed with HTTP ${httpStatus}`;
  return 'Unknown OIDC federation error';
}

/**
 * Classifies an OIDC / OAuth2 failure by stage and error payload, returning
 * an operator-friendly diagnosis and remediation checklist.
 */
export function diagnoseOidcError(input: DiagnoseOidcErrorInput): OidcErrorDiagnosis {
  const rawError = buildRawError(input.error, input.errorDescription, input.httpStatus);
  const haystack = `${input.error ?? ''} ${input.errorDescription ?? ''}`.toLowerCase();
  const supportedAuthList =
    input.tokenEndpointAuthMethodsSupported && input.tokenEndpointAuthMethodsSupported.length > 0
      ? input.tokenEndpointAuthMethodsSupported.join(', ')
      : null;

  if (
    /invalid authentication method|unsupported_auth_method|token_endpoint_auth_method|client_secret_basic|client_secret_post|must authenticate using basic|authentication method.*endpoint/.test(
      haystack,
    )
  ) {
    return {
      code: 'token_auth_method_mismatch',
      title: 'Token Endpoint Authentication Method Mismatch',
      summary:
        'Your Identity Provider rejected JourneyTrace’s token exchange because the client is configured for a different token authentication method (commonly Basic instead of client_secret_post).',
      rawError,
      hint: 'JourneyTrace authenticates to the token endpoint using client_secret_post (credentials in the POST form body). In your IdP OAuth2 client (e.g., PingOne AIC), change Token Endpoint Authentication Method from Basic to client_secret_post.',
      checklist: [
        'Open your OAuth2 / OIDC application in your IdP (PingOne AIC, Okta, etc.).',
        'Locate "Token Endpoint Authentication Method" (often defaults to Basic / client_secret_basic).',
        'Change it to "client_secret_post" and save the OAuth2 client.',
        ...(supportedAuthList
          ? [`IdP discovery advertised supported auth methods: ${supportedAuthList}.`]
          : []),
      ],
    };
  }

  if (
    /invalid_scope|unknown scope|unsupported scope|scope.*not (allowed|authorized|valid)/.test(
      haystack,
    )
  ) {
    return {
      code: 'invalid_scope',
      title: 'Unsupported or Unauthorized OAuth2 Scope',
      summary:
        'Your Identity Provider rejected one or more scopes requested during authorization.',
      rawError,
      hint: 'Set Scopes to "openid profile email" in /settings/sso (avoid requesting non-standard scopes like "groups" unless explicitly enabled on your IdP client).',
      checklist: [
        ...(input.scopes ? [`Currently configured scopes: "${input.scopes}".`] : []),
        'Reset Scopes to "openid profile email" unless your IdP specifically exposes a custom groups scope.',
        'Alternatively, add the requested scope to your IdP OAuth2 client allowed scopes list.',
      ],
    };
  }

  if (/redirect_uri|redirection uri|invalid_redirect|callback.*mismatch/.test(haystack)) {
    return {
      code: 'redirect_uri_mismatch',
      title: 'Redirect / Callback URI Mismatch',
      summary:
        'The redirect_uri sent by JourneyTrace does not exactly match any redirect URI registered on your IdP OAuth2 client.',
      rawError,
      hint: `Register the exact callback URI (${input.redirectUri || '/api/auth/oidc/callback'}) in your IdP OAuth2 client, and verify APP_BASE_URL if running behind a reverse proxy.`,
      checklist: [
        ...(input.redirectUri
          ? [`Exact URI JourneyTrace sent: ${input.redirectUri}`]
          : ['Copy the Redirect / Callback URI shown in /settings/sso.']),
        'Paste that exact URL (matching http/https, host, port, and path) into your IdP allowed redirect URIs.',
        'If behind TLS termination or a load balancer, set APP_BASE_URL in .env.',
      ],
    };
  }

  if (
    /invalid_client|client authentication failed|bad client credentials|unknown client|unauthorized_client/.test(
      haystack,
    )
  ) {
    return {
      code: 'invalid_client',
      title: 'Client Authentication Failed (Client ID / Secret)',
      summary:
        'The Identity Provider rejected the Client ID, Client Secret, or client authorization grant configuration.',
      rawError,
      hint: 'Verify the Client ID and Client Secret in /settings/sso, and confirm Token Endpoint Authentication Method is set to client_secret_post on the IdP.',
      checklist: [
        'Re-copy the Client ID and Client Secret from your IdP application and save again in /settings/sso.',
        'Confirm Token Endpoint Authentication Method on the IdP is client_secret_post (not Basic or none).',
        'Verify the client is enabled and allowed to use Authorization Code grant.',
      ],
    };
  }

  if (/invalid_grant|code_verifier|code_challenge|pkce/.test(haystack)) {
    return {
      code: 'invalid_grant_or_pkce',
      title: 'Authorization Code or PKCE Validation Failed',
      summary:
        'The authorization code was rejected, expired, already used, or failed PKCE S256 verification.',
      rawError,
      hint: 'Retry the sign-in flow cleanly (do not refresh the callback URL), and confirm your IdP client allows PKCE S256.',
      checklist: [
        'Start a fresh login or Test SSO run rather than reloading /api/auth/oidc/callback.',
        'Verify your IdP application supports PKCE with S256.',
        'Check server clock skew between JourneyTrace and the Identity Provider.',
      ],
    };
  }

  if (/did not include an email claim|missing email/.test(haystack)) {
    return {
      code: 'missing_email_claim',
      title: 'Missing "email" Claim in ID Token & UserInfo',
      summary:
        'Authentication succeeded at the IdP, but neither the ID token nor the UserInfo endpoint returned a non-empty "email" claim.',
      rawError,
      hint: 'Ensure "email" is included in requested Scopes ("openid profile email") and mapped to the user’s mail attribute in your IdP.',
      checklist: [
        'Verify Scopes includes "email" in /settings/sso.',
        'Check your IdP OIDC claims mapping / script so the user’s email attribute is emitted in the ID token or UserInfo.',
      ],
    };
  }

  if (
    input.stage === 'id_token_verify' ||
    /nonce mismatch|unexpected "iss"|unexpected "aud"|jwks|signature/.test(haystack)
  ) {
    return {
      code: 'token_verification_failed',
      title: 'ID Token Signature or Claims Verification Failed',
      summary:
        'JourneyTrace received an ID token, but cryptographic JWKS signature, issuer, audience, or nonce verification failed.',
      rawError,
      hint: 'Verify the OIDC Discovery / Issuer URL matches the ID token "iss" claim, Client ID matches "aud", and the JWKS endpoint is reachable.',
      checklist: [
        'Run "Discover & Auto-Populate" in /settings/sso so Issuer and JWKS URI match the provider metadata.',
        'Confirm the Client ID matches the ID token audience ("aud").',
        'Ensure the JourneyTrace server/container clock is synchronized via NTP.',
      ],
    };
  }

  if (input.stage === 'role_mapping' || /not a member of an authorized/.test(haystack)) {
    const claimName = input.groupsClaim || 'groups';
    return {
      code: 'role_denied',
      title: 'Group-to-Role Mapping Denied Access',
      summary:
        'The user authenticated successfully, but matched no authorized Engineer or Support group and Fallback Role is set to Deny.',
      rawError,
      hint: `Verify your IdP emits the "${claimName}" claim with the expected group names, or adjust Fallback Role / group lists in /settings/sso.`,
      checklist: [
        `Inspect the decoded ID Token / UserInfo claims using "Test SSO & Inspect Claims" to confirm whether "${claimName}" is present.`,
        'Check whether your IdP uses a different claim name (e.g., "roles", "memberOf") or requires a custom OIDC claims script.',
        'Confirm IAM Engineer Groups / Tier-2 Support Groups match the emitted group names.',
      ],
    };
  }

  if (/access_denied|user denied|consent/.test(haystack)) {
    return {
      code: 'access_denied',
      title: 'Authorization Denied at Identity Provider',
      summary:
        'The user cancelled consent or the Identity Provider policy denied access to this application.',
      rawError,
      hint: 'Confirm the test user is assigned to the OIDC application in your IdP and approves the consent prompt.',
      checklist: [
        'Verify user/group assignment on the OIDC application in your IdP.',
        'Check IdP authentication/authorization policies or adaptive access rules.',
      ],
    };
  }

  if (
    input.stage === 'state_verify' ||
    /session expired|state verification/.test(haystack)
  ) {
    return {
      code: 'state_or_cookie_expired',
      title: 'OIDC Transaction Cookie Missing or Expired',
      summary:
        'The temporary PKCE/state cookie was missing, expired (>5 minutes), or blocked between the login redirect and callback.',
      rawError,
      hint: 'Start a fresh login, and ensure the browser accesses JourneyTrace on the same host/scheme configured for the callback (check APP_BASE_URL & COOKIE_SECURE).',
      checklist: [
        'Complete the IdP sign-in within 5 minutes of clicking Sign In / Test SSO.',
        'If running on plain HTTP localhost or behind a proxy, verify COOKIE_SECURE and APP_BASE_URL.',
        'Ensure your browser did not drop SameSite=Lax cookies during the redirect.',
      ],
    };
  }

  if (input.stage === 'discovery') {
    return {
      code: 'discovery_failed',
      title: 'OIDC Discovery Endpoint Unreachable or Invalid',
      summary:
        'JourneyTrace could not fetch or validate the /.well-known/openid-configuration document.',
      rawError,
      hint: 'Confirm the public HTTPS Issuer / Discovery URL is valid and reachable from the JourneyTrace server.',
      checklist: [
        'Test the URL with "Discover & Auto-Populate" in /settings/sso.',
        'Verify DNS, outbound firewall rules, and valid HTTPS TLS certificates.',
      ],
    };
  }

  return {
    code: 'unknown',
    title: 'OIDC Federation Error',
    summary: 'An unexpected error occurred during the OpenID Connect handshake.',
    rawError,
    hint: 'Review the raw error above and run "Test SSO & Inspect Claims" from /settings/sso to inspect the full handshake trace.',
    checklist: [
      'Confirm Issuer URL, Client ID, Client Secret, and Callback URI in /settings/sso.',
      'Ensure your IdP OAuth2 client uses Authorization Code + PKCE (S256) and client_secret_post.',
    ],
  };
}

const SENSITIVE_CLAIM_KEYS = new Set([
  'access_token',
  'refresh_token',
  'id_token',
  'client_secret',
  'password',
  'session_token',
]);

function sanitizeJsonValue(value: unknown, depth = 0): unknown {
  if (depth > 4) return '[Truncated]';
  if (value === null || value === undefined) return value;
  if (typeof value === 'boolean' || typeof value === 'number') return value;
  if (typeof value === 'string') {
    return value.length > 500 ? `${value.slice(0, 500)}… (truncated)` : value;
  }
  if (Array.isArray(value)) {
    const capped = value.slice(0, 50).map((item) => sanitizeJsonValue(item, depth + 1));
    if (value.length > 50) {
      capped.push(`… (+${value.length - 50} more)`);
    }
    return capped;
  }
  if (typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (SENSITIVE_CLAIM_KEYS.has(k.toLowerCase())) {
        continue;
      }
      out[k] = sanitizeJsonValue(v, depth + 1);
    }
    return out;
  }
  return String(value);
}

/**
 * Strips raw token/secret fields and caps deeply nested or oversized strings
 * before surfacing decoded claims in the admin inspector.
 */
export function sanitizeClaimsForInspector(
  claims: Record<string, unknown> | null | undefined,
): Record<string, unknown> | null {
  if (!claims || typeof claims !== 'object' || Array.isArray(claims)) {
    return null;
  }
  const sanitized = sanitizeJsonValue(claims, 0);
  if (!sanitized || typeof sanitized !== 'object' || Array.isArray(sanitized)) {
    return null;
  }
  return sanitized as Record<string, unknown>;
}

const STANDARD_NON_GROUP_CLAIMS = new Set([
  'sub',
  'iss',
  'aud',
  'exp',
  'iat',
  'nbf',
  'jti',
  'nonce',
  'at_hash',
  'c_hash',
  'auth_time',
  'acr',
  'amr',
  'azp',
  'sid',
  'email',
  'email_verified',
  'name',
  'given_name',
  'family_name',
  'middle_name',
  'nickname',
  'preferred_username',
  'profile',
  'picture',
  'website',
  'gender',
  'birthdate',
  'zoneinfo',
  'locale',
  'phone_number',
  'phone_number_verified',
  'updated_at',
  'address',
]);

const GROUP_LIKE_KEY_RE = /group|role|member|entitlement|perm|org/i;

function extractCandidateStringArray(value: unknown): string[] | null {
  if (Array.isArray(value)) {
    const strings = value
      .filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
      .map((item) => item.trim());
    return strings.length > 0 ? strings.slice(0, 25) : null;
  }
  // Support Keycloak-style { roles: ["..."] } nested object if key looks group/role-like
  if (value && typeof value === 'object') {
    const nestedRoles = (value as Record<string, unknown>).roles;
    if (Array.isArray(nestedRoles)) {
      const strings = nestedRoles
        .filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
        .map((item) => item.trim());
      return strings.length > 0 ? strings.slice(0, 25) : null;
    }
  }
  return null;
}

/**
 * Finds other claims in the ID Token or UserInfo response that appear to carry
 * groups or roles when the configured claim name is missing or unmatched.
 */
export function findCandidateGroupClaims(
  idTokenClaims: Record<string, unknown> | null,
  userInfoClaims: Record<string, unknown> | null,
  configuredGroupsClaim: string,
): CandidateGroupClaim[] {
  const candidates: CandidateGroupClaim[] = [];
  const seen = new Set<string>();

  const scanSource = (claims: Record<string, unknown> | null, source: 'id_token' | 'userinfo') => {
    if (!claims) return;
    for (const [key, value] of Object.entries(claims)) {
      if (candidates.length >= 10) break;
      if (key === configuredGroupsClaim || STANDARD_NON_GROUP_CLAIMS.has(key.toLowerCase())) {
        continue;
      }
      const dedupKey = `${source}:${key}`;
      if (seen.has(dedupKey)) continue;

      const arrValues = extractCandidateStringArray(value);
      if (arrValues) {
        seen.add(dedupKey);
        candidates.push({ claimName: key, source, values: arrValues });
        continue;
      }

      if (GROUP_LIKE_KEY_RE.test(key) && typeof value === 'string' && value.trim()) {
        const splitVals = value
          .split(',')
          .map((v) => v.trim())
          .filter(Boolean)
          .slice(0, 25);
        if (splitVals.length > 0) {
          seen.add(dedupKey);
          candidates.push({ claimName: key, source, values: splitVals });
        }
      }
    }
  };

  scanSource(idTokenClaims, 'id_token');
  scanSource(userInfoClaims, 'userinfo');
  return candidates;
}

export function analyzeOidcRoleMapping(params: {
  idTokenClaims: Record<string, unknown> | null;
  userInfoClaims: Record<string, unknown> | null;
  config: {
    groupsClaim: string;
    engineerGroups: string[];
    supportGroups: string[];
    defaultRole: UserRole | 'deny';
  };
}): OidcRoleMappingAnalysis {
  const claimName = params.config.groupsClaim.trim() || 'groups';
  const hasInIdToken = Boolean(
    params.idTokenClaims && Object.prototype.hasOwnProperty.call(params.idTokenClaims, claimName),
  );
  const hasInUserInfo = Boolean(
    params.userInfoClaims && Object.prototype.hasOwnProperty.call(params.userInfoClaims, claimName),
  );

  const groupsClaimFoundIn: OidcRoleMappingAnalysis['groupsClaimFoundIn'] =
    hasInIdToken && hasInUserInfo
      ? 'both'
      : hasInIdToken
        ? 'id_token'
        : hasInUserInfo
          ? 'userinfo'
          : 'none';

  const idTokenGroups = params.idTokenClaims
    ? extractGroupsFromClaims(params.idTokenClaims, claimName)
    : [];
  const userInfoGroups = params.userInfoClaims
    ? extractGroupsFromClaims(params.userInfoClaims, claimName)
    : [];
  const effectiveGroups = idTokenGroups.length > 0 ? idTokenGroups : userInfoGroups;

  const normalizedSet = new Map<string, string>();
  for (const g of effectiveGroups) {
    const low = g.trim().toLowerCase();
    if (low && !normalizedSet.has(low)) {
      normalizedSet.set(low, g);
    }
  }

  let matchedGroup: string | null = null;
  let matchedRule: OidcRoleMappingAnalysis['matchedRule'];
  let resolvedRole: UserRole | null;

  const matchedEng = params.config.engineerGroups.find((g) =>
    normalizedSet.has(g.trim().toLowerCase()),
  );
  const matchedSup = params.config.supportGroups.find((g) =>
    normalizedSet.has(g.trim().toLowerCase()),
  );

  if (matchedEng) {
    matchedRule = 'engineer_group';
    matchedGroup = normalizedSet.get(matchedEng.trim().toLowerCase()) ?? matchedEng;
    resolvedRole = 'iam_engineer';
  } else if (matchedSup) {
    matchedRule = 'support_group';
    matchedGroup = normalizedSet.get(matchedSup.trim().toLowerCase()) ?? matchedSup;
    resolvedRole = 'tier2_support';
  } else if (params.config.defaultRole === 'deny') {
    matchedRule = 'denied';
    resolvedRole = null;
  } else {
    matchedRule = 'fallback_role';
    resolvedRole = params.config.defaultRole;
  }

  const usedFallback = matchedRule === 'fallback_role' || matchedRule === 'denied';
  const candidateGroupClaims = findCandidateGroupClaims(
    params.idTokenClaims,
    params.userInfoClaims,
    claimName,
  );

  let warning: string | null = null;
  if (groupsClaimFoundIn === 'none') {
    const candidateNote =
      candidateGroupClaims.length > 0
        ? ` Candidate group/role claim(s) detected: ${candidateGroupClaims
            .map((c) => `"${c.claimName}"`)
            .join(', ')}.`
        : '';
    if (matchedRule === 'fallback_role' && resolvedRole) {
      warning = `No "${claimName}" claim was present in the ID Token or UserInfo response — access only succeeded via Fallback Role (${resolvedRole}). Configure your IdP to emit "${claimName}" (or switch Groups Claim Name) before relying on group-based RBAC.${candidateNote}`;
    } else {
      warning = `No "${claimName}" claim was present in the ID Token or UserInfo response, so login was denied because Fallback Role is set to Deny.${candidateNote}`;
    }
  } else if (effectiveGroups.length === 0) {
    if (matchedRule === 'fallback_role' && resolvedRole) {
      warning = `The "${claimName}" claim was present in ${groupsClaimFoundIn}, but contained 0 group values — access fell back to Fallback Role (${resolvedRole}).`;
    } else {
      warning = `The "${claimName}" claim was present in ${groupsClaimFoundIn}, but contained 0 group values — login was denied.`;
    }
  } else if (usedFallback) {
    if (
      params.config.engineerGroups.length === 0 &&
      params.config.supportGroups.length === 0
    ) {
      warning = `The "${claimName}" claim returned ${effectiveGroups.length} group(s), but IAM Engineer Groups and Tier-2 Support Groups are both empty — using Fallback Role (${params.config.defaultRole}).`;
    } else {
      warning = `None of the user's ${effectiveGroups.length} group(s) in "${claimName}" matched your configured Engineer or Support groups — using Fallback Role (${params.config.defaultRole}).`;
    }
  }

  return {
    configuredGroupsClaim: claimName,
    groupsClaimFoundIn,
    idTokenGroups,
    userInfoGroups,
    effectiveGroups,
    candidateGroupClaims,
    configuredEngineerGroups: params.config.engineerGroups,
    configuredSupportGroups: params.config.supportGroups,
    fallbackRole: params.config.defaultRole,
    matchedRule,
    matchedGroup,
    resolvedRole,
    usedFallback,
    warning,
  };
}

// ---------------------------------------------------------------------------
// Ephemeral In-Memory Diagnostic Store (attached to globalThis, never persisted)
// ---------------------------------------------------------------------------

const TEST_REPORT_TTL_MS = 5 * 60_000;
const LAST_ERROR_TTL_MS = 15 * 60_000;
const MAX_TEST_REPORTS = 25;

interface StoredTestReportEntry {
  actorId: string;
  report: OidcDiagnosticReport;
  expiresAtMs: number;
}

interface StoredLastErrorEntry {
  report: OidcDiagnosticReport;
  expiresAtMs: number;
}

const globalForDiagnostics = globalThis as typeof globalThis & {
  __journeytraceOidcTestReports?: Map<string, StoredTestReportEntry>;
  __journeytraceOidcLastError?: StoredLastErrorEntry | null;
};

function getTestReportsMap(): Map<string, StoredTestReportEntry> {
  if (!globalForDiagnostics.__journeytraceOidcTestReports) {
    globalForDiagnostics.__journeytraceOidcTestReports = new Map();
  }
  return globalForDiagnostics.__journeytraceOidcTestReports;
}

function pruneExpiredTestReports(nowMs = Date.now()) {
  const map = getTestReportsMap();
  for (const [id, entry] of map.entries()) {
    if (entry.expiresAtMs <= nowMs) {
      map.delete(id);
    }
  }
  while (map.size > MAX_TEST_REPORTS) {
    const oldestKey = map.keys().next().value;
    if (!oldestKey) break;
    map.delete(oldestKey);
  }
}

export function createDiagnosticReportId(): string {
  return crypto.randomBytes(12).toString('base64url');
}

export function saveOidcTestReport(actorId: string, report: OidcDiagnosticReport): void {
  const now = Date.now();
  const map = getTestReportsMap();
  map.set(report.id, {
    actorId,
    report,
    expiresAtMs: now + TEST_REPORT_TTL_MS,
  });
  pruneExpiredTestReports(now);
}

export function getOidcTestReport(id: string, actorId: string): OidcDiagnosticReport | null {
  const cleanId = id?.trim();
  if (!cleanId) return null;
  pruneExpiredTestReports();
  const entry = getTestReportsMap().get(cleanId);
  if (!entry || entry.actorId !== actorId) {
    return null;
  }
  return entry.report;
}

export function deleteOidcTestReport(id: string, actorId: string): void {
  const cleanId = id?.trim();
  if (!cleanId) return;
  const map = getTestReportsMap();
  const entry = map.get(cleanId);
  if (entry && entry.actorId === actorId) {
    map.delete(cleanId);
  }
}

export function saveLastOidcLoginError(report: OidcDiagnosticReport): void {
  globalForDiagnostics.__journeytraceOidcLastError = {
    report,
    expiresAtMs: Date.now() + LAST_ERROR_TTL_MS,
  };
}

export function getLastOidcLoginError(): OidcDiagnosticReport | null {
  const entry = globalForDiagnostics.__journeytraceOidcLastError;
  if (!entry) return null;
  if (entry.expiresAtMs <= Date.now()) {
    globalForDiagnostics.__journeytraceOidcLastError = null;
    return null;
  }
  return entry.report;
}

export function clearLastOidcLoginError(): void {
  globalForDiagnostics.__journeytraceOidcLastError = null;
}
