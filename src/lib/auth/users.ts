import { asc, eq } from 'drizzle-orm';
import { getDb, type Database } from '@/db';
import { users, type UserRole } from '@/db/schema';
import { HttpRequestError } from '@/lib/auth/rbac';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface SafeUserRecord {
  id: string;
  email: string;
  name: string;
  role: UserRole;
  createdAt: Date;
}

/** Lists all team member accounts without exposing `passwordHash`. */
export async function listUsersSafe(db?: Database): Promise<SafeUserRecord[]> {
  const database = db ?? getDb();
  return database
    .select({
      id: users.id,
      email: users.email,
      name: users.name,
      role: users.role,
      createdAt: users.createdAt,
    })
    .from(users)
    .orderBy(asc(users.createdAt));
}

export interface UpdateUserRoleInput {
  userId: string;
  role: UserRole;
  actorId: string;
}

export interface UpdateUserRoleResult {
  previousRole: UserRole;
  user: SafeUserRecord;
}

/**
 * Updates another user's RBAC role while preventing self-demotion and ensuring
 * at least one `iam_engineer` remains in the system.
 */
export async function updateUserRole(
  input: UpdateUserRoleInput,
  db?: Database,
): Promise<UpdateUserRoleResult> {
  const cleanId = input.userId.trim();
  if (!UUID_RE.test(cleanId)) {
    throw new HttpRequestError(400, 'Invalid user ID.', 'INVALID_USER_ID');
  }

  const database = db ?? getDb();
  const [target] = await database
    .select({
      id: users.id,
      email: users.email,
      name: users.name,
      role: users.role,
      createdAt: users.createdAt,
    })
    .from(users)
    .where(eq(users.id, cleanId))
    .limit(1);

  if (!target) {
    throw new HttpRequestError(404, 'User not found.', 'USER_NOT_FOUND');
  }

  if (target.id === input.actorId && input.role !== 'iam_engineer') {
    throw new HttpRequestError(
      400,
      'You cannot demote your own IAM Engineer account.',
      'SELF_DEMOTION_FORBIDDEN',
    );
  }

  if (target.role === 'iam_engineer' && input.role !== 'iam_engineer') {
    const engineers = await database
      .select({ id: users.id })
      .from(users)
      .where(eq(users.role, 'iam_engineer'));
    if (engineers.length <= 1) {
      throw new HttpRequestError(
        400,
        'Cannot demote the last remaining IAM Engineer.',
        'LAST_ENGINEER_FORBIDDEN',
      );
    }
  }

  if (target.role === input.role) {
    return {
      previousRole: target.role,
      user: target,
    };
  }

  const [updated] = await database
    .update(users)
    .set({ role: input.role })
    .where(eq(users.id, target.id))
    .returning({
      id: users.id,
      email: users.email,
      name: users.name,
      role: users.role,
      createdAt: users.createdAt,
    });

  return {
    previousRole: target.role,
    user: updated!,
  };
}
