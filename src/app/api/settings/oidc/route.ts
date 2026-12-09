import { NextResponse } from 'next/server';
import { z } from 'zod';
import { handleAicRouteError } from '@/lib/aic/errors';
import { recordAuditLog } from '@/lib/audit';
import {
  getSafeOidcSettingsView,
  resetOidcSettings,
  saveOidcSettings,
} from '@/lib/auth/oidc';
import { requireRole } from '@/lib/auth/rbac';

export const dynamic = 'force-dynamic';

const saveOidcBodySchema = z.object({
  enabled: z.boolean(),
  issuerUrl: z.string().trim().max(512),
  clientId: z.string().trim().max(256),
  clientSecret: z.string().trim().max(512).optional(),
  scopes: z.string().trim().max(256).optional(),
  groupsClaim: z.string().trim().max(128).optional(),
  engineerGroups: z.array(z.string().trim().max(200)).max(50).optional(),
  supportGroups: z.array(z.string().trim().max(200)).max(50).optional(),
  defaultRole: z.enum(['iam_engineer', 'tier2_support', 'deny']).optional(),
  providerLabel: z.string().trim().max(120).optional(),
});

export async function GET() {
  try {
    await requireRole(['iam_engineer']);
    const settings = await getSafeOidcSettingsView();
    return NextResponse.json(
      {
        settings,
        callbackPath: '/api/auth/oidc/callback',
        configuredAppBaseUrl: process.env.APP_BASE_URL?.trim() || null,
      },
      { status: 200 },
    );
  } catch (err) {
    return handleAicRouteError(err);
  }
}

export async function PUT(request: Request) {
  try {
    const actor = await requireRole(['iam_engineer']);
    const body = await request.json();
    const parsed = saveOidcBodySchema.parse(body);

    const settings = await saveOidcSettings(parsed, actor.id);

    await recordAuditLog({
      actor,
      action: 'sso.update',
      targetIdentifier: parsed.issuerUrl || 'oidc',
    });

    return NextResponse.json({ settings }, { status: 200 });
  } catch (err) {
    return handleAicRouteError(err);
  }
}

export async function DELETE() {
  try {
    const actor = await requireRole(['iam_engineer']);
    const settings = await resetOidcSettings();

    await recordAuditLog({
      actor,
      action: 'sso.reset',
      targetIdentifier: 'env-fallback',
    });

    return NextResponse.json({ settings }, { status: 200 });
  } catch (err) {
    return handleAicRouteError(err);
  }
}
