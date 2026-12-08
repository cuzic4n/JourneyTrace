import { NextResponse } from 'next/server';
import { eq } from 'drizzle-orm';
import { z } from 'zod';
import { getDb } from '@/db';
import { users } from '@/db/schema';
import { recordAuditLog } from '@/lib/audit';
import { burnDummyPasswordCheck, verifyPassword } from '@/lib/auth/password';
import { HttpAuthError, handleRouteError } from '@/lib/auth/rbac';
import { attachSessionCookie, createSession } from '@/lib/auth/session';

const loginSchema = z.object({
  email: z.string().trim().email('Please enter a valid email address'),
  password: z.string().min(1, 'Password is required').max(128, 'Password is too long'),
});

export async function POST(request: Request) {
  try {
    const body = await request.json();
    const parsed = loginSchema.parse(body);
    const normalizedEmail = parsed.email.toLowerCase();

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
