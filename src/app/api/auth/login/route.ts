import { NextResponse } from 'next/server';
import { eq } from 'drizzle-orm';
import { z } from 'zod';
import { getDb } from '@/db';
import { users } from '@/db/schema';
import { recordAuditLog } from '@/lib/audit';
import { burnDummyPasswordCheck, verifyPassword } from '@/lib/auth/password';
import { HttpAuthError, handleRouteError } from '@/lib/auth/rbac';
import { attachSessionCookie, createSession } from '@/lib/auth/session';
import {
  checkRateLimit,
  clearRateLimitKey,
  extractClientIp,
} from '@/lib/security/rate-limit';

const LOGIN_WINDOW_MS = 5 * 60_000;

const loginSchema = z.object({
  email: z.string().trim().email('Please enter a valid email address'),
  password: z.string().min(1, 'Password is required').max(128, 'Password is too long'),
});

export async function POST(request: Request) {
  try {
    const clientIp = extractClientIp(request);
    const ipLimit = checkRateLimit({
      key: `login-ip:${clientIp}`,
      limit: 30,
      windowMs: LOGIN_WINDOW_MS,
    });
    if (!ipLimit.allowed) {
      return NextResponse.json(
        {
          error: 'Too many login attempts. Please try again shortly.',
          code: 'RATE_LIMITED',
        },
        {
          status: 429,
          headers: { 'Retry-After': String(ipLimit.retryAfterSec) },
        },
      );
    }

    const body = await request.json();
    const parsed = loginSchema.parse(body);
    const normalizedEmail = parsed.email.toLowerCase();

    const acctKey = `login-acct:${clientIp}:${normalizedEmail}`;
    const acctLimit = checkRateLimit({
      key: acctKey,
      limit: 10,
      windowMs: LOGIN_WINDOW_MS,
    });
    if (!acctLimit.allowed) {
      return NextResponse.json(
        {
          error: 'Too many failed login attempts for this account. Please wait and retry.',
          code: 'RATE_LIMITED',
        },
        {
          status: 429,
          headers: { 'Retry-After': String(acctLimit.retryAfterSec) },
        },
      );
    }

    const db = getDb();
    const rows = await db.select().from(users).where(eq(users.email, normalizedEmail));
    const userRow = rows[0];

    if (!userRow) {
      await burnDummyPasswordCheck(parsed.password);
      throw new HttpAuthError(401, 'Invalid email or password', 'INVALID_CREDENTIALS');
    }

    const valid = await verifyPassword(parsed.password, userRow.passwordHash);
    if (!valid) {
      throw new HttpAuthError(401, 'Invalid email or password', 'INVALID_CREDENTIALS');
    }

    clearRateLimitKey(acctKey);

    const sessionUser = {
      id: userRow.id,
      email: userRow.email,
      name: userRow.name,
      role: userRow.role,
    };

    const session = await createSession(userRow.id);
    await recordAuditLog({
      actor: sessionUser,
      action: 'auth.login',
      targetIdentifier: sessionUser.email,
    });

    const response = NextResponse.json({ user: sessionUser }, { status: 200 });
    attachSessionCookie(response, session.token, request);
    return response;
  } catch (err) {
    return handleRouteError(err);
  }
}
