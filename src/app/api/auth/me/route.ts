import { NextResponse } from 'next/server';
import { hasAnyUsers } from '@/lib/auth/bootstrap';
import { handleRouteError } from '@/lib/auth/rbac';
import { getCurrentSessionUser } from '@/lib/auth/session';

export const dynamic = 'force-dynamic';

export async function GET() {
  try {
    const [hasUsers, user] = await Promise.all([hasAnyUsers(), getCurrentSessionUser()]);
    return NextResponse.json(
      {
        authenticated: Boolean(user),
        needsBootstrap: !hasUsers,
        user,
      },
      { status: 200 },
    );
  } catch (err) {
    return handleRouteError(err);
  }
}
