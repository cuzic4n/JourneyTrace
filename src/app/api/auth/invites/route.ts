import { NextResponse } from 'next/server';
import { z } from 'zod';
import { recordAuditLog } from '@/lib/audit';
import { createInvite, listInvites } from '@/lib/auth/invites';
import { handleRouteError, requireRole } from '@/lib/auth/rbac';

export const dynamic = 'force-dynamic';

const createInviteSchema = z.object({
  email: z.string().trim().email('Please enter a valid email address'),
  role: z.enum(['iam_engineer', 'tier2_support']),
});

export async function GET() {
  try {
    await requireRole(['iam_engineer']);
    const inviteList = await listInvites();
    return NextResponse.json({ invites: inviteList }, { status: 200 });
  } catch (err) {
    return handleRouteError(err);
  }
}

export async function POST(request: Request) {
  try {
    const actor = await requireRole(['iam_engineer']);
    const body = await request.json();
    const parsed = createInviteSchema.parse(body);

    const { invite, token } = await createInvite({
      email: parsed.email,
      role: parsed.role,
      invitedBy: actor.id,
    });

    await recordAuditLog({
      actor,
      action: 'auth.invite.create',
      targetIdentifier: invite.email,
    });

    return NextResponse.json(
      {
        invite,
        token,
        invitePath: `/invite/${token}`,
      },
      { status: 201 },
    );
  } catch (err) {
    return handleRouteError(err);
  }
}
