import { NextResponse } from 'next/server';
import { ZodError } from 'zod';
import type { UserRole } from '@/db/schema';
import { getCurrentSessionUser, type SessionUser } from './session';

export type { SessionUser };

export class HttpAuthError extends Error {
  readonly status: 401 | 403;
  readonly code: string;

  constructor(status: 401 | 403, message: string, code?: string) {
    super(message);
    this.name = 'HttpAuthError';
    this.status = status;
    this.code = code ?? (status === 401 ? 'UNAUTHORIZED' : 'FORBIDDEN');
  }
}

export class HttpRequestError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(status: number, message: string, code = 'BAD_REQUEST') {
    super(message);
    this.name = 'HttpRequestError';
    this.status = status;
    this.code = code;
  }
}

/** Requires a valid authenticated session cookie, throwing `HttpAuthError(401)` otherwise. */
export async function requireSession(): Promise<SessionUser> {
  const user = await getCurrentSessionUser();
  if (!user) {
    throw new HttpAuthError(401, 'Authentication required', 'UNAUTHORIZED');
  }
  return user;
}

/** Requires an authenticated session whose role is included in `roles`, throwing `403` otherwise. */
export async function requireRole(
  roles: UserRole[],
  currentUser?: SessionUser,
): Promise<SessionUser> {
  const user = currentUser ?? (await requireSession());
  if (!roles.includes(user.role)) {
    throw new HttpAuthError(403, 'Insufficient permissions for this action', 'FORBIDDEN');
  }
  return user;
}

/** Returns true only when the caller is permitted to view script source code and raw debug payloads. */
export function canViewSensitiveDetails(role: UserRole): boolean {
  return role === 'iam_engineer';
}

/** Returns true only when the caller is permitted to manage AIC tenants and user invites. */
export function canManageTenants(role: UserRole): boolean {
  return role === 'iam_engineer';
}

/** Converts auth, validation, and unexpected errors into sanitized JSON `NextResponse` values. */
export function handleRouteError(err: unknown): NextResponse {
  if (err instanceof HttpAuthError) {
    return NextResponse.json({ error: err.message, code: err.code }, { status: err.status });
  }

  if (err instanceof HttpRequestError) {
    return NextResponse.json({ error: err.message, code: err.code }, { status: err.status });
  }

  if (err instanceof ZodError) {
    return NextResponse.json(
      {
        error: err.issues[0]?.message ?? 'Invalid request payload',
        code: 'VALIDATION_ERROR',
        issues: err.issues.map((issue) => ({
          path: issue.path.join('.'),
          message: issue.message,
        })),
      },
      { status: 400 },
    );
  }

  if (err instanceof SyntaxError) {
    return NextResponse.json(
      { error: 'Malformed JSON request body', code: 'INVALID_JSON' },
      { status: 400 },
    );
  }

  console.error('Unhandled API route error:', err);
  return NextResponse.json(
    { error: 'Internal server error', code: 'INTERNAL_ERROR' },
    { status: 500 },
  );
}
