import { NextResponse } from 'next/server';
import { z } from 'zod';
import { handleAicRouteError } from '@/lib/aic/errors';
import { recordAuditLog } from '@/lib/audit';
import { requireRole } from '@/lib/auth/rbac';
import { SITE_THEME_IDS } from '@/lib/theme/site-themes';
import { getSiteThemeSettings, saveSiteThemeSettings } from '@/lib/theme/site-theme-store';

export const dynamic = 'force-dynamic';

const updateThemeBodySchema = z.object({
  siteTheme: z.enum(SITE_THEME_IDS),
  ambientEffects: z.boolean(),
});

export async function GET() {
  try {
    await requireRole(['iam_engineer']);
    const settings = await getSiteThemeSettings();
    return NextResponse.json({ settings }, { status: 200 });
  } catch (err) {
    return handleAicRouteError(err);
  }
}

export async function PUT(request: Request) {
  try {
    const actor = await requireRole(['iam_engineer']);
    const body = await request.json();
    const parsed = updateThemeBodySchema.parse(body);

    const settings = await saveSiteThemeSettings(parsed, actor.id);

    await recordAuditLog({
      actor,
      action: 'theme.update',
      targetIdentifier: `${parsed.siteTheme} (ambient:${parsed.ambientEffects ? 'on' : 'off'})`,
    });

    return NextResponse.json({ settings }, { status: 200 });
  } catch (err) {
    return handleAicRouteError(err);
  }
}
