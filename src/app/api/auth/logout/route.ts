import { cookies } from 'next/headers';
import { NextResponse } from 'next/server';
import { handleRouteError } from '@/lib/auth/rbac';
import {
  SESSION_COOKIE_NAME,
  clearSessionCookie,
  deleteSessionByToken,
} from '@/lib/auth/session';

export async function POST(request: Request) {
  try {
    const cookieStore = await cookies();
    const token = cookieStore.get(SESSION_COOKIE_NAME)?.value;
    if (token) {
      await deleteSessionByToken(token);
    }

    const response = NextResponse.json({ ok: true }, { status: 200 });
    clearSessionCookie(response, request);
    return response;
  } catch (err) {
    return handleRouteError(err);
  }
}
