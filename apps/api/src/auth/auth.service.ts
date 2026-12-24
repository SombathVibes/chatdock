import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  HttpException,
  Inject,
  Injectable,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { hash, verify } from '@node-rs/argon2';
import { createHash, randomBytes, randomInt } from 'node:crypto';
import { and, asc, eq, gt, isNull, ne, sql } from 'drizzle-orm';
import { Subject } from 'rxjs';
import { DB, type Db } from '../db/db.module.js';
import { loginAttempts, sessions, users, type UserRole } from '../db/schema.js';
import type { AuthUser } from './auth.decorators.js';

export const SESSION_TTL_MS = 30 * 86_400_000;
const SESSION_REFRESH_MS = 15 * 86_400_000;
const CACHE_TTL_MS = 15_000;
/** Wrong passwords allowed per username in each window. */
const MAX_FAILED = 10;
const USERNAME_RE = /^[a-z0-9_.]{3,32}$/;
// Used when the username doesn't exist, so a wrong username takes as long as a wrong password.
const DUMMY_HASH = await hash('dummy-password-for-timing');

export function hashToken(token: string) {
  return createHash('sha256').update(token).digest('hex');
}

export function normalizeUsername(raw: unknown) {
  const username = typeof raw === 'string' ? raw.trim().toLowerCase() : '';
  if (!USERNAME_RE.test(username)) {
    throw new BadRequestException('Username must be 3–32 characters: letters, numbers, dot or underscore.');
  }
  return username;
}

/** Any text is allowed; it just can't be empty. (The upper limit only guards the server.) */
export function checkPasswordStrength(password: unknown): string {
  if (typeof password !== 'string' || password.length === 0) {
    throw new BadRequestException('Password cannot be empty.');
  }
  if (password.length > 1000) throw new BadRequestException('Password is too long.');
  return password;
}

/** Readable temporary password, e.g. "kx7m-4pqa-tz9w". */
export function temporaryPassword() {
  const chars = 'abcdefghjkmnpqrstuvwxyz23456789';
  const part = () => Array.from({ length: 4 }, () => chars[randomInt(chars.length)]).join('');
  return `${part()}-${part()}-${part()}`;
}

const publicUser = {
  id: users.id,
  username: users.username,
  displayName: users.displayName,
  role: users.role,
  mustChangePassword: users.mustChangePassword,
};

@Injectable()
export class AuthService {
  /** Emits when sessions are revoked, so open sockets can be closed. */
  readonly revoked$ = new Subject<{ userId?: string; tokenHash?: string }>();
  // Short cache so each API call doesn't hit the database for the session.
  private readonly cache = new Map<string, { user: AuthUser; expires: number; sessionExpiresAt: number }>();

  constructor(@Inject(DB) private readonly db: Db) {}

  // ---- Sessions ----

  async login(rawUsername: unknown, password: unknown, userAgent?: string) {
    const username = typeof rawUsername === 'string' ? rawUsername.trim().toLowerCase() : '';
    const pw = typeof password === 'string' ? password : '';
    const [[user], [tries]] = await Promise.all([
      this.db.select().from(users).where(eq(users.username, username)),
      this.db.select().from(loginAttempts).where(and(eq(loginAttempts.username, username), gt(loginAttempts.resetAt, new Date()))),
    ]);
    if (tries && tries.failed >= MAX_FAILED) throw new HttpException('Too many wrong passwords. Try again in 5 minutes.', 429);

    const ok = await verify(user?.passwordHash ?? DUMMY_HASH, pw).catch(() => false);
    if (!user || !ok || user.disabledAt) {
      // Only real usernames, so random names can't fill the table.
      if (user) await this.countFailedLogin(username);
      throw new UnauthorizedException('Wrong username or password.');
    }
    if (tries) await this.db.delete(loginAttempts).where(eq(loginAttempts.username, username));

    const token = randomBytes(32).toString('base64url');
    await this.db.insert(sessions).values({
      tokenHash: hashToken(token),
      userId: user.id,
      expiresAt: new Date(Date.now() + SESSION_TTL_MS),
      userAgent: userAgent?.slice(0, 300) ?? null,
    });
    await this.db.update(users).set({ lastLoginAt: new Date() }).where(eq(users.id, user.id));
    return { token, user: this.toAuthUser(user) };
  }

  private async countFailedLogin(username: string) {
    await this.db
      .insert(loginAttempts)
      .values({ username, failed: 1, resetAt: sql`now() + interval '5 minutes'` })
      .onConflictDoUpdate({
        target: loginAttempts.username,
        set: {
          failed: sql`case when ${loginAttempts.resetAt} < now() then 1 else ${loginAttempts.failed} + 1 end`,
          resetAt: sql`case when ${loginAttempts.resetAt} < now() then now() + interval '5 minutes' else ${loginAttempts.resetAt} end`,
        },
      });
  }

  /** Returns the user for a session token, or null. Extends sessions that are past half-life. */
  async validate(token: string | undefined): Promise<{ user: AuthUser; tokenHash: string; refreshed: boolean } | null> {
    if (!token) return null;
    const tokenHash = hashToken(token);
    const now = Date.now();

    const cached = this.cache.get(tokenHash);
    if (cached && cached.expires > now && cached.sessionExpiresAt > now) {
      return { user: cached.user, tokenHash, refreshed: false };
    }

    const [row] = await this.db
      .select({ ...publicUser, expiresAt: sessions.expiresAt })
      .from(sessions)
      .innerJoin(users, eq(users.id, sessions.userId))
      .where(and(eq(sessions.tokenHash, tokenHash), gt(sessions.expiresAt, new Date()), isNull(users.disabledAt)));
    if (!row) {
      this.cache.delete(tokenHash);
      return null;
    }

    let sessionExpiresAt = row.expiresAt.getTime();
    let refreshed = false;
    if (sessionExpiresAt - now < SESSION_REFRESH_MS) {
      sessionExpiresAt = now + SESSION_TTL_MS;
      refreshed = true;
      await this.db
        .update(sessions)
        .set({ expiresAt: new Date(sessionExpiresAt) })
        .where(eq(sessions.tokenHash, tokenHash));
    }

    const { expiresAt: _, ...user } = row;
    this.cache.set(tokenHash, { user, expires: now + CACHE_TTL_MS, sessionExpiresAt });
    return { user, tokenHash, refreshed };
  }

  async logout(tokenHash: string) {
    await this.db.delete(sessions).where(eq(sessions.tokenHash, tokenHash));
    this.cache.delete(tokenHash);
    this.revoked$.next({ tokenHash });
  }

  /** Log a user out everywhere (optionally keeping one session). */
  async revokeUserSessions(userId: string, keepTokenHash?: string) {
    await this.db
      .delete(sessions)
      .where(and(eq(sessions.userId, userId), keepTokenHash ? ne(sessions.tokenHash, keepTokenHash) : undefined));
    for (const [key, entry] of this.cache) {
      if (entry.user.id === userId && key !== keepTokenHash) this.cache.delete(key);
    }
    this.revoked$.next({ userId });
  }

  private dropCachedUser(userId: string) {
    for (const [key, entry] of this.cache) if (entry.user.id === userId) this.cache.delete(key);
  }

  async changePassword(user: AuthUser, tokenHash: string, current: unknown, next: unknown) {
    const newPassword = checkPasswordStrength(next);
    const [row] = await this.db.select().from(users).where(eq(users.id, user.id));
    if (!row || !(await verify(row.passwordHash, typeof current === 'string' ? current : '').catch(() => false))) {
      throw new BadRequestException('Current password is wrong.');
    }
    await this.db
      .update(users)
      .set({ passwordHash: await hash(newPassword), mustChangePassword: false })
      .where(eq(users.id, user.id));
    // Other devices must log in again with the new password; this one stays.
    await this.revokeUserSessions(user.id, tokenHash);
    this.dropCachedUser(user.id);
  }

  // ---- Team management ----

  listUsers() {
    return this.db
      .select({ ...publicUser, disabledAt: users.disabledAt, lastLoginAt: users.lastLoginAt, createdAt: users.createdAt })
      .from(users)
      .orderBy(sql`case ${users.role} when 'owner' then 0 when 'admin' then 1 else 2 end`, asc(users.username));
  }

  async createUser(actor: AuthUser, input: { username: unknown; displayName: unknown; role: unknown }) {
    const username = normalizeUsername(input.username);
    const displayName = typeof input.displayName === 'string' && input.displayName.trim()
      ? input.displayName.trim().slice(0, 60)
      : username;
    const role = this.parseRole(input.role ?? 'agent');
    this.assertCanAssign(actor, role);

    const password = temporaryPassword();
    const [created] = await this.db
      .insert(users)
      .values({ username, displayName, role, passwordHash: await hash(password), mustChangePassword: true })
      .onConflictDoNothing()
      .returning(publicUser);
    if (!created) throw new ConflictException(`Username "${username}" is already taken.`);
    return { user: created, temporaryPassword: password };
  }

  async updateUser(actor: AuthUser, id: string, input: { displayName?: unknown; role?: unknown; disabled?: unknown }) {
    const target = await this.getManageableUser(actor, id);
    const patch: Partial<typeof users.$inferInsert> = {};

    if (input.displayName !== undefined) {
      if (typeof input.displayName !== 'string' || !input.displayName.trim()) {
        throw new BadRequestException('Display name cannot be empty.');
      }
      patch.displayName = input.displayName.trim().slice(0, 60);
    }
    if (input.role !== undefined) {
      const role = this.parseRole(input.role);
      if (target.id === actor.id) throw new ForbiddenException("You can't change your own role.");
      this.assertCanAssign(actor, role);
      if (target.role === 'owner' && role !== 'owner') await this.assertAnotherOwner(target.id);
      patch.role = role;
    }
    if (input.disabled !== undefined) {
      if (target.id === actor.id) throw new ForbiddenException("You can't disable your own account.");
      if (input.disabled && target.role === 'owner') await this.assertAnotherOwner(target.id);
      patch.disabledAt = input.disabled ? new Date() : null;
    }

    const [updated] = await this.db.update(users).set(patch).where(eq(users.id, id)).returning(publicUser);
    this.dropCachedUser(id);
    if (input.disabled) await this.revokeUserSessions(id);
    return updated;
  }

  async resetPassword(actor: AuthUser, id: string) {
    const target = await this.getManageableUser(actor, id);
    if (target.id === actor.id) throw new BadRequestException('Use "Change password" for your own account.');
    const password = temporaryPassword();
    await this.db
      .update(users)
      .set({ passwordHash: await hash(password), mustChangePassword: true })
      .where(eq(users.id, id));
    await this.revokeUserSessions(id);
    return { temporaryPassword: password };
  }

  private parseRole(raw: unknown): UserRole {
    if (raw === 'owner' || raw === 'admin' || raw === 'agent') return raw;
    throw new BadRequestException('Role must be owner, admin or agent.');
  }

  /** Owners can assign any role; admins can only create or manage agents. */
  private assertCanAssign(actor: AuthUser, role: UserRole) {
    if (actor.role === 'owner') return;
    if (actor.role === 'admin' && role === 'agent') return;
    throw new ForbiddenException('Only an owner can give the admin or owner role.');
  }

  private async getManageableUser(actor: AuthUser, id: string) {
    const [target] = await this.db.select().from(users).where(eq(users.id, id));
    if (!target) throw new NotFoundException('User not found.');
    if (actor.role === 'admin' && target.role !== 'agent' && target.id !== actor.id) {
      throw new ForbiddenException('Admins can only manage agents.');
    }
    return target;
  }

  private async assertAnotherOwner(exceptId: string) {
    const [{ count }] = await this.db
      .select({ count: sql<number>`count(*)::int` })
      .from(users)
      .where(and(eq(users.role, 'owner'), isNull(users.disabledAt), ne(users.id, exceptId)));
    if (!count) throw new ForbiddenException('There must always be at least one active owner.');
  }

  private toAuthUser(u: typeof users.$inferSelect): AuthUser {
    return {
      id: u.id,
      username: u.username,
      displayName: u.displayName,
      role: u.role,
      mustChangePassword: u.mustChangePassword,
    };
  }
}
