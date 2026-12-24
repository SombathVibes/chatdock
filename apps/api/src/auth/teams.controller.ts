import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Req, Res } from '@nestjs/common';
import { RouteConfig } from '@nestjs/platform-fastify';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { CurrentUser, SESSION_COOKIE, type AuthUser } from './auth.decorators.js';
import { sessionCookieOptions } from './auth.guard.js';
import { AuthService } from './auth.service.js';

/** The logged-in person's own teams: list, switch, create, leave. Each change gives this browser a new login token. */
@Controller('teams')
export class TeamsController {
  constructor(private readonly auth: AuthService) {}

  @Get()
  list(@CurrentUser() user: AuthUser) {
    return this.auth.listTeams(user);
  }

  @Post()
  @HttpCode(200)
  @RouteConfig({ rateLimit: { max: 20, timeWindow: '1 hour', keyGenerator: (req: FastifyRequest) => req.ip } })
  async create(
    @CurrentUser() user: AuthUser,
    @Body() body: { name?: unknown },
    @Req() req: FastifyRequest,
    @Res({ passthrough: true }) res: FastifyReply,
  ) {
    return this.use(res, await this.auth.createTeam(user, req.sessionTokenHash!, body?.name, req.headers['user-agent']));
  }

  @Post(':id/open')
  @HttpCode(200)
  async open(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Req() req: FastifyRequest,
    @Res({ passthrough: true }) res: FastifyReply,
  ) {
    return this.use(res, await this.auth.openTeam(user, req.sessionTokenHash!, id, req.headers['user-agent']));
  }

  /** Leave the open team. */
  @Post('leave')
  @HttpCode(200)
  async leave(@CurrentUser() user: AuthUser, @Req() req: FastifyRequest, @Res({ passthrough: true }) res: FastifyReply) {
    return this.use(res, await this.auth.leaveTeam(user, req.sessionTokenHash!, req.headers['user-agent']));
  }

  private use(res: FastifyReply, { token, user }: { token: string; user: AuthUser }) {
    res.setCookie(SESSION_COOKIE, token, sessionCookieOptions());
    return user;
  }
}
