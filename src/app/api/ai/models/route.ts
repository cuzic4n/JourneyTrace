import { NextResponse } from 'next/server';
import { listAvailableAiModels } from '@/lib/ai/model';
import { handleRouteError, requireSession } from '@/lib/auth/rbac';

export const dynamic = 'force-dynamic';

export async function GET() {
  try {
    await requireSession();
    return NextResponse.json(listAvailableAiModels(process.env), { status: 200 });
  } catch (err) {
    return handleRouteError(err);
  }
}
