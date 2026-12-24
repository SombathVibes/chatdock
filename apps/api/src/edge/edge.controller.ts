import { Controller, Get, Post, Req } from '@nestjs/common';
import { RouteConfig } from '@nestjs/platform-fastify';
import type { FastifyRequest } from 'fastify';
import { Can, CurrentUser, type AuthUser } from '../auth/auth.decorators.js';
import { EDGE_MAX_FILE, EdgeService } from './edge.service.js';

@Controller()
export class EdgeController {
  constructor(private readonly edge: EdgeService) {}

  /** Where the browser connects for live updates. null = Socket.IO on this server. */
  @Get('live')
  live(@CurrentUser() user: AuthUser, @Req() req: FastifyRequest) {
    return { url: this.edge.enabled ? this.edge.liveUrl(user, req.sessionTokenHash!) : null };
  }

  /** Where to upload a big file first. null = send it straight to the API. */
  @Can('media')
  @Post('uploads')
  @RouteConfig({ rateLimit: { max: 60, timeWindow: '1 minute' } })
  upload() {
    return { upload: this.edge.enabled ? this.edge.newUpload() : null, maxSize: this.edge.enabled ? EDGE_MAX_FILE : null };
  }
}
