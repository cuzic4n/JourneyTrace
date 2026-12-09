import { resolveAppOrigin } from '@/lib/auth/oidc';

const MUTATING_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

export type CsrfCheckResult =
  | { ok: true }
  | { ok: false; reason: string };

/**
 * Defense-in-depth CSRF origin verification for state-changing API requests.
 * Blocks requests marked `Sec-Fetch-Site: cross-site` and rejects mismatched
 * `Origin` headers on POST/PUT/PATCH/DELETE while permitting same-origin requests
 * and non-browser API calls that omit browser Origin/Sec-Fetch-Site headers.
 */
export function checkApiCsrfOrigin(request: Request): CsrfCheckResult {
  if (!MUTATING_METHODS.has(request.method.toUpperCase())) {
    return { ok: true };
  }

  const fetchSite = request.headers.get('sec-fetch-site')?.trim().toLowerCase();
  if (fetchSite === 'cross-site') {
    return {
      ok: false,
      reason: 'Cross-site requests are not permitted for state-changing endpoints.',
    };
  }

  const rawOrigin = request.headers.get('origin')?.trim();
  if (!rawOrigin) {
    return { ok: true };
  }

  if (rawOrigin.toLowerCase() === 'null') {
    return { ok: false, reason: 'Opaque "null" Origin header is not permitted.' };
  }

  let suppliedOrigin: string;
  try {
    suppliedOrigin = new URL(rawOrigin).origin;
  } catch {
    return { ok: false, reason: 'Malformed Origin header.' };
  }

  const allowedOrigins = new Set<string>([resolveAppOrigin(request)]);
  try {
    allowedOrigins.add(new URL(request.url).origin);
  } catch {
    // Ignore unparseable request.url fallback
  }

  if (!allowedOrigins.has(suppliedOrigin)) {
    return {
      ok: false,
      reason: `Origin ${suppliedOrigin} does not match expected application origin.`,
    };
  }

  return { ok: true };
}
