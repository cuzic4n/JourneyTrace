import { NextResponse } from 'next/server';
import { z } from 'zod';
import { listAuditLogs, shouldHashAuditTargets } from '@/lib/audit';
import { handleRouteError, requireRole } from '@/lib/auth/rbac';

export const dynamic = 'force-dynamic';

const auditQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(500).optional(),
  action: z.string().trim().min(1).max(100).optional(),
  actorRole: z.enum(['iam_engineer', 'tier2_support']).optional(),
  tenantId: z.string().uuid('tenantId must be a valid UUID').optional(),
});

export async function GET(request?: Request) {
  try {
    await requireRole(['iam_engineer']);

    let filter: z.infer<typeof auditQuerySchema> = {};
    if (request) {
      const { searchParams } = new URL(request.url);
      filter = auditQuerySchema.parse({
        limit: searchParams.get('limit') ?? undefined,
        action: searchParams.get('action') ?? undefined,
        actorRole: searchParams.get('actorRole') ?? undefined,
        tenantId: searchParams.get('tenantId') ?? undefined,
      });
    }

    const logs = await listAuditLogs(filter);
    return NextResponse.json(
      { logs, hashTargetsEnabled: shouldHashAuditTargets() },
      { status: 200 },
    );
  } catch (err) {
    return handleRouteError(err);
  }
}
