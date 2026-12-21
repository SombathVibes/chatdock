import { Controller, Get, Headers, NotFoundException, Param, Res } from '@nestjs/common';
import type { FastifyReply } from 'fastify';
import { sendFile } from '../../media/range.js';
import { TelegramService } from './telegram.service.js';

/** Serves Telegram photos/voice/video/files to the browser without exposing the bot token. */
@Controller('media/telegram')
export class TelegramController {
  constructor(private readonly telegram: TelegramService) {}

  @Get(':fileId')
  async file(@Param('fileId') fileId: string, @Headers('range') range: string | undefined, @Res() reply: FastifyReply) {
    let file: Awaited<ReturnType<TelegramService['downloadFile']>>;
    try {
      file = await this.telegram.downloadFile(fileId);
    } catch {
      throw new NotFoundException('File not available');
    }

    return sendFile(reply, file.body, file.contentType, range);
  }
}
