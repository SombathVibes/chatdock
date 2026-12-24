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
import { Can, CurrentUser, Public, type AuthUser } from '../auth/auth.decorators.js';
import { EdgeService } from '../edge/edge.service.js';
import { InboxService } from './inbox.service.js';
import { MessagingService } from './messaging.service.js';

@Controller()
export class InboxController {
  constructor(
    private readonly inbox: InboxService,
    private readonly messaging: MessagingService,
    private readonly edge: EdgeService,
  ) {}

  @Public()
  @Get('health')
  health() {
    return { ok: true };
  }

  @Get('channels')
  channels(@CurrentUser() user: AuthUser) {
    return this.inbox.listChannels(user.teamId);
  }

  @Get('conversations')
  conversations(@CurrentUser() user: AuthUser) {
    return this.inbox.listConversations(user.teamId);
  }

  /** Newest messages first page; pass ?before=<messageId> to load older ones. */
  @Get('conversations/:id/messages')
  messages(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Query('before', new ParseUUIDPipe({ optional: true })) before?: string,
    @Query('limit') limitRaw?: string,
  ) {
    const limit = Math.min(Math.max(Number(limitRaw) || 50, 1), 200);
    return this.inbox.listMessages(user.teamId, id, { before, limit });
  }

  @Post('conversations/:id/read')
  @HttpCode(204)
  read(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.inbox.markRead(user.teamId, id);
  }

  @Can('reply')
  @Post('conversations/:id/messages')
  send(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: { text?: unknown },
  ) {
    const text = typeof body?.text === 'string' ? body.text.trim() : '';
    if (!text) throw new BadRequestException('text is required');
    if (text.length > 4096) throw new BadRequestException('text is too long (max 4096)');
    return this.messaging.sendText(user, id, text);
  }

  @Can('media')
  @Post('conversations/:id/sticker')
  sendSticker(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: { fileId?: unknown },
  ) {
    const fileId = typeof body?.fileId === 'string' ? body.fileId : '';
    if (!/^[A-Za-z0-9_-]{10,256}$/.test(fileId)) throw new BadRequestException('fileId is required');
    return this.messaging.sendSticker(user, id, fileId);
  }

  /**
   * Photo, video, GIF, audio or any file: raw bytes as application/octet-stream,
   * with ?name=<file name>&type=<mime type>&caption=<text>. Big files on Vercel are uploaded
   * to Cloudflare first and sent with ?upload=<id> instead (see POST /uploads).
   */
  @Can('media')
  @Post('conversations/:id/media')
  @RouteConfig({ rateLimit: { max: 60, timeWindow: '1 minute' } })
  async sendMedia(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: unknown,
    @Query('name') name?: string,
    @Query('type') type?: string,
    @Query('caption') caption?: string,
    @Query('upload') upload?: string,
  ) {
    const file = upload && this.edge.enabled ? await this.edge.readUpload(upload) : body;
    if (!Buffer.isBuffer(file) || file.length === 0) throw new BadRequestException('Send the file as application/octet-stream');
    const fileName = (name ?? 'file').replace(/[\\/\r\n"]/g, '_').slice(0, 200) || 'file';
    const mime = /^[\w.+-]+\/[\w.+-]+$/.test(type ?? '') ? type!.toLowerCase() : 'application/octet-stream';
    const text = caption?.trim().slice(0, 1024) || undefined;
    return this.messaging.sendMedia(user, id, file, fileName, mime, text);
  }

  /** Voice message: raw recorded audio in the body (audio/webm, audio/ogg, audio/mp4…), ?duration in seconds. */
  @Can('media')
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
    return this.messaging.sendVoice(user, id, audio, duration > 0 && duration < 3600 ? duration : undefined);
  }
}
