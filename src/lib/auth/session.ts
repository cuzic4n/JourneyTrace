import crypto from 'node:crypto';
import { cookies } from 'next/headers';
import type { NextResponse } from 'next/server';
import { and, eq, sql } from 'drizzle-orm';
import { getDb, type Database } from '@/db';
import { sessions, users, type UserRole } from '@/db/schema';

export const SESSION_COOKIE_NAME = 'journeytrace_session';
export const SESSION_TTL_SECONDS = 7 * 24 * 60 * 60;
export const SESSION_TTL_MS = SESSION_TTL_SECONDS * 1000;

export interface SessionUser {
  id: string;
  email: string;
  name: string;
  role: UserRole;
}

export type DbExecutor = Pick<Database, 'select' | 'insert' | 'update' | 'delete'>;

/** Generates a 256-bit opaque random session token. */
export function generateSessionToken(): string {
  return crypto.randomBytes(32).toString('base64url');
}

/** Computes the SHA-256 hex digest stored as `sessions.id`. */
export function hashSessionToken(token: string): string {
  return crypto.createHash('sha256').update(token, 'utf8').digest('hex');
}

/**
 * Determines whether the `Secure` attribute should be set on session cookies.
 * Honors explicit `COOKIE_SECURE=true|false`, otherwise inspects HTTPS protocol/proxy headers.
 */
export function isSecureCookieEnabled(request?: Request): boolean {
  const override = process.env.COOKIE_SECURE?.trim().toLowerCase();
  if (override === 'true') {
    return true;
  }
  if (override === 'false') {
    return false;
  }

  if (request) {
    const forwardedProto = request.headers
      .get('x-forwarded-proto')
      ?.split(',')[0]
      ?.trim()
      .toLowerCase();
    if (forwardedProto === 'https') {
      return true;
    }
    try {
      return new URL(request.url).protocol === 'https:';
    } catch {
      return false;
    }
  }

  return process.env.NODE_ENV === 'production';
}

/** Creates a 7-day Postgres session row storing only the SHA-256 hash of the token. */
export async function createSession(
  userId: string,
  executor?: DbExecutor,
): Promise<{ token: string; sessionId: string; expiresAt: Date }> {
  const db = executor ?? getDb();
  const token = generateSessionToken();
  const sessionId = hashSessionToken(token);
  const expiresAt = new Date(Date.now() + SESSION_TTL_MS);

  await db.insert(sessions).values({
    id: sessionId,
    userId,
    expiresAt,
  });

  return { token, sessionId, expiresAt };
}

/** Resolves an active non-expired session token to its `SessionUser`. */
export async function getSessionFromToken(
  token: string,
  executor?: DbExecutor,
): Promise<SessionUser | null> {
  if (!token || typeof token !== 'string') {
    return null;
  }

  const db = executor ?? getDb();
  const sessionId = hashSessionToken(token);

  const rows = await db
    .select({
      id: users.id,
      email: users.email,
      name: users.name,
      role: users.role,
      expiresAt: sessions.expiresAt,
    })
    .from(sessions)
    .innerJoin(users, eq(sessions.userId, users.id))
    .where(and(eq(sessions.id, sessionId), sql`${sessions.expiresAt} > NOW()`));

  const row = rows[0];
  if (!row || row.expiresAt.getTime() <= Date.now()) {
    return null;
  }

  return {
    id: row.id,
    email: row.email,
    name: row.name,
    role: row.role,
  };
}

/** Reads the `journeytrace_session` cookie from the incoming Next.js request and validates it. */
export async function getCurrentSessionUser(executor?: DbExecutor): Promise<SessionUser | null> {
  const cookieStore = await cookies();
  const token = cookieStore.get(SESSION_COOKIE_NAME)?.value;
  if (!token) {
    return null;
  }
  return getSessionFromToken(token, executor);
}

/** Deletes a session row matching the supplied cookie token. */
export async function deleteSessionByToken(
  token: string,
  executor?: DbExecutor,
): Promise<void> {
  if (!token || typeof token !== 'string') {
    return;
  }
  const db = executor ?? getDb();
  await db.delete(sessions).where(eq(sessions.id, hashSessionToken(token)));
}

/** Attaches the HttpOnly, SameSite=Lax session cookie to a `NextResponse`. */
export function attachSessionCookie(
  response: NextResponse,
  token: string,
  request?: Request,
): void {
  response.cookies.set(SESSION_COOKIE_NAME, token, {
    httpOnly: true,
    sameSite: 'lax',
    path: '/',
    maxAge: SESSION_TTL_SECONDS,
    secure: isSecureCookieEnabled(request),
  });
}

/** Clears the session cookie from a `NextResponse`. */
export function clearSessionCookie(response: NextResponse, request?: Request): void {
  response.cookies.set(SESSION_COOKIE_NAME, '', {
    httpOnly: true,
    sameSite: 'lax',
    path: '/',
    maxAge: 0,
    secure: isSecureCookieEnabled(request),
  });
}
