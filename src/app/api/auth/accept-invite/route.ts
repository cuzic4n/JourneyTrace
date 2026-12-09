import { NextResponse } from 'next/server';
import { z } from 'zod';
import { recordAuditLog } from '@/lib/audit';
import { acceptInvite } from '@/lib/auth/invites';
import { handleRouteError } from '@/lib/auth/rbac';
import { attachSessionCookie } from '@/lib/auth/session';
import { checkRateLimit, extractClientIp } from '@/lib/security/rate-limit';

const INVITE_WINDOW_MS = 15 * 60_000;

const acceptInviteSchema = z.object({
  token: z.string().trim().min(1, 'Invite token is required'),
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
      key: `accept-invite:${clientIp}`,
      limit: 10,
      windowMs: INVITE_WINDOW_MS,
    });
    if (!limit.allowed) {
      return NextResponse.json(
        {
          error: 'Too many invite acceptance attempts. Please try again later.',
          code: 'RATE_LIMITED',
        },
        {
          status: 429,
          headers: { 'Retry-After': String(limit.retryAfterSec) },
        },
      );
    }

    const body = await request.json();
    const parsed = acceptInviteSchema.parse(body);

    const { user, session } = await acceptInvite(parsed);
    await recordAuditLog({
      actor: user,
      action: 'auth.invite.accept',
      targetIdentifier: user.email,
    });

    const response = NextResponse.json({ user }, { status: 201 });
    attachSessionCookie(response, session.token, request);
    return response;
  } catch (err) {
    return handleRouteError(err);
  }
}
