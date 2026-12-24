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
import type { PgUpdateSetSource } from 'drizzle-orm/pg-core';
import { and, asc, eq, gt, isNull, lt, ne, sql } from 'drizzle-orm';
import { Subject } from 'rxjs';
import { DB, type Db } from '../db/db.module.js';
import { channels, conversations, invites, loginAttempts, members, sessions, teams, users, type UserRole } from '../db/schema.js';
import type { AuthUser } from './auth.decorators.js';
import { PERMISSIONS, permissionsOf, type Permissions } from './permissions.js';

export const SESSION_TTL_MS = 30 * 86_400_000;
const SESSION_REFRESH_MS = 15 * 86_400_000;
const CACHE_TTL_MS = 15_000;
/** Wrong passwords allowed per username in each window. */
const MAX_FAILED = 10;
const INVITE_TTL_MS = 2 * 86_400_000;
const INVITE_GONE = 'This invite link was already used or has expired. Ask your team for a new one.';
/** Slows down anyone filling the database with fake teams. */
const MAX_NEW_TEAMS_PER_HOUR = 50;
/** Teams one person may own. */
const MAX_OWNED_TEAMS = 20;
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
  role: members.role,
  permissions: members.permissions,
  mustChangePassword: users.mustChangePassword,
  teamId: members.teamId,
};

/** Turns the saved differences into what the person can really do. */
function withPermissions<T extends { role: UserRole; permissions: Partial<Permissions> }>(row: T) {
  return { ...row, permissions: permissionsOf(row.role, row.permissions) };
}

@Injectable()
export class AuthService {
  /** Emits when sessions are revoked, so open sockets can be closed. */
  readonly revoked$ = new Subject<{ teamId: string; userId?: string; tokenHash?: string }>();
  /** Emits when someone's role or permissions change, so their open inbox can update. */
  readonly accessChanged$ = new Subject<{ teamId: string; userId: string }>();
  // Short cache so each API call doesn't hit the database for the session.
  private readonly cache = new Map<string, { user: AuthUser; expires: number; sessionExpiresAt: number }>();

  constructor(@Inject(DB) private readonly db: Db) {}

  // ---- Sessions ----

  async login(rawUsername: unknown, password: unknown, userAgent?: string) {
    const user = await this.checkLogin(rawUsername, password);
    const [active] = await this.activeTeams(user.id);
    if (!active) throw new UnauthorizedException('Your access is turned off. Ask the owner of your team.');
    return this.startSession(user.id, userAgent);
  }

  /** The account with this username and password. Counts wrong passwords. */
  private async checkLogin(rawUsername: unknown, password: unknown) {
    const username = typeof rawUsername === 'string' ? rawUsername.trim().toLowerCase() : '';
    const pw = typeof password === 'string' ? password : '';
    const [[user], [tries]] = await Promise.all([
      this.db.select().from(users).where(eq(users.username, username)),
      this.db
        .select()
        .from(loginAttempts)
        .where(and(eq(loginAttempts.username, username), gt(loginAttempts.resetAt, new Date()))),
    ]);
    if (tries && tries.failed >= MAX_FAILED) throw new HttpException('Too many wrong passwords. Try again in 5 minutes.', 429);

    const ok = await verify(user?.passwordHash ?? DUMMY_HASH, pw).catch(() => false);
    if (!user || !ok) {
      // Only real usernames, so random names can't fill the table.
      if (user) await this.countFailedLogin(username);
      throw new UnauthorizedException('Wrong username or password.');
    }
    if (tries) await this.db.delete(loginAttempts).where(eq(loginAttempts.username, username));
    return user;
  }

  /** Teams this person can open now. */
  private activeTeams(userId: string) {
    return this.db
      .select({ teamId: members.teamId, role: members.role })
      .from(members)
      .where(and(eq(members.userId, userId), isNull(members.disabledAt)))
      .orderBy(asc(members.createdAt));
  }

  /** Opens `teamId`, or else the team used last. */
  private async startSession(userId: string, userAgent?: string, teamId?: string) {
    const token = randomBytes(32).toString('base64url');
    await this.db.insert(sessions).values({
      tokenHash: hashToken(token),
      userId,
      teamId: teamId ?? null,
      expiresAt: new Date(Date.now() + SESSION_TTL_MS),
      userAgent: userAgent?.slice(0, 300) ?? null,
    });
    await this.db
      .update(users)
      .set({ lastLoginAt: new Date(), ...(teamId ? { lastTeamId: teamId } : {}) })
      .where(eq(users.id, userId));
    const session = await this.validate(token);
    if (!session) throw new UnauthorizedException('Your access is turned off. Ask the owner of your team.');
    return { token, user: session.user };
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
      .select({ ...publicUser, teamName: teams.name, expiresAt: sessions.expiresAt, openTeamId: sessions.teamId })
      .from(sessions)
      .innerJoin(users, eq(users.id, sessions.userId))
      .innerJoin(members, and(eq(members.userId, users.id), isNull(members.disabledAt)))
      .innerJoin(teams, eq(teams.id, members.teamId))
      .where(and(eq(sessions.tokenHash, tokenHash), gt(sessions.expiresAt, new Date())))
      // The open team; if access to it ended, the one used last, then the oldest.
      .orderBy(
        sql`${members.teamId} is not distinct from ${sessions.teamId} desc`,
        sql`${members.teamId} is not distinct from ${users.lastTeamId} desc`,
        asc(members.createdAt),
      )
      .limit(1);
    if (!row) {
      this.cache.delete(tokenHash);
      return null;
    }

    if (row.openTeamId !== row.teamId) {
      await this.db.update(sessions).set({ teamId: row.teamId }).where(eq(sessions.tokenHash, tokenHash));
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

    const { expiresAt: _, openTeamId: __, ...rest } = row;
    const user = withPermissions(rest);
    this.cache.set(tokenHash, { user, expires: now + CACHE_TTL_MS, sessionExpiresAt });
    return { user, tokenHash, refreshed };
  }

  /** The person as saved now, not up to 15 seconds ago. */
  async fresh(user: AuthUser, token: string | undefined) {
    this.dropCachedUser(user.id);
    const session = await this.validate(token);
    if (!session) throw new UnauthorizedException('Please log in.');
    return session.user;
  }

  async logout(user: AuthUser, tokenHash: string) {
    await this.db.delete(sessions).where(eq(sessions.tokenHash, tokenHash));
    this.cache.delete(tokenHash);
    this.revoked$.next({ teamId: user.teamId, tokenHash });
  }

  /** Log a user out everywhere (optionally keeping one session). */
  private async revokeUserSessions(userId: string, keepTokenHash?: string) {
    await this.db
      .delete(sessions)
      .where(and(eq(sessions.userId, userId), keepTokenHash ? ne(sessions.tokenHash, keepTokenHash) : undefined));
    for (const [key, entry] of this.cache) {
      if (entry.user.id === userId && key !== keepTokenHash) this.cache.delete(key);
    }
    // Each device may have another team open.
    const all = await this.db.select({ teamId: members.teamId }).from(members).where(eq(members.userId, userId));
    for (const { teamId } of all) this.revoked$.next({ teamId, userId });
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

  // ---- One person, many teams ----

  /** The teams this person can switch to, with unread messages in each. */
  async listTeams(user: AuthUser) {
    const unread = this.db
      .select({ n: sql<number>`coalesce(sum(${conversations.unreadCount}), 0)::int` })
      .from(conversations)
      .innerJoin(channels, eq(channels.id, conversations.channelId))
      .where(eq(channels.teamId, teams.id));
    const rows = await this.db
      .select({ id: teams.id, name: teams.name, role: members.role, unread: sql<number>`(${unread})` })
      .from(members)
      .innerJoin(teams, eq(teams.id, members.teamId))
      .where(and(eq(members.userId, user.id), isNull(members.disabledAt)))
      .orderBy(asc(members.createdAt));
    return { current: user.teamId, canCreate: this.signupOpen || rows.some((t) => t.role === 'owner'), teams: rows };
  }

  /**
   * Opens another team in this browser. The login token is replaced, so nothing that remembers
   * the old token for a moment can answer with the old team.
   */
  async openTeam(user: AuthUser, tokenHash: string, teamId: string, userAgent?: string) {
    if (!(await this.activeTeams(user.id)).some((t) => t.teamId === teamId)) throw new NotFoundException('Team not found.');
    const session = await this.startSession(user.id, userAgent, teamId);
    await this.logout(user, tokenHash);
    return session;
  }

  /** Another team for someone who has an account already. They become its owner. */
  async createTeam(user: AuthUser, tokenHash: string, rawName: unknown, userAgent?: string) {
    const name = this.parseTeamName(rawName);
    const owned = (await this.activeTeams(user.id)).filter((t) => t.role === 'owner').length;
    if (!owned && !this.signupOpen) throw new ForbiddenException('Only an owner can create another team.');
    if (owned >= MAX_OWNED_TEAMS) throw new ForbiddenException(`One person can own up to ${MAX_OWNED_TEAMS} teams.`);
    await this.assertNotTooManyNewTeams();
    const teamId = await this.db.transaction(async (tx) => {
      const [team] = await tx.insert(teams).values({ name }).returning({ id: teams.id });
      await tx.insert(members).values({ teamId: team.id, userId: user.id, role: 'owner' });
      return team.id;
    });
    return this.openTeam(user, tokenHash, teamId, userAgent);
  }

  /** Leave the open team and continue in another one. */
  async leaveTeam(user: AuthUser, tokenHash: string, userAgent?: string) {
    const next = (await this.activeTeams(user.id)).find((t) => t.teamId !== user.teamId);
    if (!next) throw new ForbiddenException('This is your only team, so you cannot leave it.');
    await this.db.transaction(async (tx) => {
      // One at a time, so two owners leaving at the same moment cannot leave the team without one.
      await tx.select({ id: teams.id }).from(teams).where(eq(teams.id, user.teamId)).for('update');
      const [me] = await tx.select({ role: members.role }).from(members).where(this.inTeam(user.teamId, user.id));
      if (me?.role === 'owner') await this.assertAnotherOwner(user.teamId, user.id, tx);
      await tx.delete(members).where(this.inTeam(user.teamId, user.id));
      await tx.delete(invites).where(and(eq(invites.teamId, user.teamId), eq(invites.createdBy, user.id)));
    });
    this.dropCachedUser(user.id);
    this.revoked$.next({ teamId: user.teamId, userId: user.id });
    return this.openTeam(user, tokenHash, next.teamId, userAgent);
  }

  private inTeam(teamId: string, userId: string) {
    return and(eq(members.teamId, teamId), eq(members.userId, userId));
  }

  private parseTeamName(raw: unknown) {
    const name = typeof raw === 'string' ? raw.trim().slice(0, 60) : '';
    if (!name) throw new BadRequestException('Team name cannot be empty.');
    return name;
  }

  private async assertNotTooManyNewTeams() {
    const [{ count }] = await this.db
      .select({ count: sql<number>`count(*)::int` })
      .from(teams)
      .where(gt(teams.createdAt, sql`now() - interval '1 hour'`));
    if (count >= MAX_NEW_TEAMS_PER_HOUR) throw new HttpException('Too many new teams right now. Try again in an hour.', 429);
  }

  // ---- Team management ----

  async listUsers(teamId: string) {
    const rows = await this.db
      .select({ ...publicUser, disabledAt: members.disabledAt, lastLoginAt: users.lastLoginAt, createdAt: members.createdAt })
      .from(members)
      .innerJoin(users, eq(users.id, members.userId))
      .where(eq(members.teamId, teamId))
      .orderBy(sql`case ${members.role} when 'owner' then 0 when 'admin' then 1 else 2 end`, asc(users.username));
    return rows.map(withPermissions);
  }

  // ---- New teams and invite links ----

  /** Anyone may create a team. Off unless ALLOW_SIGNUP=true, so a private copy stays private. */
  get signupOpen() {
    return process.env.ALLOW_SIGNUP?.trim() === 'true';
  }

  /** A new team with its first owner, already logged in. */
  async signup(input: { teamName: unknown; username: unknown; displayName: unknown; password: unknown }, userAgent?: string) {
    if (!this.signupOpen) throw new ForbiddenException('Creating new teams is turned off here.');
    const teamName = this.parseTeamName(input.teamName);
    const person = await this.newPerson(input);

    await this.assertNotTooManyNewTeams();

    const { id, teamId } = await this.db.transaction(async (tx) => {
      const [team] = await tx.insert(teams).values({ name: teamName }).returning({ id: teams.id });
      const id = await this.insertPerson(tx, person);
      await tx.insert(members).values({ teamId: team.id, userId: id, role: 'owner' });
      return { id, teamId: team.id };
    });
    return this.startSession(id, userAgent, teamId);
  }

  /** A link that lets one person join the team. The secret is returned once. */
  async createInvite(actor: AuthUser, rawRole: unknown) {
    const role = this.parseRole(rawRole ?? 'agent');
    this.assertCanAssign(actor, role);
    const token = randomBytes(32).toString('base64url');
    const expiresAt = new Date(Date.now() + INVITE_TTL_MS);
    await this.db.delete(invites).where(and(eq(invites.teamId, actor.teamId), lt(invites.expiresAt, new Date())));
    const [invite] = await this.db
      .insert(invites)
      .values({ teamId: actor.teamId, tokenHash: hashToken(token), role, createdBy: actor.id, expiresAt })
      .returning({ id: invites.id, role: invites.role, expiresAt: invites.expiresAt });
    return { ...invite, token };
  }

  /** Links nobody has used yet. */
  listInvites(teamId: string) {
    return this.db
      .select({ id: invites.id, role: invites.role, expiresAt: invites.expiresAt, createdBy: users.displayName })
      .from(invites)
      .innerJoin(users, eq(users.id, invites.createdBy))
      .where(and(eq(invites.teamId, teamId), gt(invites.expiresAt, new Date())))
      .orderBy(asc(invites.createdAt));
  }

  async cancelInvite(actor: AuthUser, id: string) {
    const mine = and(eq(invites.id, id), eq(invites.teamId, actor.teamId));
    const [invite] = await this.db.select({ role: invites.role }).from(invites).where(mine);
    if (!invite) throw new NotFoundException('Invite not found.');
    this.assertCanAssign(actor, invite.role);
    await this.db.delete(invites).where(mine);
  }

  private validInvite(token: unknown) {
    return and(eq(invites.tokenHash, hashToken(typeof token === 'string' ? token : '')), gt(invites.expiresAt, new Date()));
  }

  /** What the invited person sees before joining. */
  async checkInvite(token: unknown) {
    const [invite] = await this.db
      .select({ teamName: teams.name, role: invites.role })
      .from(invites)
      .innerJoin(teams, eq(teams.id, invites.teamId))
      .where(this.validInvite(token));
    if (!invite) throw new NotFoundException(INVITE_GONE);
    return invite;
  }

  /** Join with a new account. */
  async acceptInvite(token: unknown, input: { username: unknown; displayName: unknown; password: unknown }, userAgent?: string) {
    await this.checkInvite(token);
    const person = await this.newPerson(input);
    const { id, teamId } = await this.db.transaction(async (tx) => {
      const id = await this.insertPerson(tx, person);
      return { id, teamId: await this.useInvite(tx, token, id) };
    });
    return this.startSession(id, userAgent, teamId);
  }

  /** Join with an account that exists, by logging in to it. */
  async acceptInviteWithLogin(token: unknown, input: { username: unknown; password: unknown }, userAgent?: string) {
    await this.checkInvite(token);
    const user = await this.checkLogin(input.username, input.password);
    // Whoever gave out the temporary password still knows it.
    if (user.mustChangePassword) {
      throw new ForbiddenException('Log in and change your temporary password first. Then open this link again.');
    }
    const teamId = await this.db.transaction((tx) => this.useInvite(tx, token, user.id));
    return this.startSession(user.id, userAgent, teamId);
  }

  /** Join with the account that is logged in here. */
  async joinTeam(user: AuthUser, tokenHash: string, token: unknown, userAgent?: string) {
    const teamId = await this.db.transaction((tx) => this.useInvite(tx, token, user.id));
    return this.openTeam(user, tokenHash, teamId, userAgent);
  }

  /** Uses up the link and adds the person to its team. Run in a transaction: a refusal leaves the link unused. */
  private async useInvite(tx: Pick<Db, 'select' | 'insert' | 'delete'>, token: unknown, userId: string) {
    // Deleting it is what makes the link work once, even when opened twice at the same moment.
    const [invite] = await tx.delete(invites).where(this.validInvite(token)).returning();
    if (!invite) throw new NotFoundException(INVITE_GONE);
    // Nobody can give away more than they may do themselves, also not with a link.
    const [inviter] = await tx.select().from(members).where(this.inTeam(invite.teamId, invite.createdBy));
    if (!inviter || inviter.disabledAt) throw new NotFoundException(INVITE_GONE);
    const giver = permissionsOf(inviter.role, inviter.permissions);
    const usual = permissionsOf(invite.role, null);
    const permissions = Object.fromEntries(PERMISSIONS.filter((p) => usual[p] && !giver[p]).map((p) => [p, false]));
    const [joined] = await tx
      .insert(members)
      .values({ teamId: invite.teamId, userId, role: invite.role, permissions })
      .onConflictDoNothing()
      .returning({ teamId: members.teamId });
    if (!joined)
      throw new ConflictException('You are already in this team. If you cannot open it, ask its owner to turn your access on.');
    return invite.teamId;
  }

  private async newPerson(input: { username: unknown; displayName: unknown; password: unknown }) {
    const username = normalizeUsername(input.username);
    const displayName =
      typeof input.displayName === 'string' && input.displayName.trim() ? input.displayName.trim().slice(0, 60) : username;
    return { username, displayName, passwordHash: await hash(checkPasswordStrength(input.password)) };
  }

  private async insertPerson(tx: Pick<Db, 'insert'>, values: { username: string; displayName: string; passwordHash: string }) {
    const [created] = await tx
      .insert(users)
      .values({ ...values, mustChangePassword: false })
      .onConflictDoNothing()
      .returning({ id: users.id });
    if (!created) throw new ConflictException(`Username "${values.username}" is already taken.`);
    return created.id;
  }

  async updateUser(
    actor: AuthUser,
    id: string,
    input: { displayName?: unknown; role?: unknown; disabled?: unknown; permissions?: unknown },
  ) {
    const target = await this.getManageableUser(actor, id);
    let displayName: string | undefined;
    const patch: PgUpdateSetSource<typeof members> = {};

    if (input.displayName !== undefined) {
      if (typeof input.displayName !== 'string' || !input.displayName.trim()) {
        throw new BadRequestException('Display name cannot be empty.');
      }
      if (target.id !== actor.id) await this.assertOnlyInThisTeam(target.id, 'change the name');
      displayName = input.displayName.trim().slice(0, 60);
    }
    if (input.role !== undefined) {
      const role = this.parseRole(input.role);
      if (target.id === actor.id) throw new ForbiddenException("You can't change your own role.");
      this.assertCanAssign(actor, role);
      if (target.role === 'owner' && role !== 'owner') await this.assertAnotherOwner(actor.teamId, target.id);
      patch.role = role;
      // A new role starts with that role's usual permissions.
      if (role !== target.role) patch.permissions = {};
    }
    if (input.permissions !== undefined) {
      if (input.role !== undefined) throw new BadRequestException('Change the role and the permissions one at a time.');
      const change = this.parsePermissions(actor, target, input.permissions);
      // Merged by the database, so two switches flipped at once both count.
      patch.permissions = sql`${members.permissions} || ${JSON.stringify(change)}::jsonb`;
    }
    if (input.disabled !== undefined) {
      if (target.id === actor.id) throw new ForbiddenException("You can't disable your own account.");
      if (input.disabled && target.role === 'owner') await this.assertAnotherOwner(actor.teamId, target.id);
      patch.disabledAt = input.disabled ? new Date() : null;
    }

    if (displayName) await this.db.update(users).set({ displayName }).where(eq(users.id, id));
    if (Object.keys(patch).length) await this.db.update(members).set(patch).where(this.inTeam(actor.teamId, id));
    const [row] = await this.db
      .select(publicUser)
      .from(members)
      .innerJoin(users, eq(users.id, members.userId))
      .where(this.inTeam(actor.teamId, id));
    if (!row) throw new NotFoundException('User not found.');
    const updated = withPermissions(row);
    this.dropCachedUser(id);
    // Someone who lost access, or lost the right to invite, leaves no open invite links behind.
    if (input.disabled || input.role !== undefined || !updated.permissions.team)
      await this.db.delete(invites).where(and(eq(invites.teamId, actor.teamId), eq(invites.createdBy, id)));
    if (input.disabled) {
      // Log out completely only when no other team is left; otherwise just close this team.
      if ((await this.activeTeams(id)).length) this.revoked$.next({ teamId: actor.teamId, userId: id });
      else await this.revokeUserSessions(id);
    }
    if (input.role !== undefined || input.permissions !== undefined)
      this.accessChanged$.next({ teamId: actor.teamId, userId: id });
    return updated;
  }

  async resetPassword(actor: AuthUser, id: string) {
    const target = await this.getManageableUser(actor, id);
    if (target.id === actor.id) throw new BadRequestException('Use "Change password" for your own account.');
    await this.assertOnlyInThisTeam(id, 'reset the password');
    // A new password lets the actor log in as this person, so it must not open anything extra.
    const theirs = permissionsOf(target.role, target.permissions);
    if (PERMISSIONS.some((p) => theirs[p] && !actor.permissions[p])) {
      throw new ForbiddenException('This person can do things you cannot. Ask an owner to reset the password.');
    }
    const password = temporaryPassword();
    await this.db
      .update(users)
      .set({ passwordHash: await hash(password), mustChangePassword: true })
      .where(eq(users.id, id));
    await this.revokeUserSessions(id);
    return { temporaryPassword: password };
  }

  /** The account belongs to the person, not to one team: a new password would also open their other teams. */
  private async assertOnlyInThisTeam(userId: string, what: string) {
    const all = await this.db.select({ teamId: members.teamId }).from(members).where(eq(members.userId, userId));
    if (all.length > 1) {
      throw new ForbiddenException(`This person is also in another team, so you cannot ${what}. They can do it themselves.`);
    }
  }

  /** Which switches to change, after checking the actor may change them. */
  private parsePermissions(actor: AuthUser, target: { id: string; role: UserRole }, raw: unknown) {
    if (target.id === actor.id) throw new ForbiddenException("You can't change your own permissions.");
    if (target.role === 'owner') throw new ForbiddenException('An owner can always do everything.');
    const entries = raw && typeof raw === 'object' && !Array.isArray(raw) ? Object.entries(raw) : [];
    if (!entries.length) throw new BadRequestException('No permission to change.');
    const change: Partial<Permissions> = {};
    for (const [key, on] of entries) {
      const p = PERMISSIONS.find((x) => x === key);
      if (!p || typeof on !== 'boolean') throw new BadRequestException('Unknown permission.');
      if (p === 'team' && target.role === 'agent') {
        throw new BadRequestException('Agents cannot manage people. Make this person an admin first.');
      }
      if (!actor.permissions[p]) throw new ForbiddenException('You can only change permissions you have yourself.');
      change[p] = on;
    }
    return change;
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
    const [target] = await this.db
      .select({ id: members.userId, role: members.role, permissions: members.permissions })
      .from(members)
      .where(this.inTeam(actor.teamId, id));
    if (!target) throw new NotFoundException('User not found.');
    if (actor.role === 'admin' && target.role !== 'agent' && target.id !== actor.id) {
      throw new ForbiddenException('Admins can only manage agents.');
    }
    return target;
  }

  private async assertAnotherOwner(teamId: string, exceptId: string, tx: Pick<Db, 'select'> = this.db) {
    const [{ count }] = await tx
      .select({ count: sql<number>`count(*)::int` })
      .from(members)
      .where(
        and(eq(members.teamId, teamId), eq(members.role, 'owner'), isNull(members.disabledAt), ne(members.userId, exceptId)),
      );
    if (!count) throw new ForbiddenException('There must always be at least one active owner.');
  }
}
