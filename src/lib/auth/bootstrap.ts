import { count, sql } from 'drizzle-orm';
import { getDb, type Database } from '@/db';
import { users } from '@/db/schema';
import { hashPassword } from './password';
import { HttpAuthError, type SessionUser } from './rbac';
import { createSession } from './session';

const BOOTSTRAP_ADVISORY_LOCK_ID = 70696779;

/** Returns true if at least one user exists in PostgreSQL. */
export async function hasAnyUsers(db?: Database): Promise<boolean> {
  const database = db ?? getDb();
  const existing = await database.select({ id: users.id }).from(users).limit(1);
  return existing.length > 0;
}

/**
 * Atomically creates the very first `iam_engineer` user inside a serialized transaction
 * protected by `pg_advisory_xact_lock`, throwing `HttpAuthError(403)` if any user exists.
 */
export async function bootstrapAdmin(
  input: { email: string; name: string; password: string },
  db?: Database,
): Promise<{
  user: SessionUser;
  session: { token: string; sessionId: string; expiresAt: Date };
}> {
  const database = db ?? getDb();
  const email = input.email.trim().toLowerCase();
  const name = input.name.trim();
  const passwordHash = await hashPassword(input.password);

  return database.transaction(async (tx) => {
    await tx.execute(sql`SELECT pg_advisory_xact_lock(${BOOTSTRAP_ADVISORY_LOCK_ID})`);

    const countRows = await tx.select({ total: count() }).from(users);
    const total = Number(countRows[0]?.total ?? 0);
    if (total > 0) {
      throw new HttpAuthError(
        403,
        'Initial setup has already been completed',
        'BOOTSTRAP_DISABLED',
      );
    }

    const [created] = await tx
      .insert(users)
      .values({
        email,
        name,
        passwordHash,
        role: 'iam_engineer',
      })
      .returning();

    const session = await createSession(created.id, tx);

    return {
      user: {
        id: created.id,
        email: created.email,
        name: created.name,
        role: created.role,
      },
      session,
    };
  });
}
