import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  Post,
} from '@nestjs/common';
import { RouteConfig } from '@nestjs/platform-fastify';
import { Can, CurrentUser, type AuthUser } from '../auth/auth.decorators.js';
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
  /** Can be removed from ChatDock here. */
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

  @Can('channels')
  @Get('channels/overview')
  async overview(@CurrentUser() { teamId }: AuthUser) {
    const [all, stats, bot] = await Promise.all([
      this.inbox.listChannels(teamId),
      this.inbox.channelStats(teamId),
      this.telegram.forTeam(teamId),
    ]);
    const statsBy = new Map(stats.map((s) => [s.channelId, s]));
    const items: ChannelItem[] = [];

    for (const ch of all) {
      if (ch.type === 'facebook') {
        if (!ch.active) continue; // removed: old chats stay in the inbox, but it is not connected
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
      } else if (ch.type === 'telegram' && ch.id === bot?.channelId) {
        for (const g of await this.inbox.groupsOf(ch.id)) {
          if (bot.hasLeft(g.externalId)) continue;
          items.push({
            kind: 'telegram',
            id: g.id,
            externalId: g.externalId,
            name: g.title,
            chats: 1,
            unread: g.unreadCount,
            lastMessageAt: g.lastMessageAt ? g.lastMessageAt.toISOString() : null,
            removable: true,
          });
        }
      }
    }

    const accounts = bot?.business.list() ?? [];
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
      telegram: { connected: !!bot, username: bot?.username ?? null, businessMode: (await bot?.businessModeOn()) ?? false },
      /** Accounts waiting for an owner or admin to approve them. */
      requests: accounts
        .filter((a) => a.status === 'pending' && a.enabled)
        .map((a) => ({ id: a.channelId, name: a.name, username: a.username })),
      facebook: { loginReady: this.facebook.loginReady },
      items,
    };
  }

  /** Connect the team's Telegram bot with its token from @BotFather. */
  @Can('channels')
  @Post('channels/telegram/bot')
  @HttpCode(200)
  @RouteConfig({ rateLimit: { max: 10, timeWindow: '1 minute' } })
  connectBot(@CurrentUser() user: AuthUser, @Body() body: { token?: unknown }) {
    return this.telegram.connect(user.teamId, body?.token);
  }

  @Can('channels')
  @Delete('channels/telegram/bot')
  @HttpCode(204)
  async disconnectBot(@CurrentUser() user: AuthUser) {
    await this.telegram.disconnect(user.teamId);
  }

  /** Start receiving this personal account's chats. */
  @Can('channels')
  @Post('channels/telegram/accounts/:channelId/approve')
  @HttpCode(204)
  async approveAccount(@CurrentUser() user: AuthUser, @Param('channelId', ParseUUIDPipe) id: string) {
    const bot = await this.telegram.forTeam(user.teamId);
    if (!(await bot?.business.setStatus(id, 'approved'))) throw new NotFoundException('Account not found');
  }

  /** Refuse a request, or stop receiving an approved account's chats. */
  @Can('channels')
  @Delete('channels/telegram/accounts/:channelId')
  @HttpCode(204)
  async removeAccount(@CurrentUser() user: AuthUser, @Param('channelId', ParseUUIDPipe) id: string) {
    const bot = await this.telegram.forTeam(user.teamId);
    if (!(await bot?.business.setStatus(id, 'removed'))) throw new NotFoundException('Account not found');
  }

  /** The bot leaves this Telegram group. */
  @Can('channels')
  @Delete('channels/telegram/groups/:conversationId')
  @HttpCode(204)
  async leaveGroup(@CurrentUser() user: AuthUser, @Param('conversationId', ParseUUIDPipe) id: string) {
    const { conversation } = await this.inbox.getChannelForConversation(user.teamId, id);
    const bot = await this.telegram.forTeam(user.teamId);
    if (conversation.channelId !== bot?.channelId) throw new NotFoundException('Group not found');
    if (conversation.type !== 'group') throw new BadRequestException('Only groups can be left');
    await bot.leaveGroup(conversation.externalId);
  }
}
