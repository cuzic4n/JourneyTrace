import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SessionUser } from '@/lib/auth/session';
import { decryptSecret } from '@/lib/crypto/secrets';

interface StoredOidcSettings {
  id: string;
  enabled: boolean;
  issuerUrl: string;
  clientId: string;
  clientSecretEnc: string;
  scopes: string;
  groupsClaim: string;
  engineerGroups: string[];
  supportGroups: string[];
  defaultRole: string;
  providerLabel: string;
  updatedBy: string | null;
  updatedAt: Date;
}

let storedOidcRow: StoredOidcSettings | null = null;
const recordedAudits: Array<{ action: string; targetIdentifier?: string }> = [];
let mockActor: SessionUser | null = null;

const mockDnsLookup = vi.fn<
  (hostname: string, options?: unknown) => Promise<Array<{ address: string; family: number }>>
>();

vi.mock('node:dns/promises', () => ({
  default: {
    lookup: (...args: [string, unknown?]) => mockDnsLookup(...args),
  },
  lookup: (...args: [string, unknown?]) => mockDnsLookup(...args),
}));

vi.mock('@/db', () => ({
  getDb: () => ({
    select: () => ({
      from: () => ({
        where: () => ({
          limit: async () => (storedOidcRow ? [storedOidcRow] : []),
        }),
      }),
    }),
    insert: () => ({
      values: (vals: StoredOidcSettings) => ({
        onConflictDoUpdate: async ({ set }: { set: Partial<StoredOidcSettings> }) => {
          if (storedOidcRow) {
            storedOidcRow = { ...storedOidcRow, ...set };
          } else {
            storedOidcRow = { ...vals };
          }
        },
      }),
    }),
    delete: () => ({
      where: async () => {
        storedOidcRow = null;
      },
    }),
  }),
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

import { DELETE as oidcSettingsDelete, GET as oidcSettingsGet, PUT as oidcSettingsPut } from '@/app/api/settings/oidc/route';
import { POST as oidcTestPost } from '@/app/api/settings/oidc/test/route';
import { getEffectiveOidcConfig } from '@/lib/auth/oidc';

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

describe('Admin OIDC / SSO settings routes (/api/settings/oidc & /test)', () => {
  const originalKey = process.env.TENANT_ENCRYPTION_KEY;
  const originalIssuer = process.env.OIDC_ISSUER_URL;
  const originalClientId = process.env.OIDC_CLIENT_ID;
  const originalClientSecret = process.env.OIDC_CLIENT_SECRET;
  const originalLabel = process.env.OIDC_PROVIDER_LABEL;
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    storedOidcRow = null;
    recordedAudits.length = 0;
    mockActor = null;
    process.env.TENANT_ENCRYPTION_KEY =
      '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';
    delete process.env.OIDC_ISSUER_URL;
    delete process.env.OIDC_CLIENT_ID;
    delete process.env.OIDC_CLIENT_SECRET;
    delete process.env.OIDC_PROVIDER_LABEL;
    mockDnsLookup.mockReset();
    mockDnsLookup.mockResolvedValue([{ address: '34.120.10.5', family: 4 }]);
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    if (originalKey === undefined) delete process.env.TENANT_ENCRYPTION_KEY;
    else process.env.TENANT_ENCRYPTION_KEY = originalKey;
    if (originalIssuer === undefined) delete process.env.OIDC_ISSUER_URL;
    else process.env.OIDC_ISSUER_URL = originalIssuer;
    if (originalClientId === undefined) delete process.env.OIDC_CLIENT_ID;
    else process.env.OIDC_CLIENT_ID = originalClientId;
    if (originalClientSecret === undefined) delete process.env.OIDC_CLIENT_SECRET;
    else process.env.OIDC_CLIENT_SECRET = originalClientSecret;
    if (originalLabel === undefined) delete process.env.OIDC_PROVIDER_LABEL;
    else process.env.OIDC_PROVIDER_LABEL = originalLabel;
    vi.restoreAllMocks();
  });

  it('rejects unauthenticated (401) and tier2_support (403) callers across all OIDC settings endpoints', async () => {
    expect((await oidcSettingsGet()).status).toBe(401);
    expect(
      (
        await oidcSettingsPut(
          new Request('http://localhost:3000/api/settings/oidc', {
            method: 'PUT',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ enabled: false, issuerUrl: '', clientId: '' }),
          }),
        )
      ).status,
    ).toBe(401);
    expect((await oidcSettingsDelete()).status).toBe(401);
    expect(
      (
        await oidcTestPost(
          new Request('http://localhost:3000/api/settings/oidc/test', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ issuerUrl: 'https://sso.example.com' }),
          }),
        )
      ).status,
    ).toBe(401);

    mockActor = SUPPORT_ACTOR;
    expect((await oidcSettingsGet()).status).toBe(403);
    expect(
      (
        await oidcTestPost(
          new Request('http://localhost:3000/api/settings/oidc/test', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ issuerUrl: 'https://sso.example.com' }),
          }),
        )
      ).status,
    ).toBe(403);
  });

  it('saves encrypted OIDC config overriding .env, preserves secret when omitted, and reverts cleanly to .env on DELETE', async () => {
    process.env.OIDC_ISSUER_URL = 'https://env-sso.example.com/oauth2';
    process.env.OIDC_CLIENT_ID = 'env-client';
    process.env.OIDC_CLIENT_SECRET = 'env-secret-val';
    process.env.OIDC_PROVIDER_LABEL = 'Env SSO';

    mockActor = ENGINEER_ACTOR;

    // 1. Before any DB save, effective config comes from .env
    const initialGet = await oidcSettingsGet();
    expect(initialGet.status).toBe(200);
    const initialJson = (await initialGet.json()) as {
      settings: { source: string; hasEnvConfig: boolean; providerLabel: string };
    };
    expect(initialJson.settings.source).toBe('env');
    expect(initialJson.settings.hasEnvConfig).toBe(true);
    expect(initialJson.settings.providerLabel).toBe('Env SSO');

    // 2. Save UI override -> encrypts secret in DB and takes priority over .env
    const putRes = await oidcSettingsPut(
      new Request('http://localhost:3000/api/settings/oidc', {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          enabled: true,
          issuerUrl: 'https://ui-sso.example.com/am/oauth2/alpha/',
          clientId: 'ui-client-id',
          clientSecret: 'super-secret-ui-value',
          engineerGroups: ['IAM-Admins'],
          supportGroups: ['Helpdesk'],
          defaultRole: 'deny',
          providerLabel: 'Corp Okta',
        }),
      }),
    );
    expect(putRes.status).toBe(200);
    const putText = await putRes.text();
    expect(putText).not.toContain('super-secret-ui-value');

    const putJson = JSON.parse(putText) as {
      settings: { source: string; hasClientSecret: boolean; issuerUrl: string; defaultRole: string };
    };
    expect(putJson.settings.source).toBe('database');
    expect(putJson.settings.hasClientSecret).toBe(true);
    expect(putJson.settings.issuerUrl).toBe('https://ui-sso.example.com/am/oauth2/alpha');
    expect(putJson.settings.defaultRole).toBe('deny');
    expect(storedOidcRow).not.toBeNull();
    expect(decryptSecret(storedOidcRow!.clientSecretEnc)).toBe('super-secret-ui-value');

    const effectiveAfterPut = await getEffectiveOidcConfig();
    expect(effectiveAfterPut.source).toBe('database');
    expect(effectiveAfterPut.clientId).toBe('ui-client-id');
    expect(effectiveAfterPut.clientSecret).toBe('super-secret-ui-value');

    // 3. Subsequent PUT omitting clientSecret preserves encrypted secret
    const secondPut = await oidcSettingsPut(
      new Request('http://localhost:3000/api/settings/oidc', {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          enabled: true,
          issuerUrl: 'https://ui-sso.example.com/am/oauth2/alpha',
          clientId: 'ui-client-id-2',
          providerLabel: 'Corp SSO Updated',
        }),
      }),
    );
    expect(secondPut.status).toBe(200);
    const effectiveSecond = await getEffectiveOidcConfig();
    expect(effectiveSecond.clientId).toBe('ui-client-id-2');
    expect(effectiveSecond.clientSecret).toBe('super-secret-ui-value');

    // 4. DELETE clears DB override and reverts seamlessly back to .env
    const delRes = await oidcSettingsDelete();
    expect(delRes.status).toBe(200);
    const delJson = (await delRes.json()) as { settings: { source: string; clientId: string } };
    expect(delJson.settings.source).toBe('env');
    expect(delJson.settings.clientId).toBe('env-client');

    const effectiveAfterReset = await getEffectiveOidcConfig();
    expect(effectiveAfterReset.source).toBe('env');
    expect(effectiveAfterReset.issuerUrl).toBe('https://env-sso.example.com/oauth2');
    expect(recordedAudits.map((a) => a.action)).toEqual([
      'sso.update',
      'sso.update',
      'sso.reset',
    ]);
  });

  it('POST /api/settings/oidc/test enforces SSRF checks and returns discovered endpoints', async () => {
    mockActor = ENGINEER_ACTOR;

    // Non-HTTPS issuer is blocked cleanly
    const httpRes = await oidcTestPost(
      new Request('http://localhost:3000/api/settings/oidc/test', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ issuerUrl: 'http://insecure.example.com' }),
      }),
    );
    expect(httpRes.status).toBeGreaterThanOrEqual(400);

    let fetchedUrl = '';
    globalThis.fetch = vi.fn().mockImplementation(async (url: string) => {
      fetchedUrl = url;
      return new Response(
        JSON.stringify({
          issuer: 'https://idp.example.com/am/oauth2/realms/root/realms/alpha',
          authorization_endpoint:
            'https://idp.example.com/am/oauth2/realms/root/realms/alpha/authorize',
          token_endpoint:
            'https://idp.example.com/am/oauth2/realms/root/realms/alpha/access_token',
          jwks_uri:
            'https://idp.example.com/am/oauth2/realms/root/realms/alpha/connect/jwk_uri',
          scopes_supported: ['openid', 'profile', 'email', 'groups'],
          claims_supported: ['sub', 'email', 'groups'],
        }),
        { status: 200 },
      );
    }) as typeof fetch;

    const okRes = await oidcTestPost(
      new Request('http://localhost:3000/api/settings/oidc/test', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          issuerUrl:
            'https://idp.example.com/am/oauth2/realms/root/realms/alpha/.well-known/openid-configuration',
        }),
      }),
    );
    expect(fetchedUrl).toBe(
      'https://idp.example.com/am/oauth2/realms/root/realms/alpha/.well-known/openid-configuration',
    );
    expect(okRes.status).toBe(200);
    expect(await okRes.json()).toMatchObject({
      ok: true,
      metadata: {
        issuer: 'https://idp.example.com/am/oauth2/realms/root/realms/alpha',
        authorizationEndpoint:
          'https://idp.example.com/am/oauth2/realms/root/realms/alpha/authorize',
        scopesSupported: ['openid', 'profile', 'email', 'groups'],
        claimsSupported: ['sub', 'email', 'groups'],
      },
    });
  });
});
