import { NextResponse } from 'next/server';
import { HttpRequestError, handleRouteError } from '@/lib/auth/rbac';

export const DEFAULT_TENANT_ASLEEP_MESSAGE =
  'Tenant appears asleep or warming up (~20 min after spin-up)';

export interface AicTenantAsleepOptions {
  httpStatus?: number | null;
  fqdn?: string;
  cause?: unknown;
}

/**
 * Thrown when a PingOne AIC dev tenant is hibernating or warming up
 * (HTTP 502/503/504, request timeout, or TCP connection failure).
 */
export class AicTenantAsleepError extends Error {
  readonly code = 'TENANT_ASLEEP' as const;
  readonly httpStatus: number | null;
  readonly fqdn?: string;

  constructor(message = DEFAULT_TENANT_ASLEEP_MESSAGE, opts?: AicTenantAsleepOptions) {
    super(message, opts?.cause !== undefined ? { cause: opts.cause } : undefined);
    this.name = 'AicTenantAsleepError';
    this.httpStatus = opts?.httpStatus ?? null;
    this.fqdn = opts?.fqdn;
  }
}

/**
 * Thrown when PingOne AIC returns a non-OK HTTP status other than sleeping-tenant
 * gateway/timeout codes (e.g., 400, 401, 403, 404, 500).
 */
export class AicApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly responseBody?: string;

  constructor(status: number, message: string, code = 'AIC_API_ERROR', responseBody?: string) {
    super(message);
    this.name = 'AicApiError';
    this.status = status;
    this.code = code;
    this.responseBody = responseBody;
  }
}

/**
 * Validates that a dynamic identifier intended for a single AIC REST path segment
 * is non-empty and cannot traverse or inject path/query/fragment delimiters.
 */
export function assertSafePathSegment(
  value: string,
  label = 'Path parameter',
  code = 'INVALID_PATH_SEGMENT',
): string {
  if (typeof value !== 'string') {
    throw new HttpRequestError(400, `${label} is required`, code);
  }
  const trimmed = value.trim();
  if (!trimmed) {
    throw new HttpRequestError(400, `${label} is required`, code);
  }
  if (
    trimmed === '.' ||
    trimmed === '..' ||
    trimmed.includes('/') ||
    trimmed.includes('\\') ||
    trimmed.includes('?') ||
    trimmed.includes('#')
  ) {
    throw new HttpRequestError(400, `Invalid ${label.toLowerCase()}`, code);
  }
  return trimmed;
}

/**
 * URI-decodes, trims, and validates a Next.js route parameter as a single safe
 * path segment, throwing `HttpRequestError(400)` on malformed or traversal inputs.
 */
export function decodeRouteParam(value: string): string {
  const rawTrimmed = assertSafePathSegment(value, 'Route parameter', 'INVALID_ROUTE_PARAM');
  let decoded: string;
  try {
    decoded = decodeURIComponent(rawTrimmed);
  } catch {
    throw new HttpRequestError(400, 'Malformed route parameter', 'INVALID_ROUTE_PARAM');
  }
  return assertSafePathSegment(decoded, 'Route parameter', 'INVALID_ROUTE_PARAM');
}

/**
 * Converts AIC sleeping-tenant errors, upstream AIC API errors, and standard route errors
 * into sanitized JSON `NextResponse` responses.
 */
export function handleAicRouteError(err: unknown): NextResponse {
  if (err instanceof AicTenantAsleepError) {
    return NextResponse.json(
      {
        error: err.message,
        code: 'TENANT_ASLEEP',
        httpStatus: err.httpStatus,
      },
      { status: 503 },
    );
  }

  if (err instanceof AicApiError) {
    const status = err.status === 404 ? 404 : err.status === 400 ? 400 : 502;
    return NextResponse.json(
      {
        error: err.message,
        code: err.code,
        upstreamStatus: err.status,
      },
      { status },
    );
  }

  return handleRouteError(err);
}
