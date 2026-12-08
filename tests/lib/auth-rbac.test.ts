import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createFakeAuthDb } from '../helpers/fake-auth-db';
import { hashTarget } from '@/lib/crypto/secrets';

const mockCookieStore = {
  get: vi.fn<(name: string) => { value: string } | undefined>(),
};

let fakeDbBundle = createFakeAuthDb();

vi.mock('next/headers', () => ({
  cookies: async () => mockCookieStore,
}));

vi.mock('@/db', () => ({
  getDb: () => fakeDbBundle.db,
}));

import { hashPassword, verifyPassword } from '@/lib/auth/password';
import {
  SESSION_COOKIE_NAME,
  createSession,
  deleteSessionByToken,
  generateSessionToken,
  getSessionFromToken,
  hashSessionToken,
  isSecureCookieEnabled,
} from '@/lib/auth/session';
import {
  HttpAuthError,
  canManageTenants,
  canViewSensitiveDetails,
  handleRouteError,
  requireRole,
  requireSession,
} from '@/lib/auth/rbac';
import { recordAuditLog, shouldHashAuditTargets } from '@/lib/audit';
import { users } from '@/db/schema';

describe('password hashing', () => {
  it('round-trips scrypt hash and rejects mismatched or malformed hashes', async () => {
    const hashA = await hashPassword('CorrectHorseBatteryStaple!9');
    const hashB = await hashPassword('CorrectHorseBatteryStaple!9');

    expect(hashA).not.toBe(hashB);
    expect(hashA).toMatch(/^scrypt:[0-9a-f]{32}:[0-9a-f]{128}$/);
    expect(hashA).not.toContain('CorrectHorseBatteryStaple!9');

    await expect(verifyPassword('CorrectHorseBatteryStaple!9', hashA)).resolves.toBe(true);
    await expect(verifyPassword('WrongPassword!9', hashA)).resolves.toBe(false);
    await expect(verifyPassword('CorrectHorseBatteryStaple!9', 'malformed-hash')).resolves.toBe(
      false,
    );
    await expect(verifyPassword('CorrectHorseBatteryStaple!9', 'scrypt:aa:bb')).resolves.toBe(
      false,
    );
  });
});

describe('session management and cookie attributes', () => {
  const originalCookieSecure = process.env.COOKIE_SECURE;

  beforeEach(() => {
    fakeDbBundle = createFakeAuthDb();
    mockCookieStore.get.mockReset();
    delete process.env.COOKIE_SECURE;
  });

  afterEach(() => {
    if (originalCookieSecure === undefined) {
      delete process.env.COOKIE_SECURE;
    } else {
      process.env.COOKIE_SECURE = originalCookieSecure;
    }
  });

  it('stores SHA-256 hash in sessions.id rather than raw cookie token', async () => {
    const [user] = await fakeDbBundle.db
      .insert(users)
      .values({
        email: 'engineer@example.com',
        name: 'IAM Engineer',
        passwordHash: 'scrypt:salt:hash',
        role: 'iam_engineer',
      })
      .returning();

    const created = await createSession(user.id);
    expect(created.token).not.toBe(created.sessionId);
    expect(created.sessionId).toBe(hashSessionToken(created.token));
    expect(fakeDbBundle.state.sessions[0]?.id).toBe(created.sessionId);

    const loaded = await getSessionFromToken(created.token);
    expect(loaded).toEqual({
      id: user.id,
      email: 'engineer@example.com',
      name: 'IAM Engineer',
      role: 'iam_engineer',
    });

    await deleteSessionByToken(created.token);
    await expect(getSessionFromToken(created.token)).resolves.toBeNull();
  });

  it('rejects expired sessions', async () => {
    const [user] = await fakeDbBundle.db
      .insert(users)
      .values({
        email: 'expired@example.com',
        name: 'Expired User',
        passwordHash: 'scrypt:salt:hash',
        role: 'tier2_support',
      })
      .returning();

    const token = generateSessionToken();
    fakeDbBundle.state.sessions.push({
      id: hashSessionToken(token),
      user_id: user.id,
      expires_at: new Date(Date.now() - 60_000),
      created_at: new Date(),
    });

    await expect(getSessionFromToken(token)).resolves.toBeNull();
  });

  it('sets Secure cookie attribute for HTTPS requests or COOKIE_SECURE override, and omits on plain local HTTP', () => {
    const httpReq = new Request('http://localhost:3000/api/auth/login');
    const httpsReq = new Request('https://journeytrace.internal.example.com/api/auth/login');
    const proxiedHttpsReq = new Request('http://localhost:3000/api/auth/login', {
      headers: { 'x-forwarded-proto': 'https' },
    });

    expect(isSecureCookieEnabled(httpReq)).toBe(false);
    expect(isSecureCookieEnabled(httpsReq)).toBe(true);
    expect(isSecureCookieEnabled(proxiedHttpsReq)).toBe(true);

    process.env.COOKIE_SECURE = 'true';
    expect(isSecureCookieEnabled(httpReq)).toBe(true);

    process.env.COOKIE_SECURE = 'false';
    expect(isSecureCookieEnabled(httpsReq)).toBe(false);
  });
});

describe('RBAC helpers', () => {
  beforeEach(() => {
    fakeDbBundle = createFakeAuthDb();
    mockCookieStore.get.mockReset();
  });

  it('distinguishes iam_engineer and tier2_support permissions', () => {
    expect(canViewSensitiveDetails('iam_engineer')).toBe(true);
    expect(canViewSensitiveDetails('tier2_support')).toBe(false);
    expect(canManageTenants('iam_engineer')).toBe(true);
    expect(canManageTenants('tier2_support')).toBe(false);
  });

  it('requireSession throws HttpAuthError(401) when unauthenticated and resolves valid session', async () => {
    mockCookieStore.get.mockReturnValue(undefined);
    await expect(requireSession()).rejects.toMatchObject({
      status: 401,
    });

    const [user] = await fakeDbBundle.db
      .insert(users)
      .values({
        email: 'tier2@example.com',
        name: 'Tier 2',
        passwordHash: 'scrypt:salt:hash',
        role: 'tier2_support',
      })
      .returning();

    const { token } = await createSession(user.id);
    mockCookieStore.get.mockImplementation((name) =>
      name === SESSION_COOKIE_NAME ? { value: token } : undefined,
    );

    const sessionUser = await requireSession();
    expect(sessionUser).toEqual({
      id: user.id,
      email: 'tier2@example.com',
      name: 'Tier 2',
      role: 'tier2_support',
    });
  });

  it('requireRole throws HttpAuthError(403) when session role is tier2_support', async () => {
    const [user] = await fakeDbBundle.db
      .insert(users)
      .values({
        email: 'support@example.com',
        name: 'Support Agent',
        passwordHash: 'scrypt:salt:hash',
        role: 'tier2_support',
      })
      .returning();

    const { token } = await createSession(user.id);
    mockCookieStore.get.mockImplementation((name) =>
      name === SESSION_COOKIE_NAME ? { value: token } : undefined,
    );

    await expect(requireRole(['iam_engineer'])).rejects.toSatisfy(
      (err: unknown) => err instanceof HttpAuthError && err.status === 403,
    );

    await expect(requireRole(['iam_engineer', 'tier2_support'])).resolves.toMatchObject({
      id: user.id,
      role: 'tier2_support',
    });
  });

  it('handleRouteError maps HttpAuthError cleanly and obscures unexpected error details', async () => {
    const authRes = handleRouteError(new HttpAuthError(403, 'Forbidden'));
    expect(authRes.status).toBe(403);
    expect(await authRes.json()).toMatchObject({ error: 'Forbidden' });

    const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const errRes = handleRouteError(new Error('sensitive pg connection password=123'));
    consoleSpy.mockRestore();

    expect(errRes.status).toBe(500);
    const body = await errRes.json();
    expect(JSON.stringify(body)).not.toContain('password=123');
  });
});

describe('recordAuditLog', () => {
  const originalAuditHashTargets = process.env.AUDIT_HASH_TARGETS;

  beforeEach(() => {
    delete process.env.AUDIT_HASH_TARGETS;
    fakeDbBundle = createFakeAuthDb();
  });

  afterEach(() => {
    if (originalAuditHashTargets === undefined) {
      delete process.env.AUDIT_HASH_TARGETS;
    } else {
      process.env.AUDIT_HASH_TARGETS = originalAuditHashTargets;
    }
  });

  it('stores trimmed plaintext targetIdentifier by default and hashes only when AUDIT_HASH_TARGETS=true', async () => {
    expect(shouldHashAuditTargets()).toBe(false);

    const [user] = await fakeDbBundle.db
      .insert(users)
      .values({
        email: 'auditor@example.com',
        name: 'Auditor',
        passwordHash: 'scrypt:salt:hash',
        role: 'iam_engineer',
      })
      .returning();

    await recordAuditLog({
      actor: {
        id: user.id,
        email: user.email,
        name: user.name,
        role: user.role,
      },
      tenantId: '11111111-1111-4111-8111-111111111111',
      action: 'runs.search',
      targetIdentifier: '  Alice.User@Example.com ',
      trackingId: 'trk-123',
      treeName: 'Login',
    });

    expect(fakeDbBundle.state.auditLogs).toHaveLength(1);
    const entry = fakeDbBundle.state.auditLogs[0];
    expect(entry.actor_user_id).toBe(user.id);
    expect(entry.actor_role).toBe('iam_engineer');
    expect(entry.tenant_id).toBe('11111111-1111-4111-8111-111111111111');
    expect(entry.target_hash).toBe('Alice.User@Example.com');

    process.env.AUDIT_HASH_TARGETS = 'true';
    expect(shouldHashAuditTargets()).toBe(true);

    await recordAuditLog({
      actor: {
        id: user.id,
        email: user.email,
        name: user.name,
        role: user.role,
      },
      tenantId: '11111111-1111-4111-8111-111111111111',
      action: 'runs.search',
      targetIdentifier: '  Alice.User@Example.com ',
    });

    const hashedEntry = fakeDbBundle.state.auditLogs[1];
    expect(hashedEntry.target_hash).toBe(hashTarget('alice.user@example.com'));
    expect(JSON.stringify(hashedEntry)).not.toContain('Alice.User@Example.com');
  });

  it('converts non-UUID synthetic tenantIds such as demo-sandbox to null safely', async () => {
    const [user] = await fakeDbBundle.db
      .insert(users)
      .values({
        email: 'demo@example.com',
        name: 'Demo',
        passwordHash: 'scrypt:salt:hash',
        role: 'tier2_support',
      })
      .returning();

    await recordAuditLog({
      actor: {
        id: user.id,
        email: user.email,
        name: user.name,
        role: user.role,
      },
      tenantId: 'demo-sandbox',
      action: 'runs.search',
      targetIdentifier: 'bob',
    });

    expect(fakeDbBundle.state.auditLogs[0]?.tenant_id).toBeNull();
    expect(fakeDbBundle.state.auditLogs[0]?.target_hash).toBe('bob');
  });
});
