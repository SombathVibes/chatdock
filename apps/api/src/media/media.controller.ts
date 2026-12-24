import { Controller, Get, Headers, NotFoundException, Param, Res } from '@nestjs/common';
import type { FastifyReply } from 'fastify';
import { MediaStore } from './media-store.js';
import { sendFile } from './range.js';

/** Serves media saved on this server (see MediaStore). Login required, like all routes. */
@Controller('media/local')
export class MediaController {
  constructor(private readonly store: MediaStore) {}

  @Get(':id')
  async file(@Param('id') id: string, @Headers('range') range: string | undefined, @Res() reply: FastifyReply) {
    const link = this.store.link(id);
    // Links work for an hour; let the browser reuse this one for a bit less.
    if (link) return reply.header('Cache-Control', 'private, max-age=3000').redirect(link, 302);
    const file = await this.store.read(id);
    if (!file) throw new NotFoundException('File not available');
    return sendFile(reply, file.body, file.contentType, range);
  }
}
