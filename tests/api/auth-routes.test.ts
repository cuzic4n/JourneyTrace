import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createFakeAuthDb } from '../helpers/fake-auth-db';
import { hashPassword } from '@/lib/auth/password';
import { SESSION_COOKIE_NAME, createSession } from '@/lib/auth/session';
import { createInvite, hashInviteToken } from '@/lib/auth/invites';
import { users } from '@/db/schema';
import { resetRateLimitStore } from '@/lib/security/rate-limit';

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

import { POST as bootstrapPost } from '@/app/api/auth/bootstrap/route';
import { POST as loginPost } from '@/app/api/auth/login/route';
import { POST as logoutPost } from '@/app/api/auth/logout/route';
import { GET as meGet } from '@/app/api/auth/me/route';
import { GET as invitesGet, POST as invitesPost } from '@/app/api/auth/invites/route';
import { POST as acceptInvitePost } from '@/app/api/auth/accept-invite/route';

function makeJsonRequest(url: string, method: string, body?: unknown, headers?: HeadersInit): Request {
  return new Request(url, {
    method,
    headers: {
      'content-type': 'application/json',
      ...headers,
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

function extractCookieToken(setCookieHeader: string | null): string | null {
  if (!setCookieHeader) return null;
  const match = new RegExp(`${SESSION_COOKIE_NAME}=([^;]+)`).exec(setCookieHeader);
  return match ? match[1] : null;
}

describe('auth API routes', () => {
  beforeEach(() => {
    fakeDbBundle = createFakeAuthDb();
    mockCookieStore.get.mockReset();
    mockCookieStore.get.mockReturnValue(undefined);
    resetRateLimitStore();
  });

  describe('POST /api/auth/bootstrap (Review Focus #5)', () => {
    it('creates user #1 with iam_engineer role and rejects subsequent calls with 403', async () => {
      const firstReq = makeJsonRequest('http://localhost:3000/api/auth/bootstrap', 'POST', {
        email: 'Admin@Example.com',
        name: 'First Admin',
        password: 'StrongPassword123!',
        role: 'tier2_support', // must be ignored; user #1 is always iam_engineer
      });

      const firstRes = await bootstrapPost(firstReq);
      expect(firstRes.status).toBe(201);
      const firstData = await firstRes.json();
      expect(firstData.user).toMatchObject({
        email: 'admin@example.com',
        name: 'First Admin',
        role: 'iam_engineer',
      });

      const setCookie = firstRes.headers.get('set-cookie');
      expect(setCookie).toContain(`${SESSION_COOKIE_NAME}=`);
      expect(setCookie).toContain('HttpOnly');
      expect(setCookie?.toLowerCase()).toContain('samesite=lax');

      const token = extractCookieToken(setCookie);
      expect(token).toBeTruthy();
      expect(fakeDbBundle.state.users).toHaveLength(1);
      expect(fakeDbBundle.state.sessions).toHaveLength(1);
      expect(fakeDbBundle.state.sessions[0]?.id).not.toBe(token);
      expect(
        fakeDbBundle.state.executedQueries.some((q) =>
          q.toLowerCase().includes('pg_advisory_xact_lock'),
        ),
      ).toBe(true);

      const secondReq = makeJsonRequest('http://localhost:3000/api/auth/bootstrap', 'POST', {
        email: 'attacker@example.com',
        name: 'Attacker',
        password: 'StrongPassword123!',
      });
      const secondRes = await bootstrapPost(secondReq);
      expect(secondRes.status).toBe(403);
      expect(fakeDbBundle.state.users).toHaveLength(1);
    });

    it('serializes concurrent bootstrap requests so only one succeeds and others get 403', async () => {
      const req1 = makeJsonRequest('http://localhost:3000/api/auth/bootstrap', 'POST', {
        email: 'admin1@example.com',
        name: 'Admin One',
        password: 'StrongPassword123!',
      });
      const req2 = makeJsonRequest('http://localhost:3000/api/auth/bootstrap', 'POST', {
        email: 'admin2@example.com',
        name: 'Admin Two',
        password: 'StrongPassword123!',
      });

      const [res1, res2] = await Promise.all([bootstrapPost(req1), bootstrapPost(req2)]);
      const statuses = [res1.status, res2.status].sort((a, b) => a - b);

      expect(statuses).toEqual([201, 403]);
      expect(fakeDbBundle.state.users).toHaveLength(1);
      expect(fakeDbBundle.state.users[0]?.role).toBe('iam_engineer');
    });
  });

  describe('login, logout, and me', () => {
    it('reports needsBootstrap=true when empty, logs in/out, and reports authenticated user', async () => {
      const meBefore = await meGet();
      expect(meBefore.status).toBe(200);
      expect(await meBefore.json()).toEqual({
        authenticated: false,
        needsBootstrap: true,
        user: null,
      });

      const passwordHash = await hashPassword('CorrectPass123!');
      const [user] = await fakeDbBundle.db
        .insert(users)
        .values({
          email: 'alice@example.com',
          name: 'Alice Engineer',
          passwordHash,
          role: 'iam_engineer',
        })
        .returning();

      const meUnauth = await meGet();
      expect(await meUnauth.json()).toEqual({
        authenticated: false,
        needsBootstrap: false,
        user: null,
      });

      const badLogin = await loginPost(
        makeJsonRequest('http://localhost:3000/api/auth/login', 'POST', {
          email: 'alice@example.com',
          password: 'WrongPassword!',
        }),
      );
      expect(badLogin.status).toBe(401);

      const goodLogin = await loginPost(
        makeJsonRequest('http://localhost:3000/api/auth/login', 'POST', {
          email: 'ALICE@example.com',
          password: 'CorrectPass123!',
        }),
      );
      expect(goodLogin.status).toBe(200);
      const token = extractCookieToken(goodLogin.headers.get('set-cookie'));
      expect(token).toBeTruthy();

      mockCookieStore.get.mockImplementation((name) =>
        name === SESSION_COOKIE_NAME && token ? { value: token } : undefined,
      );

      const meAuth = await meGet();
      expect(await meAuth.json()).toEqual({
        authenticated: true,
        needsBootstrap: false,
        user: {
          id: user.id,
          email: 'alice@example.com',
          name: 'Alice Engineer',
          role: 'iam_engineer',
        },
      });

      const logoutRes = await logoutPost(
        makeJsonRequest('http://localhost:3000/api/auth/logout', 'POST'),
      );
      expect(logoutRes.status).toBe(200);
      expect(fakeDbBundle.state.sessions).toHaveLength(0);
      expect(logoutRes.headers.get('set-cookie')).toContain('Max-Age=0');
    });
  });

  describe('invites & accept-invite security', () => {
    it('rejects tier2_support callers from listing or creating invites with 403', async () => {
      const [supportUser] = await fakeDbBundle.db
        .insert(users)
        .values({
          email: 'tier2@example.com',
          name: 'Tier 2',
          passwordHash: 'scrypt:salt:hash',
          role: 'tier2_support',
        })
        .returning();

      const { token } = await createSession(supportUser.id);
      mockCookieStore.get.mockImplementation((name) =>
        name === SESSION_COOKIE_NAME ? { value: token } : undefined,
      );

      const getRes = await invitesGet();
      expect(getRes.status).toBe(403);

      const postRes = await invitesPost(
        makeJsonRequest('http://localhost:3000/api/auth/invites', 'POST', {
          email: 'newbie@example.com',
          role: 'tier2_support',
        }),
      );
      expect(postRes.status).toBe(403);
      expect(fakeDbBundle.state.invites).toHaveLength(0);
    });

    it('allows iam_engineer to create an invite without storing plaintext token in DB', async () => {
      const [admin] = await fakeDbBundle.db
        .insert(users)
        .values({
          email: 'admin@example.com',
          name: 'Admin',
          passwordHash: 'scrypt:salt:hash',
          role: 'iam_engineer',
        })
        .returning();

      const { token: sessionToken } = await createSession(admin.id);
      mockCookieStore.get.mockImplementation((name) =>
        name === SESSION_COOKIE_NAME ? { value: sessionToken } : undefined,
      );

      const postRes = await invitesPost(
        makeJsonRequest('http://localhost:3000/api/auth/invites', 'POST', {
          email: 'Support.Agent@Example.com',
          role: 'tier2_support',
        }),
      );
      expect(postRes.status).toBe(201);
      const data = await postRes.json();
      expect(data.token).toBeTruthy();
      expect(data.invitePath).toBe(`/invite/${data.token}`);
      expect(data.invite).toMatchObject({
        email: 'support.agent@example.com',
        role: 'tier2_support',
      });

      expect(fakeDbBundle.state.invites).toHaveLength(1);
      expect(fakeDbBundle.state.invites[0]?.token_hash).toBe(hashInviteToken(data.token));
      expect(fakeDbBundle.state.invites[0]?.token_hash).not.toBe(data.token);
    });

    it('rejects expired, already-used, and invalid invite tokens with 400/410', async () => {
      const [admin] = await fakeDbBundle.db
        .insert(users)
        .values({
          email: 'admin@example.com',
          name: 'Admin',
          passwordHash: 'scrypt:salt:hash',
          role: 'iam_engineer',
        })
        .returning();

      const invalidRes = await acceptInvitePost(
        makeJsonRequest('http://localhost:3000/api/auth/accept-invite', 'POST', {
          token: 'nonexistent-token-value',
          name: 'User',
          password: 'ValidPassword123!',
        }),
      );
      expect(invalidRes.status).toBe(400);

      // Expired invite
      const expired = await createInvite({
        email: 'expired@example.com',
        role: 'tier2_support',
        invitedBy: admin.id,
        ttlMs: -60_000,
      });
      const expiredRes = await acceptInvitePost(
        makeJsonRequest('http://localhost:3000/api/auth/accept-invite', 'POST', {
          token: expired.token,
          name: 'Expired User',
          password: 'ValidPassword123!',
        }),
      );
      expect(expiredRes.status).toBe(410);

      // Already-used invite
      const used = await createInvite({
        email: 'used@example.com',
        role: 'tier2_support',
        invitedBy: admin.id,
      });
      fakeDbBundle.state.invites.find((i) => i.id === used.invite.id)!.used_at = new Date();
      const usedRes = await acceptInvitePost(
        makeJsonRequest('http://localhost:3000/api/auth/accept-invite', 'POST', {
          token: used.token,
          name: 'Used User',
          password: 'ValidPassword123!',
        }),
      );
      expect(usedRes.status).toBe(410);
      expect(fakeDbBundle.state.users).toHaveLength(1);
    });

    it('accepts valid invite atomically using stored role and ignores client-supplied role/email', async () => {
      const [admin] = await fakeDbBundle.db
        .insert(users)
        .values({
          email: 'admin@example.com',
          name: 'Admin',
          passwordHash: 'scrypt:salt:hash',
          role: 'iam_engineer',
        })
        .returning();

      const { token } = await createInvite({
        email: 'invited@example.com',
        role: 'tier2_support',
        invitedBy: admin.id,
      });

      const acceptRes = await acceptInvitePost(
        makeJsonRequest('http://localhost:3000/api/auth/accept-invite', 'POST', {
          token,
          name: 'Invited Support',
          password: 'ValidPassword123!',
          role: 'iam_engineer', // privilege escalation attempt must be ignored
          email: 'spoofed@example.com', // email override attempt must be ignored
        }),
      );
      expect(acceptRes.status).toBe(201);
      const data = await acceptRes.json();
      expect(data.user).toMatchObject({
        email: 'invited@example.com',
        name: 'Invited Support',
        role: 'tier2_support',
      });
      expect(acceptRes.headers.get('set-cookie')).toContain(`${SESSION_COOKIE_NAME}=`);

      // Replay with same token must fail with 410
      const replayRes = await acceptInvitePost(
        makeJsonRequest('http://localhost:3000/api/auth/accept-invite', 'POST', {
          token,
          name: 'Replay User',
          password: 'ValidPassword123!',
        }),
      );
      expect(replayRes.status).toBe(410);
      expect(fakeDbBundle.state.users).toHaveLength(2);
      expect(
        fakeDbBundle.state.executedQueries.some((q) => {
          const lower = q.toLowerCase();
          return (
            lower.includes('update "invites"') &&
            lower.includes('"used_at"') &&
            lower.includes('is null') &&
            lower.includes('"expires_at" > now()')
          );
        }),
      ).toBe(true);
    });

    it('allows only one concurrent accept-invite request to succeed with the same token', async () => {
      const [admin] = await fakeDbBundle.db
        .insert(users)
        .values({
          email: 'admin@example.com',
          name: 'Admin',
          passwordHash: 'scrypt:salt:hash',
          role: 'iam_engineer',
        })
        .returning();

      const { token } = await createInvite({
        email: 'race@example.com',
        role: 'tier2_support',
        invitedBy: admin.id,
      });

      const [resA, resB] = await Promise.all([
        acceptInvitePost(
          makeJsonRequest('http://localhost:3000/api/auth/accept-invite', 'POST', {
            token,
            name: 'Race A',
            password: 'ValidPassword123!',
          }),
        ),
        acceptInvitePost(
          makeJsonRequest('http://localhost:3000/api/auth/accept-invite', 'POST', {
            token,
            name: 'Race B',
            password: 'ValidPassword123!',
          }),
        ),
      ]);

      const statuses = [resA.status, resB.status].sort((a, b) => a - b);
      expect(statuses).toEqual([201, 410]);
      expect(fakeDbBundle.state.users).toHaveLength(2);
    });

    it('lists invites for iam_engineer without exposing tokenHash', async () => {
      const [admin] = await fakeDbBundle.db
        .insert(users)
        .values({
          email: 'admin@example.com',
          name: 'Admin',
          passwordHash: 'scrypt:salt:hash',
          role: 'iam_engineer',
        })
        .returning();

      await createInvite({
        email: 'listed@example.com',
        role: 'tier2_support',
        invitedBy: admin.id,
      });

      const { token: sessionToken } = await createSession(admin.id);
      mockCookieStore.get.mockImplementation((name) =>
        name === SESSION_COOKIE_NAME ? { value: sessionToken } : undefined,
      );

      const getRes = await invitesGet();
      expect(getRes.status).toBe(200);
      const body = await getRes.json();
      expect(body.invites).toHaveLength(1);
      expect(body.invites[0]).toMatchObject({
        email: 'listed@example.com',
        role: 'tier2_support',
      });
      expect(body.invites[0]).not.toHaveProperty('tokenHash');
    });

    it('returns 409 USER_ALREADY_EXISTS (unwrapping DrizzleQueryError.cause) when accepting a second invite for an existing email', async () => {
      const [admin] = await fakeDbBundle.db
        .insert(users)
        .values({
          email: 'admin@example.com',
          name: 'Admin',
          passwordHash: 'scrypt:salt:hash',
          role: 'iam_engineer',
        })
        .returning();

      const firstInvite = await createInvite({
        email: 'duplicate@example.com',
        role: 'tier2_support',
        invitedBy: admin.id,
      });
      const secondInvite = await createInvite({
        email: 'duplicate@example.com',
        role: 'iam_engineer',
        invitedBy: admin.id,
      });

      const firstRes = await acceptInvitePost(
        makeJsonRequest('http://localhost:3000/api/auth/accept-invite', 'POST', {
          token: firstInvite.token,
          name: 'First User',
          password: 'ValidPassword123!',
        }),
      );
      expect(firstRes.status).toBe(201);

      const secondRes = await acceptInvitePost(
        makeJsonRequest('http://localhost:3000/api/auth/accept-invite', 'POST', {
          token: secondInvite.token,
          name: 'Second User',
          password: 'ValidPassword123!',
        }),
      );

      expect(secondRes.status).toBe(409);
      expect(await secondRes.json()).toMatchObject({
        code: 'USER_ALREADY_EXISTS',
      });
      expect(fakeDbBundle.state.users).toHaveLength(2);
    });
  });
});
