import { HttpRequestError } from '@/lib/auth/rbac';
import { validateTenantFqdn } from '@/lib/security/ssrf';
import {
  assertTenantActiveForLiveCall,
  type TenantWithSecrets,
} from '@/lib/tenants/repository';
import { AicApiError, AicTenantAsleepError, assertSafePathSegment } from './errors';

export const DEFAULT_AIC_TIMEOUT_MS = 15_000;

const ASLEEP_HTTP_STATUSES = new Set([502, 503, 504]);

const ASLEEP_NETWORK_CODES = new Set([
  'ETIMEDOUT',
  'ECONNREFUSED',
  'ECONNRESET',
  'EHOSTUNREACH',
  'ENETUNREACH',
  'EAI_AGAIN',
  'ENOTFOUND',
  'UND_ERR_CONNECT_TIMEOUT',
  'UND_ERR_HEADERS_TIMEOUT',
  'UND_ERR_BODY_TIMEOUT',
  'UND_ERR_SOCKET',
]);

/** Returns the canonical ForgeRock AM realm REST path prefix for a tenant realm. */
export function amRealmBasePath(realm: string): string {
  const clean = assertSafePathSegment(realm, 'Tenant realm', 'INVALID_REALM');
  if (clean === 'root') {
    return '/am/json/realms/root';
  }
  return `/am/json/realms/root/realms/${encodeURIComponent(clean)}`;
}

function getErrorCode(err: unknown): string | undefined {
  if (!err || typeof err !== 'object') {
    return undefined;
  }
  const record = err as { code?: unknown; cause?: unknown };
  if (typeof record.code === 'string') {
    return record.code;
  }
  if (record.cause && typeof record.cause === 'object') {
    const causeCode = (record.cause as { code?: unknown }).code;
    if (typeof causeCode === 'string') {
      return causeCode;
    }
  }
  return undefined;
}

function isRedirectDisallowedError(err: unknown): boolean {
  if (!err || typeof err !== 'object') {
    return false;
  }
  const msg = err instanceof Error ? err.message.toLowerCase() : '';
  const cause = (err as { cause?: unknown }).cause;
  const causeMsg = cause instanceof Error ? cause.message.toLowerCase() : '';
  return msg.includes('redirect') || causeMsg.includes('redirect');
}

function isTimeoutOrConnectionFailure(err: unknown): boolean {
  if (!err || typeof err !== 'object') {
    return false;
  }
  const name = (err as { name?: unknown }).name;
  if (name === 'AbortError' || name === 'TimeoutError') {
    return true;
  }
  if (err instanceof TypeError) {
    return true;
  }
  const code = getErrorCode(err);
  if (code && ASLEEP_NETWORK_CODES.has(code)) {
    return true;
  }
  return false;
}

function extractSafeErrorMessage(status: number, bodyText: string): string {
  const trimmed = bodyText.trim();
  if (trimmed.startsWith('{')) {
    try {
      const parsed = JSON.parse(trimmed) as Record<string, unknown>;
      const candidate =
        (typeof parsed.error_description === 'string' && parsed.error_description) ||
        (typeof parsed.message === 'string' && parsed.message) ||
        (typeof parsed.error === 'string' && parsed.error);
      if (candidate) {
        return `PingOne AIC error (HTTP ${status}): ${candidate.slice(0, 240)}`;
      }
    } catch {
      // Fall through to generic status message
    }
  }
  return `PingOne AIC returned HTTP ${status}`;
}

function buildTargetUrl(origin: string, path: string): string {
  if (typeof path !== 'string' || path.trim().length === 0) {
    throw new HttpRequestError(400, 'AIC request path is required', 'INVALID_AIC_PATH');
  }
  const trimmed = path.trim();
  if (trimmed.includes('://') || trimmed.startsWith('//') || trimmed.includes('\\')) {
    throw new HttpRequestError(400, 'Invalid AIC request path', 'INVALID_AIC_PATH');
  }

  const normalizedPath = trimmed.startsWith('/') ? trimmed : `/${trimmed}`;
  const pathOnly = normalizedPath.split(/[?#]/, 1)[0];
  for (const rawSegment of pathOnly.split('/')) {
    let decodedSegment: string;
    try {
      decodedSegment = decodeURIComponent(rawSegment);
    } catch {
      throw new AicApiError(400, 'Invalid AIC target path', 'AIC_INVALID_PATH');
    }
    const trimmedRaw = rawSegment.trim();
    const trimmedDecoded = decodedSegment.trim();
    if (
      trimmedRaw === '.' ||
      trimmedRaw === '..' ||
      trimmedDecoded === '.' ||
      trimmedDecoded === '..'
    ) {
      throw new AicApiError(400, 'Invalid AIC target path', 'AIC_INVALID_PATH');
    }
  }

  let url: URL;
  try {
    url = new URL(normalizedPath, origin);
  } catch {
    throw new HttpRequestError(400, 'Malformed AIC request path', 'INVALID_AIC_PATH');
  }

  if (url.origin !== origin) {
    throw new HttpRequestError(400, 'AIC request path must stay within tenant origin', 'INVALID_AIC_PATH');
  }

  return url.toString();
}

/**
 * Performs an SSRF-validated, timeout-bounded, redirect-disallowed HTTP request
 * against a PingOne AIC tenant, mapping sleeping-tenant statuses and timeouts to
 * `AicTenantAsleepError` and all other non-OK statuses to `AicApiError`.
 */
export async function aicFetch(
  tenant: TenantWithSecrets,
  path: string,
  init?: RequestInit & { timeoutMs?: number },
): Promise<Response> {
  assertTenantActiveForLiveCall(tenant);

  let origin: string;
  try {
    const validated = await validateTenantFqdn(tenant.fqdn);
    origin = validated.origin;
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Invalid tenant FQDN';
    throw new HttpRequestError(400, message, 'INVALID_TENANT_FQDN');
  }

  const targetUrl = buildTargetUrl(origin, path);
  const { timeoutMs = DEFAULT_AIC_TIMEOUT_MS, headers: initHeaders, signal: initSignal, ...rest } =
    init ?? {};

  const headers = new Headers(initHeaders);
  if (!headers.has('accept')) {
    headers.set('accept', 'application/json');
  }

  const timeoutSignal = AbortSignal.timeout(timeoutMs);
  const signal = initSignal ? AbortSignal.any([initSignal, timeoutSignal]) : timeoutSignal;

  let response: Response;
  try {
    response = await fetch(targetUrl, {
      ...rest,
      headers,
      redirect: 'error',
      signal,
    });
  } catch (err) {
    if (isRedirectDisallowedError(err)) {
      throw new AicApiError(
        502,
        'PingOne AIC attempted a disallowed HTTP redirect',
        'AIC_REDIRECT_DISALLOWED',
      );
    }
    if (isTimeoutOrConnectionFailure(err)) {
      throw new AicTenantAsleepError(undefined, {
        httpStatus: null,
        fqdn: tenant.fqdn,
        cause: err,
      });
    }
    throw err;
  }

  if (ASLEEP_HTTP_STATUSES.has(response.status)) {
    void response.body?.cancel?.().catch(() => {});
    throw new AicTenantAsleepError(undefined, {
      httpStatus: response.status,
      fqdn: tenant.fqdn,
    });
  }

  if (!response.ok) {
    let bodyText = '';
    try {
      bodyText = await response.text();
    } catch {
      bodyText = '';
    }
    const code =
      response.status === 401 || response.status === 403 ? 'AIC_AUTH_ERROR' : 'AIC_API_ERROR';
    throw new AicApiError(
      response.status,
      extractSafeErrorMessage(response.status, bodyText),
      code,
      bodyText.slice(0, 500),
    );
  }

  return response;
}
