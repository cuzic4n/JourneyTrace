import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createFakeTenantsDb } from '../helpers/fake-tenants-db';
import { users } from '@/db/schema';
import { SESSION_COOKIE_NAME, createSession } from '@/lib/auth/session';

const mockCookieStore = {
  get: vi.fn<(name: string) => { value: string } | undefined>(),
};

let fakeDbBundle = createFakeTenantsDb();

vi.mock('next/headers', () => ({
  cookies: async () => mockCookieStore,
}));

vi.mock('@/db', () => ({
  getDb: () => fakeDbBundle.db,
}));

import { GET as usersGet } from '@/app/api/auth/users/route';
import { PATCH as userRolePatch } from '@/app/api/auth/users/[id]/route';

describe('GET /api/auth/users', () => {
  beforeEach(() => {
    fakeDbBundle = createFakeTenantsDb();
    mockCookieStore.get.mockReset();
    mockCookieStore.get.mockReturnValue(undefined);
  });

  it('returns 401 when unauthenticated', async () => {
    const res = await usersGet();
    expect(res.status).toBe(401);
  });

  it('returns 403 for tier2_support', async () => {
    const [support] = await fakeDbBundle.db
      .insert(users)
      .values({
        email: 'tier2@example.com',
        name: 'Tier 2',
        passwordHash: 'scrypt:salt:hash',
        role: 'tier2_support',
      })
      .returning();

    const { token } = await createSession(support.id);
    mockCookieStore.get.mockImplementation((name) =>
      name === SESSION_COOKIE_NAME ? { value: token } : undefined,
    );

    const res = await usersGet();
    expect(res.status).toBe(403);
  });

  it('returns user list without passwordHash for iam_engineer', async () => {
    const [admin] = await fakeDbBundle.db
      .insert(users)
      .values({
        email: 'admin@example.com',
        name: 'Admin User',
        passwordHash: 'scrypt:secret:hashvalue',
        role: 'iam_engineer',
      })
      .returning();

    await fakeDbBundle.db
      .insert(users)
      .values({
        email: 'support@example.com',
        name: 'Support User',
        passwordHash: 'scrypt:secret:otherhash',
        role: 'tier2_support',
      })
      .returning();

    const { token } = await createSession(admin.id);
    mockCookieStore.get.mockImplementation((name) =>
      name === SESSION_COOKIE_NAME ? { value: token } : undefined,
    );

    const res = await usersGet();
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.users).toHaveLength(2);
    expect(JSON.stringify(body)).not.toContain('scrypt:');
    expect(body.users[0]).not.toHaveProperty('passwordHash');
    expect(body.users[0]).toMatchObject({
      email: expect.any(String),
      name: expect.any(String),
      role: expect.stringMatching(/^(iam_engineer|tier2_support)$/),
    });
  });
});

describe('PATCH /api/auth/users/[id]', () => {
  beforeEach(() => {
    fakeDbBundle = createFakeTenantsDb();
    mockCookieStore.get.mockReset();
    mockCookieStore.get.mockReturnValue(undefined);
  });

  it('returns 401 when unauthenticated and 403 for tier2_support', async () => {
    const targetId = '11111111-1111-4111-8111-111111111111';
    const unauthRes = await userRolePatch(
      new Request(`http://localhost:3000/api/auth/users/${targetId}`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ role: 'iam_engineer' }),
      }),
      { params: Promise.resolve({ id: targetId }) },
    );
    expect(unauthRes.status).toBe(401);

    const [support] = await fakeDbBundle.db
      .insert(users)
      .values({
        email: 'tier2@example.com',
        name: 'Tier 2',
        passwordHash: 'scrypt:salt:hash',
        role: 'tier2_support',
      })
      .returning();

    const { token } = await createSession(support.id);
    mockCookieStore.get.mockImplementation((name) =>
      name === SESSION_COOKIE_NAME ? { value: token } : undefined,
    );

    const forbiddenRes = await userRolePatch(
      new Request(`http://localhost:3000/api/auth/users/${support.id}`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ role: 'iam_engineer' }),
      }),
      { params: Promise.resolve({ id: support.id }) },
    );
    expect(forbiddenRes.status).toBe(403);
  });

  it('allows an iam_engineer to promote tier2_support to iam_engineer and demote another iam_engineer while recording audit logs', async () => {
    const [admin] = await fakeDbBundle.db
      .insert(users)
      .values({
        email: 'admin@example.com',
        name: 'Admin User',
        passwordHash: 'scrypt:secret:hashvalue',
        role: 'iam_engineer',
      })
      .returning();

    const [support] = await fakeDbBundle.db
      .insert(users)
      .values({
        email: 'cuzic4n@gmail.com',
        name: 'Chico',
        passwordHash: 'scrypt:secret:otherhash',
        role: 'tier2_support',
      })
      .returning();

    const { token } = await createSession(admin.id);
    mockCookieStore.get.mockImplementation((name) =>
      name === SESSION_COOKIE_NAME ? { value: token } : undefined,
    );

    // Promote tier2_support -> iam_engineer
    const promoteRes = await userRolePatch(
      new Request(`http://localhost:3000/api/auth/users/${support.id}`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ role: 'iam_engineer' }),
      }),
      { params: Promise.resolve({ id: support.id }) },
    );
    expect(promoteRes.status).toBe(200);
    const promoteText = await promoteRes.text();
    expect(promoteText).not.toContain('scrypt:');
    const promoted = JSON.parse(promoteText) as { user: { id: string; role: string; email: string } };
    expect(promoted.user).toMatchObject({
      id: support.id,
      email: 'cuzic4n@gmail.com',
      role: 'iam_engineer',
    });

    // Demote back to tier2_support (safe because admin remains iam_engineer)
    const demoteRes = await userRolePatch(
      new Request(`http://localhost:3000/api/auth/users/${support.id}`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ role: 'tier2_support' }),
      }),
      { params: Promise.resolve({ id: support.id }) },
    );
    expect(demoteRes.status).toBe(200);
    const demoted = (await demoteRes.json()) as { user: { role: string } };
    expect(demoted.user.role).toBe('tier2_support');

    expect(
      fakeDbBundle.state.auditLogs.map((a) => ({
        action: a.action,
        targetHash: a.target_hash,
      })),
    ).toEqual([
      { action: 'user.role_update', targetHash: 'cuzic4n@gmail.com' },
      { action: 'user.role_update', targetHash: 'cuzic4n@gmail.com' },
    ]);
  });

  it('rejects self-demotion, invalid user UUIDs, invalid roles (400), and missing users (404)', async () => {
    const [admin] = await fakeDbBundle.db
      .insert(users)
      .values({
        email: 'admin@example.com',
        name: 'Admin User',
        passwordHash: 'scrypt:secret:hashvalue',
        role: 'iam_engineer',
      })
      .returning();

    const { token } = await createSession(admin.id);
    mockCookieStore.get.mockImplementation((name) =>
      name === SESSION_COOKIE_NAME ? { value: token } : undefined,
    );

    const selfDemote = await userRolePatch(
      new Request(`http://localhost:3000/api/auth/users/${admin.id}`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ role: 'tier2_support' }),
      }),
      { params: Promise.resolve({ id: admin.id }) },
    );
    expect(selfDemote.status).toBe(400);

    const invalidUuid = await userRolePatch(
      new Request('http://localhost:3000/api/auth/users/not-a-uuid', {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ role: 'iam_engineer' }),
      }),
      { params: Promise.resolve({ id: 'not-a-uuid' }) },
    );
    expect(invalidUuid.status).toBe(400);

    const invalidRole = await userRolePatch(
      new Request(`http://localhost:3000/api/auth/users/${admin.id}`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ role: 'superadmin' }),
      }),
      { params: Promise.resolve({ id: admin.id }) },
    );
    expect(invalidRole.status).toBe(400);

    const missingId = '99999999-9999-4999-8999-999999999999';
    const notFound = await userRolePatch(
      new Request(`http://localhost:3000/api/auth/users/${missingId}`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ role: 'iam_engineer' }),
      }),
      { params: Promise.resolve({ id: missingId }) },
    );
    expect(notFound.status).toBe(404);
  });
});
