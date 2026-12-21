import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import { toOggOpus } from '../media/audio.js';
import { TelegramService } from '../channels/telegram/telegram.service.js';
import { InboxService } from './inbox.service.js';

/** Routes a reply to the platform the conversation belongs to. */
@Injectable()
export class MessagingService {
  private readonly logger = new Logger(MessagingService.name);

  constructor(
    private readonly inbox: InboxService,
    private readonly telegram: TelegramService,
  ) {}

  async sendText(conversationId: string, text: string, sentByUserId: string) {
    const { channel, conversation } = await this.inbox.getChannelForConversation(conversationId);

    switch (channel.type) {
      case 'telegram': {
        if (!this.telegram.enabled) {
          throw new BadRequestException('Telegram is not connected. Set TELEGRAM_BOT_TOKEN and restart the API.');
        }
        const sent = await this.telegram.sendText(conversation.externalId, text);
        return this.inbox.recordOutgoing(conversationId, { type: 'text', text, sentByUserId, ...sent });
      }
      default:
        throw new BadRequestException(`Sending to ${channel.type} is not supported yet`);
    }
  }

  private async telegramTarget(conversationId: string) {
    const { channel, conversation } = await this.inbox.getChannelForConversation(conversationId);
    if (channel.type !== 'telegram') throw new BadRequestException(`Sending to ${channel.type} is not supported yet`);
    if (!this.telegram.enabled) {
      throw new BadRequestException('Telegram is not connected. Set TELEGRAM_BOT_TOKEN and restart the API.');
    }
    return conversation.externalId;
  }

  async sendSticker(conversationId: string, fileId: string, sentByUserId: string) {
    const chatId = await this.telegramTarget(conversationId);
    const sent = await this.telegram.sendSticker(chatId, fileId).catch((err: Error) => {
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
    const chatId = await this.telegramTarget(conversationId);
    const sent = await this.telegram.sendMedia(chatId, file, fileName, mime, caption).catch((err: Error) => {
      this.logger.warn(`Media send failed: ${err.message}`);
      throw new BadRequestException(`Telegram refused the file: ${err.message.replace(/^.*?: /, '')}`);
    });
    return this.inbox.recordOutgoing(conversationId, { sentByUserId, text: caption ?? null, ...sent });
  }

  async sendVoice(conversationId: string, audio: Buffer, duration: number | undefined, sentByUserId: string) {
    const { channel, conversation } = await this.inbox.getChannelForConversation(conversationId);
    if (channel.type !== 'telegram') throw new BadRequestException(`Voice to ${channel.type} is not supported yet`);
    if (!this.telegram.enabled) {
      throw new BadRequestException('Telegram is not connected. Set TELEGRAM_BOT_TOKEN and restart the API.');
    }

    let ogg: Buffer;
    try {
      ogg = await toOggOpus(audio);
    } catch (err) {
      this.logger.error(`Voice conversion failed: ${(err as Error).message}`);
      const missing = (err as Error).message.startsWith('ffmpeg not available');
      throw new BadRequestException(
        missing ? 'Voice messages need ffmpeg installed on the server.' : 'Could not read the recording. Please record again.',
      );
    }

    const sent = await this.telegram.sendVoice(conversation.externalId, ogg, duration);
    return this.inbox.recordOutgoing(conversationId, { type: 'voice', sentByUserId, ...sent });
  }
}
