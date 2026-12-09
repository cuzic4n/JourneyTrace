import { exportJWK, generateKeyPair, SignJWT } from 'jose';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SessionUser } from '@/lib/auth/session';

let mockActor: SessionUser | null = null;
const cookieJar = new Map<string, string>();
const recordedAudits: Array<{ action: string; targetIdentifier?: string }> = [];
let sessionCreateCalls = 0;

const mockDnsLookup = vi.fn<
  (hostname: string, options?: unknown) => Promise<Array<{ address: string; family: number }>>
>();

vi.mock('node:dns/promises', () => ({
  default: {
    lookup: (...args: [string, unknown?]) => mockDnsLookup(...args),
  },
  lookup: (...args: [string, unknown?]) => mockDnsLookup(...args),
}));

vi.mock('next/headers', () => ({
  cookies: async () => ({
    get: (name: string) => {
      const val = cookieJar.get(name);
      return val === undefined ? undefined : { name, value: val };
    },
  }),
}));

vi.mock('@/db', () => ({
  getDb: () => ({
    select: () => ({
      from: () => ({
        where: () => ({
          limit: async () => [],
        }),
      }),
    }),
  }),
}));

vi.mock('@/lib/audit', () => ({
  recordAuditLog: async (input: { action: string; targetIdentifier?: string }) => {
    recordedAudits.push({ action: input.action, targetIdentifier: input.targetIdentifier });
  },
}));

vi.mock('@/lib/auth/session', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/auth/session')>();
  return {
    ...actual,
    getCurrentSessionUser: async () => mockActor,
    createSession: async () => {
      sessionCreateCalls += 1;
      return { token: 'new-sess-token', sessionId: 'sess-id', expiresAt: new Date() };
    },
  };
});

import { GET as oidcCallbackGet } from '@/app/api/auth/oidc/callback/route';
import { GET as oidcLoginGet } from '@/app/api/auth/oidc/login/route';
import { DELETE as oidcDiagnosticsDelete } from '@/app/api/settings/oidc/diagnostics/route';
import { OIDC_TX_COOKIE_NAME, signOidcTransaction } from '@/lib/auth/oidc';
import {
  clearLastOidcLoginError,
  getLastOidcLoginError,
  getOidcTestReport,
} from '@/lib/auth/oidc-diagnostics';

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

describe('OIDC login/callback error catcher and interactive test inspector', () => {
  const originalKey = process.env.TENANT_ENCRYPTION_KEY;
  const originalSessionSecret = process.env.SESSION_SECRET;
  const originalIssuer = process.env.OIDC_ISSUER_URL;
  const originalClientId = process.env.OIDC_CLIENT_ID;
  const originalClientSecret = process.env.OIDC_CLIENT_SECRET;
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    mockActor = null;
    cookieJar.clear();
    recordedAudits.length = 0;
    sessionCreateCalls = 0;
    clearLastOidcLoginError();

    process.env.TENANT_ENCRYPTION_KEY =
      '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';
    process.env.SESSION_SECRET = 'test-session-secret-0123456789abcdef';
    process.env.OIDC_ISSUER_URL = 'https://idp.example.com/am/oauth2/alpha';
    process.env.OIDC_CLIENT_ID = 'jt-client';
    process.env.OIDC_CLIENT_SECRET = 'jt-secret';

    mockDnsLookup.mockReset();
    mockDnsLookup.mockResolvedValue([{ address: '34.120.10.5', family: 4 }]);
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    if (originalKey === undefined) delete process.env.TENANT_ENCRYPTION_KEY;
    else process.env.TENANT_ENCRYPTION_KEY = originalKey;
    if (originalSessionSecret === undefined) delete process.env.SESSION_SECRET;
    else process.env.SESSION_SECRET = originalSessionSecret;
    if (originalIssuer === undefined) delete process.env.OIDC_ISSUER_URL;
    else process.env.OIDC_ISSUER_URL = originalIssuer;
    if (originalClientId === undefined) delete process.env.OIDC_CLIENT_ID;
    else process.env.OIDC_CLIENT_ID = originalClientId;
    if (originalClientSecret === undefined) delete process.env.OIDC_CLIENT_SECRET;
    else process.env.OIDC_CLIENT_SECRET = originalClientSecret;
    vi.restoreAllMocks();
  });

  it('enforces iam_engineer RBAC on /api/auth/oidc/login?mode=test and /api/settings/oidc/diagnostics', async () => {
    const unauthLogin = await oidcLoginGet(
      new Request('http://localhost:3000/api/auth/oidc/login?mode=test'),
    );
    expect(unauthLogin.status).toBe(307);
    expect(unauthLogin.headers.get('location')).toContain('/login?sso_error=');

    mockActor = SUPPORT_ACTOR;
    const t2Login = await oidcLoginGet(
      new Request('http://localhost:3000/api/auth/oidc/login?mode=test'),
    );
    expect(t2Login.status).toBe(403);

    const t2Del = await oidcDiagnosticsDelete(
      new Request('http://localhost:3000/api/settings/oidc/diagnostics', { method: 'DELETE' }),
    );
    expect(t2Del.status).toBe(403);
  });

  it('catches "Invalid authentication method for accessing this endpoint." during normal login, adds sso_hint, and records sanitized lastLoginError', async () => {
    const tx = signOidcTransaction({
      state: 'state-login-1',
      nonce: 'nonce-login-1',
      codeVerifier: 'verifier-login-1',
      redirectUri: 'http://localhost:3000/api/auth/oidc/callback',
      expiresAtMs: Date.now() + 60_000,
      mode: 'login',
    });
    cookieJar.set(OIDC_TX_COOKIE_NAME, tx);

    globalThis.fetch = vi.fn().mockImplementation(async (url: string) => {
      if (url.endsWith('/.well-known/openid-configuration')) {
        return new Response(
          JSON.stringify({
            issuer: 'https://idp.example.com/am/oauth2/alpha',
            authorization_endpoint: 'https://idp.example.com/am/oauth2/alpha/authorize',
            token_endpoint: 'https://idp.example.com/am/oauth2/alpha/access_token',
            jwks_uri: 'https://idp.example.com/am/oauth2/alpha/connect/jwk_uri',
            token_endpoint_auth_methods_supported: ['client_secret_basic', 'client_secret_post'],
          }),
          { status: 200 },
        );
      }
      if (url.endsWith('/access_token')) {
        return new Response(
          JSON.stringify({
            error: 'invalid_client',
            error_description: 'Invalid authentication method for accessing this endpoint.',
          }),
          { status: 400 },
        );
      }
      return new Response('{}', { status: 404 });
    }) as typeof fetch;

    const res = await oidcCallbackGet(
      new Request('http://localhost:3000/api/auth/oidc/callback?code=auth-code-1&state=state-login-1'),
    );

    expect(res.status).toBe(307);
    const location = new URL(res.headers.get('location')!);
    expect(location.pathname).toBe('/login');
    expect(location.searchParams.get('sso_error')).toContain(
      'Invalid authentication method for accessing this endpoint.',
    );
    expect(location.searchParams.get('sso_hint')).toContain('client_secret_post');

    const lastErr = getLastOidcLoginError();
    expect(lastErr).not.toBeNull();
    expect(lastErr?.mode).toBe('login_error');
    expect(lastErr?.diagnosis?.code).toBe('token_auth_method_mismatch');
    expect(lastErr?.identity).toBeNull();
    expect(lastErr?.idTokenClaims).toBeNull();
  });

  it('completes mode=test callback, decodes claims without altering session, flags missing groups claim fallback, and deletes cleanly', async () => {
    mockActor = ENGINEER_ACTOR;

    const { publicKey, privateKey } = await generateKeyPair('RS256');
    const jwk = await exportJWK(publicKey);
    jwk.kid = 'test-kid-1';
    jwk.alg = 'RS256';
    jwk.use = 'sig';

    const signedIdToken = await new SignJWT({
      email: 'tester@example.com',
      name: 'Test Engineer',
      nonce: 'nonce-test-1',
      roles: ['IAM-Admins'],
    })
      .setProtectedHeader({ alg: 'RS256', kid: 'test-kid-1', typ: 'JWT' })
      .setSubject('user-sub-42')
      .setIssuer('https://idp.example.com/am/oauth2/alpha')
      .setAudience('jt-client')
      .setIssuedAt()
      .setExpirationTime('5m')
      .sign(privateKey);

    const tx = signOidcTransaction({
      state: 'state-test-1',
      nonce: 'nonce-test-1',
      codeVerifier: 'verifier-test-1',
      redirectUri: 'http://localhost:3000/api/auth/oidc/callback',
      expiresAtMs: Date.now() + 60_000,
      mode: 'test',
      actorId: ENGINEER_ACTOR.id,
    });
    cookieJar.set(OIDC_TX_COOKIE_NAME, tx);

    globalThis.fetch = vi.fn().mockImplementation(async (url: string) => {
      if (url.endsWith('/.well-known/openid-configuration')) {
        return new Response(
          JSON.stringify({
            issuer: 'https://idp.example.com/am/oauth2/alpha',
            authorization_endpoint: 'https://idp.example.com/am/oauth2/alpha/authorize',
            token_endpoint: 'https://idp.example.com/am/oauth2/alpha/access_token',
            jwks_uri: 'https://idp.example.com/am/oauth2/alpha/connect/jwk_uri',
            userinfo_endpoint: 'https://idp.example.com/am/oauth2/alpha/userinfo',
            token_endpoint_auth_methods_supported: ['client_secret_post'],
          }),
          { status: 200 },
        );
      }
      if (url.endsWith('/access_token')) {
        return new Response(
          JSON.stringify({
            id_token: signedIdToken,
            access_token: 'opaque-access-token-should-not-leak',
            scope: 'openid profile email',
          }),
          { status: 200 },
        );
      }
      if (url.endsWith('/connect/jwk_uri')) {
        return new Response(JSON.stringify({ keys: [jwk] }), { status: 200 });
      }
      if (url.endsWith('/userinfo')) {
        return new Response(
          JSON.stringify({
            sub: 'user-sub-42',
            email: 'tester@example.com',
            memberOf: ['Identity-Team'],
          }),
          { status: 200 },
        );
      }
      return new Response('{}', { status: 404 });
    }) as typeof fetch;

    const res = await oidcCallbackGet(
      new Request('http://localhost:3000/api/auth/oidc/callback?code=test-code-1&state=state-test-1'),
    );

    expect(res.status).toBe(307);
    expect(sessionCreateCalls).toBe(0);
    expect(recordedAudits).toEqual([
      { action: 'sso.test', targetIdentifier: 'tester@example.com' },
    ]);

    const loc = new URL(res.headers.get('location')!);
    expect(loc.pathname).toBe('/settings/sso');
    const testId = loc.searchParams.get('oidc_test');
    expect(testId).toBeTruthy();

    const report = getOidcTestReport(testId!, ENGINEER_ACTOR.id);
    expect(report).not.toBeNull();
    expect(report?.ok).toBe(true);
    expect(report?.identity?.email).toBe('tester@example.com');
    expect(report?.idTokenHeader).toEqual({ alg: 'RS256', kid: 'test-kid-1', typ: 'JWT' });
    expect(JSON.stringify(report)).not.toContain('opaque-access-token-should-not-leak');
    expect(JSON.stringify(report)).not.toContain('jt-secret');
    expect(report?.roleMapping?.groupsClaimFoundIn).toBe('none');
    expect(report?.roleMapping?.usedFallback).toBe(true);
    expect(report?.roleMapping?.warning).toContain('No "groups" claim was present');
    expect(report?.roleMapping?.candidateGroupClaims).toEqual([
      { claimName: 'roles', source: 'id_token', values: ['IAM-Admins'] },
      { claimName: 'memberOf', source: 'userinfo', values: ['Identity-Team'] },
    ]);

    const delRes = await oidcDiagnosticsDelete(
      new Request(`http://localhost:3000/api/settings/oidc/diagnostics?testId=${testId}`, {
        method: 'DELETE',
      }),
    );
    expect(delRes.status).toBe(200);
    expect(getOidcTestReport(testId!, ENGINEER_ACTOR.id)).toBeNull();
  });
});
