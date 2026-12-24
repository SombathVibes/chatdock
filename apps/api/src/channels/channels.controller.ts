import { BadRequestException, Controller, Delete, Get, HttpCode, NotFoundException, Param, ParseUUIDPipe, Post } from '@nestjs/common';
import { Roles } from '../auth/auth.decorators.js';
import { InboxService } from '../inbox/inbox.service.js';
import { FacebookService } from './facebook/facebook.service.js';
import { TelegramService } from './telegram/telegram.service.js';

export interface ChannelItem {
  /** business: a personal Telegram account connected to the bot. */
  kind: 'facebook' | 'telegram' | 'business';
  /** Facebook and personal accounts: the channel id. Telegram groups: the conversation id. */
  id: string;
  externalId: string;
  name: string;
  chats: number;
  unread: number;
  lastMessageAt: string | null;
  /** Can be removed from DL Chat here (a Telegram group only while the bot is running). */
  removable: boolean;
  /** Personal accounts: something the owner must fix in Telegram. */
  problem?: 'disconnected' | 'read-only';
}

/** The Channels page: every connected Facebook Page and Telegram group, in one list. */
@Controller()
export class ChannelsController {
  constructor(
    private readonly inbox: InboxService,
    private readonly facebook: FacebookService,
    private readonly telegram: TelegramService,
  ) {}

  @Roles('owner', 'admin')
  @Get('channels/overview')
  async overview() {
    await Promise.all([this.facebook.sync(), this.telegram.sync()]);
    const [all, stats] = await Promise.all([this.inbox.listChannels(), this.inbox.channelStats()]);
    const statsBy = new Map(stats.map((s) => [s.channelId, s]));
    const fb = this.facebook.status();
    const pages = new Map(fb.pages.map((p) => [p.id, p]));
    const tg = this.telegram.info();
    const items: ChannelItem[] = [];

    for (const ch of all) {
      if (ch.type === 'facebook') {
        const page = pages.get(ch.externalId);
        if (!page) continue; // removed: old chats stay in the inbox, but it is not connected
        const s = statsBy.get(ch.id);
        items.push({
          kind: 'facebook',
          id: ch.id,
          externalId: ch.externalId,
          name: ch.name,
          chats: s?.chats ?? 0,
          unread: s?.unread ?? 0,
          lastMessageAt: s?.lastMessageAt ? new Date(s.lastMessageAt).toISOString() : null,
          removable: true,
        });
      } else if (ch.type === 'telegram' && ch.id === tg.channelId) {
        for (const g of await this.inbox.groupsOf(ch.id)) {
          if (this.telegram.hasLeft(g.externalId)) continue;
          items.push({
            kind: 'telegram',
            id: g.id,
            externalId: g.externalId,
            name: g.title,
            chats: 1,
            unread: g.unreadCount,
            lastMessageAt: g.lastMessageAt ? g.lastMessageAt.toISOString() : null,
            removable: tg.connected,
          });
        }
      }
    }

    const accounts = this.telegram.business.list();
    for (const a of accounts) {
      if (a.status !== 'approved') continue;
      const s = statsBy.get(a.channelId);
      items.push({
        kind: 'business',
        id: a.channelId,
        externalId: a.username ?? String(a.ownerId),
        name: a.name,
        chats: s?.chats ?? 0,
        unread: s?.unread ?? 0,
        lastMessageAt: s?.lastMessageAt ? new Date(s.lastMessageAt).toISOString() : null,
        removable: true,
        problem: !a.enabled ? 'disconnected' : !a.canReply ? 'read-only' : undefined,
      });
    }

    return {
      telegram: { connected: tg.connected, username: tg.username, businessMode: await this.telegram.businessModeOn() },
      /** Accounts waiting for an owner or admin to approve them. */
      requests: accounts
        .filter((a) => a.status === 'pending' && a.enabled)
        .map((a) => ({ id: a.channelId, name: a.name, username: a.username })),
      facebook: { loginReady: fb.loginReady },
      items,
    };
  }

  /** Start receiving this personal account's chats. */
  @Roles('owner', 'admin')
  @Post('channels/telegram/accounts/:channelId/approve')
  @HttpCode(204)
  async approveAccount(@Param('channelId', ParseUUIDPipe) id: string) {
    await this.telegram.sync();
    if (!(await this.telegram.business.setStatus(id, 'approved'))) throw new NotFoundException('Account not found');
  }

  /** Refuse a request, or stop receiving an approved account's chats. */
  @Roles('owner', 'admin')
  @Delete('channels/telegram/accounts/:channelId')
  @HttpCode(204)
  async removeAccount(@Param('channelId', ParseUUIDPipe) id: string) {
    await this.telegram.sync();
    if (!(await this.telegram.business.setStatus(id, 'removed'))) throw new NotFoundException('Account not found');
  }

  /** The bot leaves this Telegram group. */
  @Roles('owner', 'admin')
  @Delete('channels/telegram/groups/:conversationId')
  @HttpCode(204)
  async leaveGroup(@Param('conversationId', ParseUUIDPipe) id: string) {
    await this.telegram.sync();
    const conv = await this.inbox.conversationById(id);
    const tg = this.telegram.info();
    if (!conv || conv.channelId !== tg.channelId) throw new NotFoundException('Group not found');
    if (conv.type !== 'group') throw new BadRequestException('Only groups can be left');
    await this.telegram.leaveGroup(conv.externalId);
  }
}
