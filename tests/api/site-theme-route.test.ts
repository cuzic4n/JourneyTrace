import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { SessionUser } from '@/lib/auth/session';

interface StoredSiteSettings {
  id: string;
  siteTheme: string;
  ambientEffects: boolean;
  updatedBy: string | null;
  updatedAt: Date;
}

let storedRow: StoredSiteSettings | null = null;
let shouldThrowDb = false;
let mockActor: SessionUser | null = null;
const recordedAudits: Array<{ action: string; targetIdentifier?: string }> = [];

vi.mock('@/db', () => ({
  getDb: () => {
    if (shouldThrowDb) {
      throw new Error('relation "site_settings" does not exist');
    }
    return {
      select: () => ({
        from: () => ({
          where: () => ({
            limit: async () => (storedRow ? [storedRow] : []),
          }),
        }),
      }),
      insert: () => ({
        values: (vals: StoredSiteSettings) => ({
          onConflictDoUpdate: async ({ set }: { set: Partial<StoredSiteSettings> }) => {
            if (storedRow) {
              storedRow = { ...storedRow, ...set };
            } else {
              storedRow = { ...vals };
            }
          },
        }),
      }),
    };
  },
}));

vi.mock('@/lib/audit', () => ({
  recordAuditLog: async (input: { action: string; targetIdentifier?: string }) => {
    recordedAudits.push({ action: input.action, targetIdentifier: input.targetIdentifier });
  },
}));

vi.mock('@/lib/auth/rbac', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/auth/rbac')>();
  return {
    ...actual,
    requireRole: async (allowedRoles: string[]) => {
      if (!mockActor) {
        throw new actual.HttpRequestError(401, 'Authentication required', 'UNAUTHORIZED');
      }
      if (!allowedRoles.includes(mockActor.role)) {
        throw new actual.HttpRequestError(403, 'Forbidden', 'FORBIDDEN');
      }
      return mockActor;
    },
  };
});

import { GET as themeGet, PUT as themePut } from '@/app/api/settings/theme/route';
import { getSiteThemeSettings } from '@/lib/theme/site-theme-store';

const ENGINEER_ACTOR: SessionUser = {
  id: '22222222-2222-4222-8222-222222222222',
  email: 'eng@example.com',
  name: 'IAM Engineer',
  role: 'iam_engineer',
};

const SUPPORT_ACTOR: SessionUser = {
  id: '33333333-3333-4333-8333-333333333333',
  email: 't2@example.com',
  name: 'Tier 2',
  role: 'tier2_support',
};

describe('Admin Site Theme API (/api/settings/theme)', () => {
  beforeEach(() => {
    storedRow = null;
    shouldThrowDb = false;
    mockActor = null;
    recordedAudits.length = 0;
  });

  it('rejects unauthenticated (401) and tier2_support (403) callers', async () => {
    expect((await themeGet()).status).toBe(401);
    expect(
      (
        await themePut(
          new Request('http://localhost:3000/api/settings/theme', {
            method: 'PUT',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ siteTheme: 'christmas', ambientEffects: true }),
          }),
        )
      ).status,
    ).toBe(401);

    mockActor = SUPPORT_ACTOR;
    expect((await themeGet()).status).toBe(403);
    expect(
      (
        await themePut(
          new Request('http://localhost:3000/api/settings/theme', {
            method: 'PUT',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ siteTheme: 'christmas', ambientEffects: true }),
          }),
        )
      ).status,
    ).toBe(403);
  });

  it('allows iam_engineer to read defaults, activate holiday themes, toggle ambientEffects, and audit changes', async () => {
    mockActor = ENGINEER_ACTOR;

    const initialGet = await themeGet();
    expect(initialGet.status).toBe(200);
    expect(await initialGet.json()).toEqual({
      settings: {
        siteTheme: 'christmas',
        ambientEffects: true,
        updatedAt: null,
      },
    });

    for (const next of [
      { siteTheme: 'christmas', ambientEffects: true },
      { siteTheme: 'new_years_2027', ambientEffects: true },
      { siteTheme: 'halloween', ambientEffects: false },
      { siteTheme: 'thanksgiving', ambientEffects: true },
    ]) {
      const res = await themePut(
        new Request('http://localhost:3000/api/settings/theme', {
          method: 'PUT',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(next),
        }),
      );
      expect(res.status).toBe(200);
      const body = (await res.json()) as {
        settings: { siteTheme: string; ambientEffects: boolean; updatedAt: string | null };
      };
      expect(body.settings.siteTheme).toBe(next.siteTheme);
      expect(body.settings.ambientEffects).toBe(next.ambientEffects);
      expect(body.settings.updatedAt).toBeTruthy();
    }

    expect(recordedAudits).toEqual([
      { action: 'theme.update', targetIdentifier: 'christmas (ambient:on)' },
      { action: 'theme.update', targetIdentifier: 'new_years_2027 (ambient:on)' },
      { action: 'theme.update', targetIdentifier: 'halloween (ambient:off)' },
      { action: 'theme.update', targetIdentifier: 'thanksgiving (ambient:on)' },
    ]);

    const invalidRes = await themePut(
      new Request('http://localhost:3000/api/settings/theme', {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ siteTheme: 'valentines', ambientEffects: true }),
      }),
    );
    expect(invalidRes.status).toBe(400);
  });

  it('falls back safely to christmas defaults when DB table is unavailable', async () => {
    shouldThrowDb = true;
    expect(await getSiteThemeSettings()).toEqual({
      siteTheme: 'christmas',
      ambientEffects: true,
      updatedAt: null,
    });
  });
});
