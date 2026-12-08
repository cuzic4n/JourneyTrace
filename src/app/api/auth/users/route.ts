import { NextResponse } from 'next/server';
import { handleRouteError, requireRole } from '@/lib/auth/rbac';
import { listUsersSafe } from '@/lib/auth/users';

export const dynamic = 'force-dynamic';

export async function GET() {
  try {
    await requireRole(['iam_engineer']);
    const userList = await listUsersSafe();
    return NextResponse.json({ users: userList }, { status: 200 });
  } catch (err) {
    return handleRouteError(err);
  }
}
