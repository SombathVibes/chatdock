import {
  Body,
  Controller,
  ForbiddenException,
  Get,
  Headers,
  HttpCode,
  NotFoundException,
  Param,
  Post,
  Res,
} from '@nestjs/common';
import type { FastifyReply } from 'fastify';
import type { Update } from 'grammy/types';
import { CurrentUser, Public, type AuthUser } from '../../auth/auth.decorators.js';
import { isServerless } from '../../common/background.js';
import { sendFile } from '../../media/range.js';
import type { TelegramBot } from './telegram-bot.js';
import { TelegramService } from './telegram.service.js';

/** Serves Telegram photos/voice/video/files to the browser without exposing the bot token. */
@Controller('media/telegram')
export class TelegramController {
  constructor(private readonly telegram: TelegramService) {}

  @Get(':fileId')
  async file(
    @CurrentUser() user: AuthUser,
    @Param('fileId') fileId: string,
    @Headers('range') range: string | undefined,
    @Res() reply: FastifyReply,
  ) {
    // A file id only works with the bot that received it, so a team can only open its own files.
    const bot = await this.telegram.forTeam(user.teamId);
    if (!bot) throw new NotFoundException('File not available');
    if (isServerless()) {
      const f = await bot.streamFile(fileId, range).catch(() => null);
      if (!f) throw new NotFoundException('File not available');
      reply.status(f.status).header('Content-Type', f.contentType).header('Cache-Control', 'private, max-age=604800, immutable');
      for (const name of ['content-length', 'content-range', 'accept-ranges']) {
        const value = f.headers.get(name);
        if (value) reply.header(name, value);
      }
      return reply.send(f.body);
    }

    let file: Awaited<ReturnType<TelegramBot['downloadFile']>>;
    try {
      file = await bot.downloadFile(fileId);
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
  @Post(':botId')
  @HttpCode(200)
  async receive(
    @Param('botId') botId: string,
    @Headers('x-telegram-bot-api-secret-token') secret: string | undefined,
    @Body() update: Update,
  ) {
    const bot = await this.telegram.byBotId(botId);
    if (!bot?.checkWebhookSecret(secret)) throw new ForbiddenException('Secret does not match');
    await bot.handleUpdate(update);
    return { ok: true };
  }
}
