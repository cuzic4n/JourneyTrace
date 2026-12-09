import { NextResponse } from 'next/server';
import { z } from 'zod';
import { handleRouteError, requireSession } from '@/lib/auth/rbac';
import { TIME_WINDOW_PRESETS } from '@/lib/logs/time-window';
import { createSavedQuery, listSavedQueries } from '@/lib/replay/saved-queries';

export const dynamic = 'force-dynamic';

const createSavedQuerySchema = z.object({
  tenantId: z.string().trim().min(1).max(120),
  name: z.string().trim().min(1, 'Saved view name is required').max(80),
  query: z.string().trim().max(256).optional().default(''),
  queryType: z.enum(['auto', 'user', 'trackingId', 'transactionId']).optional().default('auto'),
  preset: z.enum(TIME_WINDOW_PRESETS).optional().default('15m'),
  treeName: z.string().trim().max(200).nullable().optional(),
  errorText: z.string().trim().max(200).nullable().optional(),
  statusFilter: z.enum(['all', 'failure', 'abandoned', 'success']).optional().default('all'),
  isShared: z.boolean().optional().default(true),
});

export async function GET(request: Request) {
  try {
    const actor = await requireSession();
    const tenantId = new URL(request.url).searchParams.get('tenantId')?.trim() || undefined;
    const queries = await listSavedQueries({ userId: actor.id, tenantId });
    return NextResponse.json({ savedQueries: queries }, { status: 200 });
  } catch (err) {
    return handleRouteError(err);
  }
}

export async function POST(request: Request) {
  try {
    const actor = await requireSession();
    const body = await request.json();
    const parsed = createSavedQuerySchema.parse(body);
    const savedQuery = await createSavedQuery({
      ...parsed,
      createdBy: actor.id,
    });
    return NextResponse.json({ savedQuery }, { status: 201 });
  } catch (err) {
    return handleRouteError(err);
  }
}
