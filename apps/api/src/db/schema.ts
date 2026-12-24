import {
  boolean,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';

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
  createdAt: timestamp('created_at', { withTimezone: true })
    .notNull()
    .defaultNow(),
};

/** People who can log in to the inbox. There is no public sign-up. */
export const users = pgTable(
  'users',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    /** Stored lowercase; login is case-insensitive. */
    username: text('username').notNull(),
    displayName: text('display_name').notNull(),
    passwordHash: text('password_hash').notNull(),
    role: text('role').$type<UserRole>().notNull().default('agent'),
    /** Set when an owner/admin creates or resets the password. */
    mustChangePassword: boolean('must_change_password').notNull().default(true),
    disabledAt: timestamp('disabled_at', { withTimezone: true }),
    lastLoginAt: timestamp('last_login_at', { withTimezone: true }),
    ...timestamps,
  },
  (t) => [uniqueIndex('users_username_uq').on(t.username)],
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
    type: text('type').$type<ChannelType>().notNull(),
    name: text('name').notNull(),
    externalId: text('external_id').notNull(),
    // TODO: encrypt secrets (page tokens) before going to production.
    config: jsonb('config').$type<Record<string, unknown>>().notNull().default({}),
    ...timestamps,
  },
  (t) => [uniqueIndex('channels_type_external_uq').on(t.type, t.externalId)],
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
  ],
);

/** Telegram sticker sets offered in the inbox's sticker picker. Learned from chats or added by link. */
export const stickerSets = pgTable('sticker_sets', {
  name: text('name').primaryKey(),
  title: text('title'),
  addedAt: timestamp('added_at', { withTimezone: true }).notNull().defaultNow(),
});

/** Wrong passwords per username, so guessing stays slow even when several copies of the API run. */
export const loginAttempts = pgTable('login_attempts', {
  username: text('username').primaryKey(),
  failed: integer('failed').notNull().default(0),
  resetAt: timestamp('reset_at', { withTimezone: true }).notNull(),
});
