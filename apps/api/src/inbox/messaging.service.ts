import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import { FacebookError, FacebookService } from '../channels/facebook/facebook.service.js';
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
  private async target(conversationId: string) {
    const { channel, conversation } = await this.inbox.getChannelForConversation(conversationId);
    if (channel.type === 'telegram') {
      if (!this.telegram.enabled) {
        throw new BadRequestException('Telegram is not connected. Set TELEGRAM_BOT_TOKEN and restart the API.');
      }
      return { type: 'telegram' as const, chatId: conversation.externalId };
    }
    if (!this.facebook.enabled) {
      throw new BadRequestException('Facebook is not connected. Set the FACEBOOK_ settings and restart the API.');
    }
    return { type: 'facebook' as const, pageId: channel.externalId, psid: conversation.externalId };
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

  async sendText(conversationId: string, text: string, sentByUserId: string) {
    const t = await this.target(conversationId);
    if (t.type === 'telegram') {
      const sent = await this.telegram.sendText(t.chatId, text);
      return this.inbox.recordOutgoing(conversationId, { type: 'text', text, sentByUserId, ...sent });
    }
    if (text.length > FB_MAX_TEXT) {
      throw new BadRequestException(`Messenger messages can be at most ${FB_MAX_TEXT} characters.`);
    }
    const sent = await this.facebook.sendText(t.pageId, t.psid, text).catch((e) => this.facebookError(e));
    return this.inbox.recordOutgoing(conversationId, { type: 'text', text, sentByUserId, ...sent });
  }

  async sendSticker(conversationId: string, fileId: string, sentByUserId: string) {
    const t = await this.target(conversationId);
    if (t.type !== 'telegram') throw new BadRequestException('Telegram stickers can only be sent to Telegram chats.');
    const sent = await this.telegram.sendSticker(t.chatId, fileId).catch((err: Error) => {
      throw new BadRequestException(`Telegram refused the sticker: ${err.message}`);
    });
    return this.inbox.recordOutgoing(conversationId, { type: 'sticker', sentByUserId, ...sent });
  }

  async sendMedia(
    conversationId: string,
    file: Buffer,
    fileName: string,
    mime: string,
    caption: string | undefined,
    sentByUserId: string,
  ) {
    const t = await this.target(conversationId);
    if (t.type === 'telegram') {
      const sent = await this.telegram.sendMedia(t.chatId, file, fileName, mime, caption).catch((err: Error) => {
        this.logger.warn(`Media send failed: ${err.message}`);
        throw new BadRequestException(`Telegram refused the file: ${err.message.replace(/^.*?: /, '')}`);
      });
      return this.inbox.recordOutgoing(conversationId, { sentByUserId, text: caption ?? null, ...sent });
    }

    if (file.length > 25 * 1024 * 1024) throw new BadRequestException('Messenger files can be at most 25 MB.');
    const sent = await this.facebook
      .sendAttachment(t.pageId, t.psid, file, fileName, mime)
      .catch((e) => this.facebookError(e));
    // Facebook gives no link back for what we upload, so keep our own copy to show in the inbox.
    const mediaRef = await this.media.save(file, mime);
    const type: MessageType = sent.kind === 'image' ? 'photo' : sent.kind === 'audio' ? 'voice' : sent.kind;
    const saved = await this.inbox.recordOutgoing(conversationId, {
      type,
      mediaRef,
      meta: type === 'file' ? { fileName, fileSize: file.length } : null,
      sentByUserId,
      externalId: sent.externalId,
      sentAt: sent.sentAt,
    });
    // Messenger has no captions: the caption goes as its own message.
    if (caption?.trim()) return this.sendText(conversationId, caption.trim(), sentByUserId);
    return saved;
  }

  async sendVoice(conversationId: string, audio: Buffer, duration: number | undefined, sentByUserId: string) {
    const t = await this.target(conversationId);

    let converted: Buffer;
    try {
      // Telegram shows OGG/Opus as a voice message; Messenger plays MP3.
      converted = t.type === 'telegram' ? await toOggOpus(audio) : await toMp3(audio);
    } catch (err) {
      this.logger.error(`Voice conversion failed: ${(err as Error).message}`);
      const missing = (err as Error).message.startsWith('ffmpeg not available');
      throw new BadRequestException(
        missing ? 'Voice messages need ffmpeg installed on the server.' : 'Could not read the recording. Please record again.',
      );
    }

    if (t.type === 'telegram') {
      const sent = await this.telegram.sendVoice(t.chatId, converted, duration);
      return this.inbox.recordOutgoing(conversationId, { type: 'voice', sentByUserId, ...sent });
    }
    const sent = await this.facebook
      .sendAttachment(t.pageId, t.psid, converted, 'voice.mp3', 'audio/mpeg')
      .catch((e) => this.facebookError(e));
    const mediaRef = await this.media.save(converted, 'audio/mpeg');
    return this.inbox.recordOutgoing(conversationId, {
      type: 'voice',
      mediaRef,
      sentByUserId,
      externalId: sent.externalId,
      sentAt: sent.sentAt,
    });
  }
}
