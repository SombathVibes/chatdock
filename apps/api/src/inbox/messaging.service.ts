import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import { GrammyError } from 'grammy';
import type { AuthUser } from '../auth/auth.decorators.js';
import { FacebookError, FacebookService } from '../channels/facebook/facebook.service.js';
import { BUSINESS_PREFIX } from '../channels/telegram/telegram-business.js';
import type { TelegramTarget } from '../channels/telegram/telegram-bot.js';
import { TelegramService } from '../channels/telegram/telegram.service.js';
import { MediaStore } from '../media/media-store.js';
import { toMp3, toOggOpus } from '../media/audio.js';
import type { MessageType } from '../db/schema.js';
import { InboxService } from './inbox.service.js';

/** Messenger's text limit. */
const FB_MAX_TEXT = 2000;

/** Routes a reply to the platform the conversation belongs to. */
@Injectable()
export class MessagingService {
  private readonly logger = new Logger(MessagingService.name);

  constructor(
    private readonly inbox: InboxService,
    private readonly telegram: TelegramService,
    private readonly facebook: FacebookService,
    private readonly media: MediaStore,
  ) {}

  /** The platform, plus the ids needed to reach this conversation there. */
  private async target(teamId: string, conversationId: string) {
    const { channel, conversation } = await this.inbox.getChannelForConversation(teamId, conversationId);
    if (channel.type === 'telegram') {
      const bot = await this.telegram.forTeam(teamId);
      const to: TelegramTarget = { chatId: conversation.externalId };
      if (channel.externalId.startsWith(BUSINESS_PREFIX)) {
        const account = bot?.business.get(channel.id);
        if (!account || account.status !== 'approved') {
          throw new BadRequestException(
            `${channel.name}'s Telegram account is not connected to ChatDock. An owner or admin can connect it on the Channels page.`,
          );
        }
        if (!account.enabled) {
          throw new BadRequestException(
            `${channel.name} disconnected the bot in Telegram. Connect it again in Telegram → Settings → Chat Automation.`,
          );
        }
        if (!account.canReply) {
          throw new BadRequestException(
            `The bot may only read ${channel.name}'s chats. In Telegram → Settings → Chat Automation, allow it to reply to messages.`,
          );
        }
        to.connectionId = account.connectionId;
      } else if (bot?.channelId !== channel.id) {
        // Also when the team now uses another bot: only the old one could answer here.
        throw new BadRequestException(
          `The Telegram bot ${channel.name} is not connected. An owner or admin can connect it on the Channels page.`,
        );
      }
      return { type: 'telegram' as const, bot: bot!, to };
    }
    if (!channel.active) {
      throw new BadRequestException(
        `The Facebook Page "${channel.name}" is not connected. An owner or admin can connect it on the Channels page.`,
      );
    }
    return { type: 'facebook' as const, page: this.facebook.open(channel), psid: conversation.externalId };
  }

  /** Turns Telegram's error into a sentence the team can act on. */
  private telegramError(err: unknown, what: string): never {
    const message = (err as Error).message;
    this.logger.warn(`Telegram send failed: ${message}`);
    if (/BUSINESS_PEER_(USAGE_MISSING|INVALID)/.test(message)) {
      throw new BadRequestException(
        "Telegram did not allow this reply. From a personal account, ChatDock can only reply within 24 hours of the customer's last message, and only in chats the account owner shared.",
      );
    }
    if (/BUSINESS_CONNECTION/.test(message)) {
      throw new BadRequestException(
        'This Telegram account is no longer connected. Connect it again in Telegram → Settings → Chat Automation.',
      );
    }
    if (err instanceof GrammyError)
      throw new BadRequestException(`Telegram refused the ${what}: ${err.description.replace(/^Bad Request: /, '')}`);
    throw err;
  }

  /** Turns Facebook's error into a sentence the team can act on. */
  private facebookError(err: unknown): never {
    if (err instanceof FacebookError) {
      this.logger.warn(`Facebook send failed (${err.code}/${err.subcode}): ${err.message}`);
      if (err.outsideWindow) {
        throw new BadRequestException(
          'This person last messaged the Page more than 24 hours ago. Facebook only allows replies within 24 hours of their last message.',
        );
      }
      if (err.code === 551) throw new BadRequestException('This person is not available on Messenger right now.');
      throw new BadRequestException(`Facebook refused the message: ${err.message}`);
    }
    throw err;
  }

  async sendText(user: AuthUser, conversationId: string, text: string) {
    const t = await this.target(user.teamId, conversationId);
    if (t.type === 'telegram') {
      const sent = await t.bot.sendText(t.to, text).catch((e) => this.telegramError(e, 'message'));
      return this.inbox.recordOutgoing(conversationId, { type: 'text', text, sentByUserId: user.id, ...sent });
    }
    if (text.length > FB_MAX_TEXT) {
      throw new BadRequestException(`Messenger messages can be at most ${FB_MAX_TEXT} characters.`);
    }
    const sent = await this.facebook.sendText(t.page, t.psid, text).catch((e) => this.facebookError(e));
    return this.inbox.recordOutgoing(conversationId, { type: 'text', text, sentByUserId: user.id, ...sent });
  }

  async sendSticker(user: AuthUser, conversationId: string, fileId: string) {
    const t = await this.target(user.teamId, conversationId);
    if (t.type !== 'telegram') throw new BadRequestException('Telegram stickers can only be sent to Telegram chats.');
    const sent = await t.bot.sendSticker(t.to, fileId).catch((e) => this.telegramError(e, 'sticker'));
    return this.inbox.recordOutgoing(conversationId, { type: 'sticker', sentByUserId: user.id, ...sent });
  }

  async sendMedia(
    user: AuthUser,
    conversationId: string,
    file: Buffer,
    fileName: string,
    mime: string,
    caption: string | undefined,
  ) {
    const t = await this.target(user.teamId, conversationId);
    if (t.type === 'telegram') {
      const sent = await t.bot.sendMedia(t.to, file, fileName, mime, caption).catch((e) => this.telegramError(e, 'file'));
      return this.inbox.recordOutgoing(conversationId, { sentByUserId: user.id, text: caption ?? null, ...sent });
    }

    if (file.length > 25 * 1024 * 1024) throw new BadRequestException('Messenger files can be at most 25 MB.');
    const sent = await this.facebook.sendAttachment(t.page, t.psid, file, fileName, mime).catch((e) => this.facebookError(e));
    // Facebook gives no link back for what we upload, so keep our own copy to show in the inbox.
    const mediaRef = await this.media.save(file, mime);
    const type: MessageType = sent.kind === 'image' ? 'photo' : sent.kind === 'audio' ? 'voice' : sent.kind;
    const saved = await this.inbox.recordOutgoing(conversationId, {
      type,
      mediaRef,
      meta: type === 'file' ? { fileName, fileSize: file.length } : null,
      sentByUserId: user.id,
      externalId: sent.externalId,
      sentAt: sent.sentAt,
    });
    // Messenger has no captions: the caption goes as its own message.
    if (caption?.trim()) return this.sendText(user, conversationId, caption.trim());
    return saved;
  }

  async sendVoice(user: AuthUser, conversationId: string, audio: Buffer, duration: number | undefined) {
    const t = await this.target(user.teamId, conversationId);

    let converted: Buffer;
    try {
      // Telegram shows OGG/Opus as a voice message; Messenger plays MP3.
      converted = t.type === 'telegram' ? await toOggOpus(audio) : await toMp3(audio);
    } catch (err) {
      this.logger.error(`Voice conversion failed: ${(err as Error).message}`);
      const missing = (err as Error).message.startsWith('ffmpeg not available');
      throw new BadRequestException(
        missing ? 'Voice messages need ffmpeg on the server.' : 'Could not read the recording. Please record again.',
      );
    }

    if (t.type === 'telegram') {
      const sent = await t.bot.sendVoice(t.to, converted, duration).catch((e) => this.telegramError(e, 'voice message'));
      return this.inbox.recordOutgoing(conversationId, { type: 'voice', sentByUserId: user.id, ...sent });
    }
    const sent = await this.facebook
      .sendAttachment(t.page, t.psid, converted, 'voice.mp3', 'audio/mpeg')
      .catch((e) => this.facebookError(e));
    const mediaRef = await this.media.save(converted, 'audio/mpeg');
    return this.inbox.recordOutgoing(conversationId, {
      type: 'voice',
      mediaRef,
      sentByUserId: user.id,
      externalId: sent.externalId,
      sentAt: sent.sentAt,
    });
  }
}
