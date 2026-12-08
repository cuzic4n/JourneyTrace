import { asc } from 'drizzle-orm';
import { getDb, type Database } from '@/db';
import { users, type UserRole } from '@/db/schema';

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
