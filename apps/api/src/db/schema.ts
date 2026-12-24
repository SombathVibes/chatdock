import { sql } from 'drizzle-orm';
import { boolean, index, integer, jsonb, pgTable, primaryKey, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core';

export type ChannelType = 'telegram' | 'facebook';
export type ConversationType = 'private' | 'group';
export type MessageDirection = 'in' | 'out';
export type MessageType =
  | 'text'
  | 'photo'
  | 'sticker'
  | 'file'
  | 'voice'
  | 'video'
  /** Group events: bot added/removed, member joined/left, group renamed. */
  | 'system'
  /** Shared location or venue; coordinates are in `meta`. */
  | 'location'
  | 'other';
export type UserRole = 'owner' | 'admin' | 'agent';
/**
 * Features that can be switched on or off per person (see auth/permissions.ts):
 * reply = send messages, media = also files, voice and stickers, stickers = add or remove sticker sets,
 * channels = connect or remove the bot, Pages and groups, team = invite and manage agents.
 */
export type Permission = 'reply' | 'media' | 'stickers' | 'channels' | 'team';

/** Extra structured data for some message types. */
export interface MessageMeta {
  latitude?: number;
  longitude?: number;
  /** Venue name, e.g. "Aeon Mall Sen Sok". */
  title?: string;
  address?: string;
  /** Live location that keeps updating in Telegram. */
  live?: boolean;
  /** Sticker kind: static image (.webp), video (.webm) or animated Lottie (.tgs). */
  stickerFormat?: 'static' | 'video' | 'animated';
  /** Telegram sticker set the sticker belongs to (lets the picker offer the whole set). */
  stickerSet?: string;
  /** Original file name and size for documents. */
  fileName?: string;
  fileSize?: number;
}

const timestamps = {
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
};

/** One customer of ChatDock: its own people, bot, Pages and chats. Nothing is shared between teams. */
export const teams = pgTable('teams', {
  id: uuid('id').primaryKey().defaultRandom(),
  name: text('name').notNull(),
  ...timestamps,
});

const teamId = () =>
  uuid('team_id')
    .notNull()
    .references(() => teams.id, { onDelete: 'cascade' });

/** People who can log in. What they may do is set per team, in `members`. */
export const users = pgTable(
  'users',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    /** Stored lowercase; login is case-insensitive. */
    username: text('username').notNull(),
    displayName: text('display_name').notNull(),
    passwordHash: text('password_hash').notNull(),
    /** Set when an owner/admin creates or resets the password. */
    mustChangePassword: boolean('must_change_password').notNull().default(true),
    lastLoginAt: timestamp('last_login_at', { withTimezone: true }),
    /** The team to open at the next login. */
    lastTeamId: uuid('last_team_id').references(() => teams.id, { onDelete: 'set null' }),
    ...timestamps,
  },
  (t) => [uniqueIndex('users_username_uq').on(t.username)],
);

/** Who is in which team. One person can be in many teams, with a different role in each. */
export const members = pgTable(
  'members',
  {
    teamId: teamId(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    role: text('role').$type<UserRole>().notNull().default('agent'),
    /** Only what differs from the role's usual permissions. */
    permissions: jsonb('permissions').$type<Partial<Record<Permission, boolean>>>().notNull().default({}),
    /** Access to this team is turned off. Other teams are not affected. */
    disabledAt: timestamp('disabled_at', { withTimezone: true }),
    ...timestamps,
  },
  (t) => [primaryKey({ columns: [t.teamId, t.userId] }), index('members_user_idx').on(t.userId)],
);

/** One-time links to join a team. Only a SHA-256 hash of the link's secret is stored. */
export const invites = pgTable(
  'invites',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    teamId: teamId(),
    tokenHash: text('token_hash').notNull(),
    role: text('role').$type<UserRole>().notNull(),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    ...timestamps,
  },
  (t) => [uniqueIndex('invites_token_hash_uq').on(t.tokenHash), index('invites_team_idx').on(t.teamId)],
);

/** Login sessions. Only a SHA-256 hash of the cookie token is stored. */
export const sessions = pgTable(
  'sessions',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tokenHash: text('token_hash').notNull(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    /** The team open in this browser. */
    teamId: uuid('team_id').references(() => teams.id, { onDelete: 'set null' }),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    userAgent: text('user_agent'),
    ...timestamps,
  },
  (t) => [uniqueIndex('sessions_token_hash_uq').on(t.tokenHash), index('sessions_user_idx').on(t.userId)],
);

/** A connected account: one Telegram bot, one Facebook Page, etc. */
export const channels = pgTable(
  'channels',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    teamId: teamId(),
    type: text('type').$type<ChannelType>().notNull(),
    name: text('name').notNull(),
    externalId: text('external_id').notNull(),
    /** Receiving messages now. A disconnected channel keeps its chats. */
    active: boolean('active').notNull().default(true),
    /** Tokens in here are encrypted (see secret-box.ts). */
    config: jsonb('config').$type<Record<string, unknown>>().notNull().default({}),
    ...timestamps,
  },
  (t) => [
    uniqueIndex('channels_team_type_external_uq').on(t.teamId, t.type, t.externalId),
    // A bot or Page sends its messages to one team only. (Personal accounts, "biz:…", belong to a bot.)
    uniqueIndex('channels_active_uq')
      .on(t.type, t.externalId)
      .where(sql`${t.active} and ${t.externalId} not like 'biz:%'`),
  ],
);

/** A person on a platform (Telegram user, Facebook PSID). */
export const contacts = pgTable(
  'contacts',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    channelId: uuid('channel_id')
      .notNull()
      .references(() => channels.id, { onDelete: 'cascade' }),
    externalId: text('external_id').notNull(),
    name: text('name').notNull(),
    username: text('username'),
    avatarUrl: text('avatar_url'),
    ...timestamps,
  },
  (t) => [uniqueIndex('contacts_channel_external_uq').on(t.channelId, t.externalId)],
);

/** A chat thread: a private chat, a Telegram group, a Page inbox thread. */
export const conversations = pgTable(
  'conversations',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    channelId: uuid('channel_id')
      .notNull()
      .references(() => channels.id, { onDelete: 'cascade' }),
    externalId: text('external_id').notNull(),
    type: text('type').$type<ConversationType>().notNull(),
    title: text('title').notNull(),
    lastMessageAt: timestamp('last_message_at', { withTimezone: true }),
    lastMessagePreview: text('last_message_preview'),
    unreadCount: integer('unread_count').notNull().default(0),
    ...timestamps,
  },
  (t) => [
    uniqueIndex('conversations_channel_external_uq').on(t.channelId, t.externalId),
    index('conversations_last_message_idx').on(t.lastMessageAt),
  ],
);

export const messages = pgTable(
  'messages',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    conversationId: uuid('conversation_id')
      .notNull()
      .references(() => conversations.id, { onDelete: 'cascade' }),
    contactId: uuid('contact_id').references(() => contacts.id, {
      onDelete: 'set null',
    }),
    /** For replies sent from the inbox: which team member sent it. */
    sentByUserId: uuid('sent_by_user_id').references(() => users.id, { onDelete: 'set null' }),
    direction: text('direction').$type<MessageDirection>().notNull(),
    type: text('type').$type<MessageType>().notNull(),
    text: text('text'),
    /** Platform file reference (e.g. Telegram file_id) for media. */
    mediaRef: text('media_ref'),
    meta: jsonb('meta').$type<MessageMeta>(),
    /** Platform message id; used to ignore duplicate deliveries. */
    externalId: text('external_id').notNull(),
    sentAt: timestamp('sent_at', { withTimezone: true }).notNull(),
    ...timestamps,
  },
  (t) => [
    uniqueIndex('messages_conversation_external_uq').on(t.conversationId, t.externalId),
    index('messages_conversation_sent_idx').on(t.conversationId, t.sentAt),
    index('messages_media_ref_idx').on(t.mediaRef),
  ],
);

/** Telegram sticker sets offered in the inbox's sticker picker. Learned from chats or added by link. */
export const stickerSets = pgTable(
  'sticker_sets',
  {
    teamId: teamId(),
    name: text('name').notNull(),
    title: text('title'),
    addedAt: timestamp('added_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.teamId, t.name] })],
);

/** Wrong passwords per username, so guessing stays slow even when several copies of the API run. */
export const loginAttempts = pgTable('login_attempts', {
  username: text('username').primaryKey(),
  failed: integer('failed').notNull().default(0),
  resetAt: timestamp('reset_at', { withTimezone: true }).notNull(),
});
