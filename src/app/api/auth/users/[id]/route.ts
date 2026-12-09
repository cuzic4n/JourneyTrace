import { NextResponse } from 'next/server';
import { z } from 'zod';
import { recordAuditLog } from '@/lib/audit';
import { handleRouteError, requireRole } from '@/lib/auth/rbac';
import { updateUserRole } from '@/lib/auth/users';

export const dynamic = 'force-dynamic';

const updateRoleBodySchema = z.object({
  role: z.enum(['iam_engineer', 'tier2_support']),
});

export async function PATCH(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  try {
    const actor = await requireRole(['iam_engineer']);
    const { id } = await context.params;
    const body = await request.json();
    const parsed = updateRoleBodySchema.parse(body);

    const { previousRole, user } = await updateUserRole({
      userId: id,
      role: parsed.role,
      actorId: actor.id,
    });

    if (previousRole !== user.role) {
      await recordAuditLog({
        actor,
        action: 'user.role_update',
        targetIdentifier: user.email,
      });
    }

    return NextResponse.json({ user }, { status: 200 });
  } catch (err) {
    return handleRouteError(err);
  }
}
