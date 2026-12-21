import { Controller, Get, Headers, NotFoundException, Param, Res } from '@nestjs/common';
import type { FastifyReply } from 'fastify';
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

    // file_id content never changes, so the browser can cache it for a long time.
    reply
      .header('Content-Type', file.contentType)
      .header('Accept-Ranges', 'bytes')
      .header('Cache-Control', 'private, max-age=604800, immutable');

    // Audio/video players request byte ranges to seek.
    const match = range?.match(/^bytes=(\d*)-(\d*)$/);
    if (match && (match[1] || match[2])) {
      const size = file.body.length;
      const start = match[1] ? Number(match[1]) : Math.max(size - Number(match[2]), 0);
      const end = match[1] && match[2] ? Math.min(Number(match[2]), size - 1) : size - 1;
      if (start >= size || start > end) {
        return reply.status(416).header('Content-Range', `bytes */${size}`).send();
      }
      return reply
        .status(206)
        .header('Content-Range', `bytes ${start}-${end}/${size}`)
        .send(file.body.subarray(start, end + 1));
    }
    return reply.send(file.body);
  }
}
