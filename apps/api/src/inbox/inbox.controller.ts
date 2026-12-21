import {
  BadRequestException,
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
} from '@nestjs/common';
import { RouteConfig } from '@nestjs/platform-fastify';
import { CurrentUser, Public, type AuthUser } from '../auth/auth.decorators.js';
import { InboxService } from './inbox.service.js';
import { MessagingService } from './messaging.service.js';

@Controller()
export class InboxController {
  constructor(
    private readonly inbox: InboxService,
    private readonly messaging: MessagingService,
  ) {}

  @Public()
  @Get('health')
  health() {
    return { ok: true };
  }

  @Get('channels')
  channels() {
    return this.inbox.listChannels();
  }

  @Get('conversations')
  conversations() {
    return this.inbox.listConversations();
  }

  /** Newest messages first page; pass ?before=<messageId> to load older ones. */
  @Get('conversations/:id/messages')
  messages(
    @Param('id', ParseUUIDPipe) id: string,
    @Query('before', new ParseUUIDPipe({ optional: true })) before?: string,
    @Query('limit') limitRaw?: string,
  ) {
    const limit = Math.min(Math.max(Number(limitRaw) || 50, 1), 200);
    return this.inbox.listMessages(id, { before, limit });
  }

  @Post('conversations/:id/read')
  @HttpCode(204)
  read(@Param('id', ParseUUIDPipe) id: string) {
    return this.inbox.markRead(id);
  }

  @Post('conversations/:id/messages')
  send(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: { text?: unknown },
  ) {
    const text = typeof body?.text === 'string' ? body.text.trim() : '';
    if (!text) throw new BadRequestException('text is required');
    if (text.length > 4096) throw new BadRequestException('text is too long (max 4096)');
    return this.messaging.sendText(id, text, user.id);
  }

  @Post('conversations/:id/sticker')
  sendSticker(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: { fileId?: unknown },
  ) {
    const fileId = typeof body?.fileId === 'string' ? body.fileId : '';
    if (!/^[A-Za-z0-9_-]{10,256}$/.test(fileId)) throw new BadRequestException('fileId is required');
    return this.messaging.sendSticker(id, fileId, user.id);
  }

  /**
   * Photo, video, GIF, audio or any file: raw bytes as application/octet-stream,
   * with ?name=<file name>&type=<mime type>&caption=<text>.
   */
  @Post('conversations/:id/media')
  @RouteConfig({ rateLimit: { max: 60, timeWindow: '1 minute' } })
  sendMedia(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() file: unknown,
    @Query('name') name?: string,
    @Query('type') type?: string,
    @Query('caption') caption?: string,
  ) {
    if (!Buffer.isBuffer(file) || file.length === 0) throw new BadRequestException('Send the file as application/octet-stream');
    const fileName = (name ?? 'file').replace(/[\\/\r\n"]/g, '_').slice(0, 200) || 'file';
    const mime = /^[\w.+-]+\/[\w.+-]+$/.test(type ?? '') ? type!.toLowerCase() : 'application/octet-stream';
    const text = caption?.trim().slice(0, 1024) || undefined;
    return this.messaging.sendMedia(id, file, fileName, mime, text, user.id);
  }

  /** Voice message: raw recorded audio in the body (audio/webm, audio/ogg, audio/mp4…), ?duration in seconds. */
  @Post('conversations/:id/voice')
  @RouteConfig({ rateLimit: { max: 30, timeWindow: '1 minute' } })
  sendVoice(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() audio: unknown,
    @Query('duration') durationRaw?: string,
  ) {
    if (!Buffer.isBuffer(audio) || audio.length < 200) throw new BadRequestException('Send the recording as audio/* bytes');
    const duration = Math.round(Number(durationRaw));
    return this.messaging.sendVoice(id, audio, duration > 0 && duration < 3600 ? duration : undefined, user.id);
  }
}
