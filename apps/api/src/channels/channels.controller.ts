import { BadRequestException, Controller, Delete, Get, HttpCode, NotFoundException, Param, ParseUUIDPipe } from '@nestjs/common';
import { Roles } from '../auth/auth.decorators.js';
import { InboxService } from '../inbox/inbox.service.js';
import { FacebookService } from './facebook/facebook.service.js';
import { TelegramService } from './telegram/telegram.service.js';

export interface ChannelItem {
  kind: 'facebook' | 'telegram';
  /** Facebook: the channel id. Telegram: the group's conversation id. */
  id: string;
  externalId: string;
  name: string;
  chats: number;
  unread: number;
  lastMessageAt: string | null;
  /** Can be removed from DL Chat here (Page tokens from .env cannot). */
  removable: boolean;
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
          removable: page.source === 'login',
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

    return {
      telegram: { connected: tg.connected, username: tg.username },
      facebook: { loginReady: fb.loginReady },
      items,
    };
  }

  /** The bot leaves this Telegram group. */
  @Roles('owner', 'admin')
  @Delete('channels/telegram/groups/:conversationId')
  @HttpCode(204)
  async leaveGroup(@Param('conversationId', ParseUUIDPipe) id: string) {
    const conv = await this.inbox.conversationById(id);
    const tg = this.telegram.info();
    if (!conv || conv.channelId !== tg.channelId) throw new NotFoundException('Group not found');
    if (conv.type !== 'group') throw new BadRequestException('Only groups can be left');
    await this.telegram.leaveGroup(conv.externalId);
  }
}
