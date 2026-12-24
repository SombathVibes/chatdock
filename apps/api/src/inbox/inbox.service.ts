import { Inject, Injectable, NotFoundException } from '@nestjs/common';
import { and, asc, desc, eq, sql } from 'drizzle-orm';
import { DB, type Db } from '../db/db.module.js';
import {
  channels,
  contacts,
  users,
  conversations,
  messages,
  type ChannelType,
  type ConversationType,
  type MessageDirection,
  type MessageMeta,
  type MessageType,
  stickerSets,
} from '../db/schema.js';
import { InboxGateway } from './inbox.gateway.js';

const isBusiness = sql<boolean>`(${channels.type} = 'telegram' and ${channels.externalId} like 'biz:%')`;

export interface IncomingMessage {
  channelId: string;
  /** 'out' for a reply the account sent outside the inbox (e.g. from Meta Business Suite). */
  direction?: MessageDirection;
  conversation: { externalId: string; type: ConversationType; title: string };
  contact?: { externalId: string; name: string; username?: string | null; avatarUrl?: string | null };
  message: {
    externalId: string;
    type: MessageType;
    text?: string | null;
    mediaRef?: string | null;
    meta?: MessageMeta | null;
    sentAt: Date;
  };
}

export interface OutgoingMessage {
  externalId: string;
  sentByUserId?: string | null;
  type: MessageType;
  text?: string | null;
  mediaRef?: string | null;
  meta?: MessageMeta | null;
  sentAt?: Date;
}

function preview(type: MessageType, text?: string | null) {
  if (type === 'location') return `📍 ${text ?? 'Location'}`.slice(0, 120);
  if (type === 'voice' && !text) return '🎤 Voice message';
  if (type === 'photo' && !text) return '🖼️ Photo';
  if (type === 'video' && !text) return '🎬 Video';
  if (text) return text.slice(0, 120);
  return type === 'text' ? '' : `[${type}]`;
}

@Injectable()
export class InboxService {
  constructor(
    @Inject(DB) private readonly db: Db,
    private readonly gateway: InboxGateway,
  ) {
    this.queries = this.prepareQueries();
  }

  private readonly queries: ReturnType<InboxService['prepareQueries']>;

  /** Create or update the channel record for a connected account. */
  async upsertChannel(input: {
    type: ChannelType;
    externalId: string;
    name: string;
    config?: Record<string, unknown>;
  }) {
    const [row] = await this.db
      .insert(channels)
      .values({ ...input, config: input.config ?? {} })
      .onConflictDoUpdate({
        target: [channels.type, channels.externalId],
        set: { name: input.name, ...(input.config ? { config: input.config } : {}) },
      })
      .returning();
    return row;
  }

  /**
   * Telegram gives a group a new id when it is upgraded to a supergroup.
   * Move the conversation to the new id so its history stays in one thread.
   */
  async migrateConversation(channelId: string, fromExternalId: string, toExternalId: string) {
    await this.db
      .update(conversations)
      .set({ externalId: toExternalId })
      .where(and(eq(conversations.channelId, channelId), eq(conversations.externalId, fromExternalId)));
  }

  /** Channels of one platform, with their stored settings (e.g. encrypted Page tokens). */
  channelsOfType(type: ChannelType) {
    return this.db.select().from(channels).where(eq(channels.type, type));
  }

  async setChannelConfig(id: string, config: Record<string, unknown>) {
    await this.db.update(channels).set({ config }).where(eq(channels.id, id));
  }

  /** Per channel: number of chats, unread messages and the latest message time. */
  channelStats() {
    return this.db
      .select({
        channelId: conversations.channelId,
        chats: sql<number>`count(*)::int`,
        unread: sql<number>`coalesce(sum(${conversations.unreadCount}), 0)::int`,
        lastMessageAt: sql<string | null>`max(${conversations.lastMessageAt})`,
      })
      .from(conversations)
      .groupBy(conversations.channelId);
  }

  /** Group chats of one channel (Telegram groups the bot is in), newest first. */
  groupsOf(channelId: string) {
    return this.db
      .select({
        id: conversations.id,
        externalId: conversations.externalId,
        title: conversations.title,
        unreadCount: conversations.unreadCount,
        lastMessageAt: conversations.lastMessageAt,
      })
      .from(conversations)
      .where(and(eq(conversations.channelId, channelId), eq(conversations.type, 'group')))
      .orderBy(sql`${conversations.lastMessageAt} desc nulls last`);
  }

  /** Tell open inboxes to reload their channel list. */
  notifyChannelsChanged() {
    this.gateway.emit('channels:changed', {});
  }

  /** What we saved about a person on a channel. */
  async contactOf(channelId: string, externalId: string) {
    const [row] = await this.db
      .select({ name: contacts.name, avatarUrl: contacts.avatarUrl })
      .from(contacts)
      .where(and(eq(contacts.channelId, channelId), eq(contacts.externalId, externalId)));
    return row ?? null;
  }

  async conversationById(id: string) {
    const [row] = await this.db.select().from(conversations).where(eq(conversations.id, id));
    return row ?? null;
  }

  listChannels() {
    return this.db
      .select({
        id: channels.id,
        type: channels.type,
        name: channels.name,
        externalId: channels.externalId,
        /** A personal Telegram account rather than the bot itself. */
        business: isBusiness,
      })
      .from(channels)
      // Personal accounts nobody approved are only shown on the Channels page.
      .where(
        sql`(not ${isBusiness} or ${channels.config}->'business'->>'status' = 'approved'
          or exists (select 1 from conversations c where c.channel_id = ${channels.id}))`,
      )
      .orderBy(asc(channels.createdAt));
  }

  /** Save a message that arrived from a platform and notify the UI. */
  async ingestIncoming(input: IncomingMessage) {
    const { channelId, message } = input;

    let contactId: string | null = null;
    if (input.contact) {
      const [contact] = await this.db
        .insert(contacts)
        .values({ channelId, ...input.contact })
        .onConflictDoUpdate({
          target: [contacts.channelId, contacts.externalId],
          set: {
            name: input.contact.name,
            username: input.contact.username ?? null,
            ...(input.contact.avatarUrl ? { avatarUrl: input.contact.avatarUrl } : {}),
          },
        })
        .returning({ id: contacts.id });
      contactId = contact.id;
    }

    const [conversation] = await this.db
      .insert(conversations)
      .values({ channelId, ...input.conversation })
      .onConflictDoUpdate({
        target: [conversations.channelId, conversations.externalId],
        set: { title: input.conversation.title, type: input.conversation.type },
      })
      .returning({ id: conversations.id });

    const [saved] = await this.db
      .insert(messages)
      .values({
        conversationId: conversation.id,
        contactId,
        direction: input.direction ?? 'in',
        type: message.type,
        text: message.text ?? null,
        mediaRef: message.mediaRef ?? null,
        meta: message.meta ?? null,
        externalId: message.externalId,
        sentAt: message.sentAt,
      })
      .onConflictDoNothing()
      .returning({ id: messages.id });

    // Duplicate delivery: already stored, nothing to do.
    if (!saved) return;

    await this.db
      .update(conversations)
      .set({
        lastMessageAt: message.sentAt,
        lastMessagePreview: preview(message.type, message.text),
        // Join/leave notices and our own side's messages don't count as unread.
        ...(message.type === 'system' || input.direction === 'out'
          ? {}
          : { unreadCount: sql`${conversations.unreadCount} + 1` }),
      })
      .where(eq(conversations.id, conversation.id));

    await this.broadcast(conversation.id, saved.id);
  }

  /** Save a message we sent through a platform and notify the UI. */
  /** Offer this sticker set in the picker (learned from stickers people send). */
  async rememberStickerSet(name: string, title?: string) {
    await this.db
      .insert(stickerSets)
      .values({ name, title: title ?? null })
      .onConflictDoNothing()
      .catch(() => {});
  }

  async recordOutgoing(conversationId: string, out: OutgoingMessage) {
    const sentAt = out.sentAt ?? new Date();
    const [saved] = await this.db
      .insert(messages)
      .values({
        conversationId,
        direction: 'out',
        sentByUserId: out.sentByUserId ?? null,
        type: out.type,
        text: out.text ?? null,
        mediaRef: out.mediaRef ?? null,
        meta: out.meta ?? null,
        externalId: out.externalId,
        sentAt,
      })
      // Facebook may deliver the echo of our reply before the send call returns: keep one copy.
      .onConflictDoUpdate({
        target: [messages.conversationId, messages.externalId],
        set: { sentByUserId: out.sentByUserId ?? null, mediaRef: out.mediaRef ?? null },
      })
      .returning({ id: messages.id });

    await this.db
      .update(conversations)
      .set({ lastMessageAt: sentAt, lastMessagePreview: preview(out.type, out.text) })
      .where(eq(conversations.id, conversationId));

    return this.broadcast(conversationId, saved.id);
  }

  private async broadcast(conversationId: string, messageId: string) {
    const conversation = await this.getConversation(conversationId);
    const message = await this.getMessage(messageId);
    this.gateway.emit('message:new', { conversation, message });
    return message;
  }

  private conversationSelect() {
    return this.db
      .select({
        id: conversations.id,
        type: conversations.type,
        title: conversations.title,
        externalId: conversations.externalId,
        lastMessageAt: conversations.lastMessageAt,
        lastMessagePreview: conversations.lastMessagePreview,
        unreadCount: conversations.unreadCount,
        /** The person's photo, in a private chat. */
        avatarRef: contacts.avatarUrl,
        channel: {
          id: channels.id,
          type: channels.type,
          name: channels.name,
          business: isBusiness,
        },
      })
      .from(conversations)
      .innerJoin(channels, eq(channels.id, conversations.channelId))
      .leftJoin(
        contacts,
        and(
          eq(conversations.type, 'private'),
          eq(contacts.channelId, conversations.channelId),
          eq(contacts.externalId, conversations.externalId),
        ),
      );
  }

  /** Prepared statements: Postgres parses and plans these once per connection. */
  private prepareQueries() {
    return {
      listConversations: this.conversationSelect()
        .orderBy(sql`${conversations.lastMessageAt} desc nulls last`)
        .limit(sql.placeholder('limit'))
        .prepare('list_conversations'),

      listMessages: this.messageSelect()
        .where(eq(messages.conversationId, sql.placeholder('conversationId')))
        .orderBy(desc(messages.sentAt), desc(messages.id))
        .limit(sql.placeholder('limit'))
        .prepare('list_messages'),

      listMessagesBefore: this.messageSelect()
        .where(
          and(
            eq(messages.conversationId, sql.placeholder('conversationId')),
            // Keyset pagination on (sent_at, id): stable even when timestamps tie.
            sql`(${messages.sentAt}, ${messages.id}) < (select m.sent_at, m.id from messages m where m.id = ${sql.placeholder('before')})`,
          ),
        )
        .orderBy(desc(messages.sentAt), desc(messages.id))
        .limit(sql.placeholder('limit'))
        .prepare('list_messages_before'),
    };
  }

  listConversations(limit = 200) {
    return this.queries.listConversations.execute({ limit });
  }

  async getConversation(id: string) {
    const [row] = await this.conversationSelect().where(eq(conversations.id, id));
    if (!row) throw new NotFoundException('Conversation not found');
    return row;
  }

  private messageSelect() {
    return this.db
      .select({
        id: messages.id,
        conversationId: messages.conversationId,
        direction: messages.direction,
        type: messages.type,
        text: messages.text,
        mediaRef: messages.mediaRef,
        meta: messages.meta,
        sentAt: messages.sentAt,
        sender: { name: contacts.name, username: contacts.username },
        sentBy: { id: users.id, displayName: users.displayName },
      })
      .from(messages)
      .leftJoin(contacts, eq(contacts.id, messages.contactId))
      .leftJoin(users, eq(users.id, messages.sentByUserId));
  }

  private async getMessage(id: string) {
    const [row] = await this.messageSelect().where(eq(messages.id, id));
    return row;
  }

  /** Newest `limit` messages (oldest first), or the page before message `before`. */
  async listMessages(conversationId: string, opts: { before?: string; limit?: number } = {}) {
    const limit = opts.limit ?? 50;
    const rows = opts.before
      ? await this.queries.listMessagesBefore.execute({ conversationId, before: opts.before, limit })
      : await this.queries.listMessages.execute({ conversationId, limit });
    return rows.reverse();
  }

  async markRead(conversationId: string) {
    await this.db
      .update(conversations)
      .set({ unreadCount: 0 })
      .where(eq(conversations.id, conversationId));
    this.gateway.emit('conversation:read', { conversationId });
  }

  async getChannelForConversation(conversationId: string) {
    const [row] = await this.db
      .select({ channel: channels, conversation: conversations })
      .from(conversations)
      .innerJoin(channels, eq(channels.id, conversations.channelId))
      .where(eq(conversations.id, conversationId));
    if (!row) throw new NotFoundException('Conversation not found');
    return row;
  }
}
