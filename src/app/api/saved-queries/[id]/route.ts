import { NextResponse } from 'next/server';
import { handleRouteError, HttpRequestError, requireSession } from '@/lib/auth/rbac';
import { deleteSavedQuery } from '@/lib/replay/saved-queries';

export const dynamic = 'force-dynamic';

interface RouteContext {
  params: Promise<{ id: string }>;
}

export async function DELETE(_request: Request, context: RouteContext) {
  try {
    const actor = await requireSession();
    const { id } = await context.params;
    const deleted = await deleteSavedQuery(id, {
      userId: actor.id,
      isEngineer: actor.role === 'iam_engineer',
    });
    if (!deleted) {
      throw new HttpRequestError(404, 'Saved view not found', 'NOT_FOUND');
    }
    return NextResponse.json({ deleted: true, id }, { status: 200 });
  } catch (err) {
    return handleRouteError(err);
  }
}
