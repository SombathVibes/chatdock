import { Body, Controller, ForbiddenException, Get, Headers, HttpCode, NotFoundException, Param, Post, Res } from '@nestjs/common';
import type { FastifyReply } from 'fastify';
import type { Update } from 'grammy/types';
import { Public } from '../../auth/auth.decorators.js';
import { isServerless } from '../../common/background.js';
import { sendFile } from '../../media/range.js';
import { TelegramService } from './telegram.service.js';

/** Serves Telegram photos/voice/video/files to the browser without exposing the bot token. */
@Controller('media/telegram')
export class TelegramController {
  constructor(private readonly telegram: TelegramService) {}

  @Get(':fileId')
  async file(@Param('fileId') fileId: string, @Headers('range') range: string | undefined, @Res() reply: FastifyReply) {
    if (isServerless()) {
      const f = await this.telegram.streamFile(fileId, range).catch(() => null);
      if (!f) throw new NotFoundException('File not available');
      reply.status(f.status).header('Content-Type', f.contentType).header('Cache-Control', 'private, max-age=604800, immutable');
      for (const name of ['content-length', 'content-range', 'accept-ranges']) {
        const value = f.headers.get(name);
        if (value) reply.header(name, value);
      }
      return reply.send(f.body);
    }

    let file: Awaited<ReturnType<TelegramService['downloadFile']>>;
    try {
      file = await this.telegram.downloadFile(fileId);
    } catch {
      throw new NotFoundException('File not available');
    }

    return sendFile(reply, file.body, file.contentType, range);
  }
}

/** Telegram delivers messages here when the API runs on Vercel. */
@Controller('webhooks/telegram')
export class TelegramWebhookController {
  constructor(private readonly telegram: TelegramService) {}

  @Public()
  @Post()
  @HttpCode(200)
  async receive(@Headers('x-telegram-bot-api-secret-token') secret: string | undefined, @Body() update: Update) {
    if (!this.telegram.checkWebhookSecret(secret)) throw new ForbiddenException('Secret does not match');
    await this.telegram.handleWebhook(update);
    return { ok: true };
  }
}
