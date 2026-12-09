import { NextResponse } from 'next/server';
import { z } from 'zod';
import { recordAuditLog } from '@/lib/audit';
import { bootstrapAdmin } from '@/lib/auth/bootstrap';
import { handleRouteError } from '@/lib/auth/rbac';
import { attachSessionCookie } from '@/lib/auth/session';
import { checkRateLimit, extractClientIp } from '@/lib/security/rate-limit';

const BOOTSTRAP_WINDOW_MS = 15 * 60_000;

const bootstrapSchema = z.object({
  email: z.string().trim().email('Please enter a valid email address'),
  name: z.string().trim().min(1, 'Name is required').max(120, 'Name is too long'),
  password: z
    .string()
    .min(8, 'Password must be at least 8 characters')
    .max(128, 'Password must be at most 128 characters'),
});

export async function POST(request: Request) {
  try {
    const clientIp = extractClientIp(request);
    const limit = checkRateLimit({
      key: `bootstrap:${clientIp}`,
      limit: 10,
      windowMs: BOOTSTRAP_WINDOW_MS,
    });
    if (!limit.allowed) {
      return NextResponse.json(
        {
          error: 'Too many bootstrap attempts. Please try again later.',
          code: 'RATE_LIMITED',
        },
        {
          status: 429,
          headers: { 'Retry-After': String(limit.retryAfterSec) },
        },
      );
    }

    const body = await request.json();
    const parsed = bootstrapSchema.parse(body);

    const { user, session } = await bootstrapAdmin(parsed);
    await recordAuditLog({
      actor: user,
      action: 'auth.bootstrap',
      targetIdentifier: user.email,
    });

    const response = NextResponse.json({ user }, { status: 201 });
    attachSessionCookie(response, session.token, request);
    return response;
  } catch (err) {
    return handleRouteError(err);
  }
}
