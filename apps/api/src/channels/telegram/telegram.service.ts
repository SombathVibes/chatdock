import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  type OnApplicationBootstrap,
  type OnApplicationShutdown,
} from '@nestjs/common';
import { Api } from 'grammy';
import { isServerless } from '../../common/background.js';
import { decrypt, encrypt, hasEncryptionKey } from '../../common/secret-box.js';
import type { channels } from '../../db/schema.js';
import { InboxService } from '../../inbox/inbox.service.js';
import { BUSINESS_PREFIX } from './telegram-business.js';
import { API_ROOT, TelegramBot, type BotInfo } from './telegram-bot.js';

type ChannelRow = typeof channels.$inferSelect;

const TOKEN_RE = /^\d{5,20}:[A-Za-z0-9_-]{30,100}$/;

const RETRY_MS = 15_000;

/** Where Telegram can reach this API when it runs on Vercel. */
function publicUrl() {
  const host = process.env.VERCEL_PROJECT_PRODUCTION_URL?.trim();
  const url = process.env.API_URL?.trim() || (host && `https://${host}`);
  if (!url) throw new Error('API_URL is not set');
  return url.replace(/\/$/, '');
}

/**
 * Every team's Telegram bot. The database says which bots there are; this keeps the running ones.
 * On your own computer each bot polls Telegram. On Vercel nothing can keep running, so Telegram
 * calls POST /api/webhooks/telegram/<bot id> instead.
 */
@Injectable()
export class TelegramService implements OnApplicationBootstrap, OnApplicationShutdown {
  private readonly logger = new Logger(TelegramService.name);
  /** By channel id. */
  private readonly bots = new Map<string, TelegramBot>();

  constructor(private readonly inbox: InboxService) {}

  async onApplicationBootstrap() {
    if (isServerless()) return;
    // One team's broken bot must not stop the others.
    await Promise.all((await this.inbox.allBots()).map((row) => this.open(row)));
  }

  async onApplicationShutdown() {
    await Promise.all([...this.bots.values()].map((bot) => bot.stop().catch(() => {})));
  }

  /** The team's bot, or null when it has none. */
  async forTeam(teamId: string) {
    const rows = await this.inbox.channelsOfType(teamId, 'telegram');
    const row = rows.find((r) => !r.externalId.startsWith(BUSINESS_PREFIX));
    return row ? this.open(row) : null;
  }

  /** The bot a webhook call is for. */
  async byBotId(botId: string) {
    if (!/^\d{1,20}$/.test(botId)) return null;
    const row = await this.inbox.activeChannel('telegram', botId);
    return row ? this.open(row) : null;
  }

  /** The running bot of a channel; starts it when this copy of the API has not used it yet. */
  private async open(row: ChannelRow) {
    const { token: sealed, botInfo } = row.config as { token?: string; botInfo?: BotInfo };
    if (!sealed) {
      this.logger.warn(`${row.name} has no saved token. Run scripts/migrate-teams.mjs, or connect the bot again.`);
      return null;
    }
    let token: string;
    try {
      token = decrypt(sealed);
    } catch (err) {
      this.logger.error(`Could not read the token of ${row.name} (was TOKEN_ENCRYPTION_KEY changed?): ${(err as Error).message}`);
      return null;
    }

    const running = this.bots.get(row.id);
    if (running?.token === token) {
      // On Vercel several copies of the API run: pick up what another copy changed.
      if (isServerless()) await running.load(row.config);
      return running;
    }

    let info = botInfo;
    if (!info) {
      try {
        info = await new Api(token, { apiRoot: API_ROOT() }).getMe();
      } catch (err) {
        this.logger.error(`${row.name} could not log in to Telegram: ${(err as Error).message}`);
        return null;
      }
      await this.inbox.patchChannelConfig(row.id, { botInfo: info });
    }
    const bot = new TelegramBot({ channelId: row.id, teamId: row.teamId, token, info }, this.inbox);
    await bot.load(row.config);

    // Two requests may have started it at the same moment: keep the first.
    const first = this.bots.get(row.id);
    if (first?.token === token) return first;
    this.bots.set(row.id, bot);
    await first?.stop().catch(() => {});

    if (!isServerless()) await this.listen(row, bot);
    return bot;
  }

  /** Poll for messages, unless Telegram sends them to an online copy: polling would take them away from it. */
  private async listen(row: ChannelRow, bot: TelegramBot) {
    let hook: string | null;
    try {
      hook = await bot.webhookUrl();
    } catch (err) {
      // Not knowing is not the same as "no": ask again before touching the bot.
      this.logger.warn(`${row.name}: Telegram did not answer (${(err as Error).message}). Trying again in ${RETRY_MS / 1000} s.`);
      setTimeout(() => {
        if (this.bots.get(row.id) === bot) void this.listen(row, bot);
      }, RETRY_MS).unref();
      return;
    }
    // Replaced or disconnected while we asked.
    if (this.bots.get(row.id) !== bot) return;
    if (hook) {
      this.logger.warn(
        `${row.name} sends its messages to ${new URL(hook).host}, so this copy does not receive them. ` +
          'To test on this computer, connect another bot.',
      );
    } else {
      bot.startPolling();
    }
  }

  /** Connect the bot with this token (from @BotFather) to a team, in place of the one it had. */
  async connect(teamId: string, rawToken: unknown) {
    const token = typeof rawToken === 'string' ? rawToken.trim() : '';
    if (!TOKEN_RE.test(token)) {
      throw new BadRequestException(
        'That is not a bot token. Copy the whole token from @BotFather; it looks like 123456789:AAF…',
      );
    }
    if (!hasEncryptionKey()) throw new BadRequestException('TOKEN_ENCRYPTION_KEY is not set on the server yet.');

    const api = new Api(token, { apiRoot: API_ROOT() });
    let info: BotInfo;
    let hook: string | undefined;
    try {
      info = await api.getMe();
      hook = (await api.getWebhookInfo()).url;
    } catch {
      throw new BadRequestException('Telegram does not accept this token. Copy it again from @BotFather.');
    }
    if (hook && !isServerless()) {
      throw new BadRequestException(
        `@${info.username} is already used by ${new URL(hook).host}. Make another bot in @BotFather for this computer.`,
      );
    }

    const externalId = String(info.id);
    const used = await this.inbox.activeChannel('telegram', externalId);
    if (used && used.teamId !== teamId) {
      throw new ConflictException(`@${info.username} is already connected to another team. Disconnect it there first.`);
    }
    // One bot per team: the old one stops, its chats stay.
    for (const row of await this.inbox.channelsOfType(teamId, 'telegram')) {
      if (!row.externalId.startsWith(BUSINESS_PREFIX) && row.externalId !== externalId) await this.close(row);
    }

    const row = await this.inbox.upsertChannel({
      teamId,
      type: 'telegram',
      externalId,
      name: `@${info.username}`,
      config: { token: encrypt(token), botInfo: info },
    });
    const bot = await this.open(row);
    try {
      if (isServerless()) await bot!.setWebhook(`${publicUrl()}/api/webhooks/telegram/${externalId}`);
    } catch (err) {
      await this.close(row);
      this.logger.error(`Could not set the webhook of @${info.username}: ${(err as Error).message}`);
      throw new BadRequestException('Telegram could not be told where to send the messages. Please try again.');
    }
    this.inbox.notifyChannelsChanged(teamId);
    return {
      username: info.username,
      /** Off = the bot sees every group message. */
      privacyMode: !info.can_read_all_group_messages,
    };
  }

  /** Stop using the team's bot and forget its token. Its chats stay. */
  async disconnect(teamId: string) {
    for (const row of await this.inbox.channelsOfType(teamId, 'telegram')) {
      if (!row.externalId.startsWith(BUSINESS_PREFIX)) await this.close(row);
    }
    this.inbox.notifyChannelsChanged(teamId);
  }

  private async close(row: ChannelRow) {
    const bot = await this.open(row);
    await this.inbox.deactivateChannel(row.id);
    this.bots.delete(row.id);
    if (!bot) return;
    try {
      if (isServerless()) await bot.deleteWebhook();
      else await bot.stop();
    } catch (err) {
      // The token may have been revoked in @BotFather: nothing left to stop.
      this.logger.warn(`Could not stop ${row.name} in Telegram: ${(err as Error).message}`);
    }
  }
}
