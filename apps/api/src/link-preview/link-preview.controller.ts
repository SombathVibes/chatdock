import { BadRequestException, Controller, Get, Query, Res } from '@nestjs/common';
import type { FastifyReply } from 'fastify';
import { RouteConfig } from '@nestjs/platform-fastify';
import { LinkPreviewService } from './link-preview.service.js';

@Controller('link-preview')
export class LinkPreviewController {
  constructor(private readonly previews: LinkPreviewService) {}

  /** Title, description and picture of a web page, for the preview card under a link. Logged-in users only. */
  @Get()
  @RouteConfig({ rateLimit: { max: 120, timeWindow: '1 minute' } })
  async get(@Query('url') url: string | undefined, @Res({ passthrough: true }) reply: FastifyReply) {
    if (!url || url.length > 2048) throw new BadRequestException('url is required');
    const preview = await this.previews.get(url);
    // Let the browser keep good previews for an hour; never keep "no preview" (it may be a temporary failure).
    reply.header('Cache-Control', preview ? 'private, max-age=3600' : 'no-store');
    return { preview };
  }
}
