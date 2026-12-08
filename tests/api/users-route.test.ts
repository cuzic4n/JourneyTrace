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
