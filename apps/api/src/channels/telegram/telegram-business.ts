import type { Logger } from '@nestjs/common';
import type { BusinessConnection } from 'grammy/types';
import type { InboxService } from '../../inbox/inbox.service.js';

/** Channel external ids of personal accounts: "biz:<Telegram user id>". */
export const BUSINESS_PREFIX = 'biz:';

/**
 * - pending: someone connected the bot to their account; an owner/admin must approve it.
 * - approved: messages come in.
 * - removed: turned off in ChatDock; messages are ignored.
 */
export type BusinessStatus = 'pending' | 'approved' | 'removed';

export interface BusinessAccount {
  channelId: string;
  /** The Telegram user who owns the account. */
  ownerId: number;
  name: string;
  username: string | null;
  connectionId: string;
  /** The bot these ids belong to: another bot cannot use this connection. */
  botId: number;
  /** Connected on Telegram's side right now. */
  enabled: boolean;
  /** The account owner allows the bot to reply. */
  canReply: boolean;
  status: BusinessStatus;
}

/**
 * Personal Telegram accounts connected to the bot (Telegram's "Secretary Mode").
 * Any Telegram user can connect their account to a bot, so new ones wait for approval
 * and nothing they receive is saved before that.
 */
export class TelegramBusiness {
  private readonly accounts = new Map<string, BusinessAccount>();

  constructor(
    private readonly inbox: InboxService,
    private readonly logger: Logger,
    private readonly teamId: string,
  ) {}

  /** Read the saved accounts of this bot. */
  async load(botId: number) {
    const rows = await this.inbox.channelsOfType(this.teamId, 'telegram');
    // No await below: other requests never see a half-filled list.
    this.accounts.clear();
    for (const row of rows) {
      const saved = row.config?.business as Omit<BusinessAccount, 'channelId'> | undefined;
      if (!row.externalId.startsWith(BUSINESS_PREFIX) || saved?.botId !== botId) continue;
      this.accounts.set(row.id, { ...saved, channelId: row.id });
    }
  }

  list() {
    return [...this.accounts.values()];
  }

  get(channelId: string) {
    return this.accounts.get(channelId);
  }

  byConnection(connectionId: string) {
    return this.list().find((a) => a.connectionId === connectionId);
  }

  /** Telegram says an account was connected, changed or disconnected. */
  async update(conn: BusinessConnection, botId: number) {
    const known = this.list().find((a) => a.ownerId === conn.user.id);
    // A late notice about an older connection must not switch off the current one.
    if (known && !conn.is_enabled && known.connectionId !== conn.id) return known;

    let status: BusinessStatus = known?.status ?? 'pending';
    // Removed here, then connected again in Telegram: ask again.
    if (status === 'removed' && conn.is_enabled && (known?.connectionId !== conn.id || !known.enabled)) status = 'pending';

    const name = [conn.user.first_name, conn.user.last_name].filter(Boolean).join(' ') || String(conn.user.id);
    const business: Omit<BusinessAccount, 'channelId'> = {
      ownerId: conn.user.id,
      name,
      username: conn.user.username ?? null,
      connectionId: conn.id,
      botId,
      enabled: conn.is_enabled,
      canReply: Boolean(conn.rights?.can_reply),
      status,
    };
    const channel = await this.inbox.upsertChannel({
      teamId: this.teamId,
      type: 'telegram',
      externalId: `${BUSINESS_PREFIX}${conn.user.id}`,
      name,
      config: { business },
    });
    const account = { ...business, channelId: channel.id };
    this.accounts.set(channel.id, account);
    this.logger.log(
      `Telegram account ${conn.is_enabled ? 'connected' : 'disconnected'} (${status}, ${account.canReply ? 'can' : 'cannot'} reply)`,
    );
    this.inbox.notifyChannelsChanged(this.teamId);
    return account;
  }

  async setStatus(channelId: string, status: BusinessStatus) {
    const account = this.accounts.get(channelId);
    if (!account) return false;
    account.status = status;
    const { channelId: _, ...business } = account;
    await this.inbox.patchChannelConfig(channelId, { business });
    this.inbox.notifyChannelsChanged(this.teamId);
    return true;
  }
}
