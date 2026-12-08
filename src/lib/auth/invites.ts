import crypto from 'node:crypto';
import { and, desc, eq, isNull, sql } from 'drizzle-orm';
import { getDb, type Database } from '@/db';
import { invites, users, type UserRole } from '@/db/schema';
import { hashPassword } from './password';
import { HttpRequestError, type SessionUser } from './rbac';
import { createSession } from './session';

export const DEFAULT_INVITE_TTL_MS = 7 * 24 * 60 * 60 * 1000;

export interface SafeInviteRecord {
  id: string;
  email: string;
  role: UserRole;
  invitedBy: string;
  expiresAt: Date;
  usedAt: Date | null;
  createdAt: Date;
}

export type InvitePreview =
  | { status: 'valid'; email: string; role: UserRole; expiresAt: Date }
  | { status: 'invalid' | 'used' | 'expired'; email?: string };

/** Generates a 256-bit URL-safe invite token. */
export function generateInviteToken(): string {
  return crypto.randomBytes(32).toString('base64url');
}

/** Computes the SHA-256 hex digest stored in `invites.token_hash`. */
export function hashInviteToken(token: string): string {
  return crypto.createHash('sha256').update(token, 'utf8').digest('hex');
}

function isPgUniqueViolation(err: unknown): boolean {
  let current: unknown = err;
  for (let depth = 0; depth < 6 && typeof current === 'object' && current !== null; depth++) {
    if ('code' in current && (current as { code?: unknown }).code === '23505') {
      return true;
    }
    current = 'cause' in current ? (current as { cause?: unknown }).cause : null;
  }
  return false;
}

/** Creates an invite record storing only the SHA-256 token hash and returns the raw token once. */
export async function createInvite(
  input: { email: string; role: UserRole; invitedBy: string; ttlMs?: number },
  db?: Database,
): Promise<{ invite: SafeInviteRecord; token: string }> {
  const database = db ?? getDb();
  const email = input.email.trim().toLowerCase();

  const existingUsers = await database
    .select({ id: users.id })
    .from(users)
    .where(eq(users.email, email));
  if (existingUsers.length > 0) {
    throw new HttpRequestError(
      409,
      'A user account with this email already exists',
      'USER_ALREADY_EXISTS',
    );
  }

  const token = generateInviteToken();
  const tokenHash = hashInviteToken(token);
  const expiresAt = new Date(Date.now() + (input.ttlMs ?? DEFAULT_INVITE_TTL_MS));

  const [created] = await database
    .insert(invites)
    .values({
      tokenHash,
      email,
      role: input.role,
      invitedBy: input.invitedBy,
      expiresAt,
    })
    .returning({
      id: invites.id,
      email: invites.email,
      role: invites.role,
      invitedBy: invites.invitedBy,
      expiresAt: invites.expiresAt,
      usedAt: invites.usedAt,
      createdAt: invites.createdAt,
    });

  return { invite: created, token };
}

/** Lists invites without exposing `tokenHash`. */
export async function listInvites(db?: Database): Promise<SafeInviteRecord[]> {
  const database = db ?? getDb();
  return database
    .select({
      id: invites.id,
      email: invites.email,
      role: invites.role,
      invitedBy: invites.invitedBy,
      expiresAt: invites.expiresAt,
      usedAt: invites.usedAt,
      createdAt: invites.createdAt,
    })
    .from(invites)
    .orderBy(desc(invites.createdAt));
}

/** Checks invite status for rendering `/invite/[token]` without consuming the invite. */
export async function getInvitePreviewByToken(
  token: string,
  db?: Database,
): Promise<InvitePreview> {
  if (!token || typeof token !== 'string') {
    return { status: 'invalid' };
  }

  const database = db ?? getDb();
  const tokenHash = hashInviteToken(token.trim());
  const rows = await database
    .select({
      email: invites.email,
      role: invites.role,
      expiresAt: invites.expiresAt,
      usedAt: invites.usedAt,
    })
    .from(invites)
    .where(eq(invites.tokenHash, tokenHash));

  const invite = rows[0];
  if (!invite) {
    return { status: 'invalid' };
  }
  if (invite.usedAt !== null) {
    return { status: 'used', email: invite.email };
  }
  if (invite.expiresAt.getTime() <= Date.now()) {
    return { status: 'expired', email: invite.email };
  }
  return {
    status: 'valid',
    email: invite.email,
    role: invite.role,
    expiresAt: invite.expiresAt,
  };
}

/**
 * Atomically consumes an unused, non-expired invite inside a DB transaction and creates
 * the invited user with the invite's stored `email` and `role` (never client-supplied role).
 */
export async function acceptInvite(
  input: { token: string; name: string; password: string },
  db?: Database,
): Promise<{
  user: SessionUser;
  session: { token: string; sessionId: string; expiresAt: Date };
}> {
  const database = db ?? getDb();
  const token = input.token.trim();
  const name = input.name.trim();
  const tokenHash = hashInviteToken(token);
  const passwordHash = await hashPassword(input.password);

  return database.transaction(async (tx) => {
    const now = new Date();
    const consumed = await tx
      .update(invites)
      .set({ usedAt: now })
      .where(
        and(
          eq(invites.tokenHash, tokenHash),
          isNull(invites.usedAt),
          sql`${invites.expiresAt} > NOW()`,
        ),
      )
      .returning();

    const invite = consumed[0];
    if (!invite) {
      const existing = await tx
        .select({
          usedAt: invites.usedAt,
          expiresAt: invites.expiresAt,
        })
        .from(invites)
        .where(eq(invites.tokenHash, tokenHash));

      const record = existing[0];
      if (!record) {
        throw new HttpRequestError(400, 'Invalid invite token', 'INVALID_INVITE');
      }
      if (record.usedAt !== null) {
        throw new HttpRequestError(410, 'This invite link has already been used', 'INVITE_USED');
      }
      throw new HttpRequestError(410, 'This invite link has expired', 'INVITE_EXPIRED');
    }

    let createdUser;
    try {
      const [inserted] = await tx
        .insert(users)
        .values({
          email: invite.email,
          name,
          passwordHash,
          role: invite.role,
        })
        .returning();
      createdUser = inserted;
    } catch (err) {
      if (isPgUniqueViolation(err)) {
        throw new HttpRequestError(
          409,
          'An account with this email already exists',
          'USER_ALREADY_EXISTS',
        );
      }
      throw err;
    }

    const session = await createSession(createdUser.id, tx);

    return {
      user: {
        id: createdUser.id,
        email: createdUser.email,
        name: createdUser.name,
        role: createdUser.role,
      },
      session,
    };
  });
}
