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
    const file = await this.store.read(id);
    if (!file) throw new NotFoundException('File not available');
    return sendFile(reply, file.body, file.contentType, range);
  }
}
