import { NextResponse } from 'next/server';
import { handleAicRouteError } from '@/lib/aic/errors';
import { clearLastOidcLoginError, deleteOidcTestReport } from '@/lib/auth/oidc-diagnostics';
import { requireRole } from '@/lib/auth/rbac';

export const dynamic = 'force-dynamic';

export async function DELETE(request: Request) {
  try {
    const actor = await requireRole(['iam_engineer']);
    const url = new URL(request.url);
    const testId = url.searchParams.get('testId')?.trim();

    clearLastOidcLoginError();
    if (testId) {
      deleteOidcTestReport(testId, actor.id);
    }

    return NextResponse.json({ ok: true }, { status: 200 });
  } catch (err) {
    return handleAicRouteError(err);
  }
}
