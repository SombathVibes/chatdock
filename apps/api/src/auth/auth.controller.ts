import { Body, Controller, Get, HttpCode, Post, Req, Res } from '@nestjs/common';
import { RouteConfig } from '@nestjs/platform-fastify';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { AllowPendingPasswordChange, CurrentUser, Public, SESSION_COOKIE, type AuthUser } from './auth.decorators.js';
import { sessionCookieOptions } from './auth.guard.js';
import { AuthService } from './auth.service.js';

@Controller('auth')
export class AuthController {
  constructor(private readonly auth: AuthService) {}

  /** 5 attempts per minute per IP, to slow down password guessing. */
  @Public()
  @Post('login')
  @HttpCode(200)
  @RouteConfig({ rateLimit: { max: 5, timeWindow: '1 minute' } })
  async login(
    @Body() body: { username?: unknown; password?: unknown },
    @Req() req: FastifyRequest,
    @Res({ passthrough: true }) res: FastifyReply,
  ) {
    const { token, user } = await this.auth.login(body?.username, body?.password, req.headers['user-agent']);
    res.setCookie(SESSION_COOKIE, token, sessionCookieOptions());
    return user;
  }

  @AllowPendingPasswordChange()
  @Post('logout')
  @HttpCode(204)
  async logout(@Req() req: FastifyRequest, @Res({ passthrough: true }) res: FastifyReply) {
    await this.auth.logout(req.sessionTokenHash!);
    res.clearCookie(SESSION_COOKIE, { path: '/' });
  }

  @AllowPendingPasswordChange()
  @Get('me')
  me(@CurrentUser() user: AuthUser) {
    return user;
  }

  @AllowPendingPasswordChange()
  @Post('password')
  @HttpCode(204)
  @RouteConfig({ rateLimit: { max: 10, timeWindow: '1 minute' } })
  changePassword(
    @CurrentUser() user: AuthUser,
    @Req() req: FastifyRequest,
    @Body() body: { currentPassword?: unknown; newPassword?: unknown },
  ) {
    return this.auth.changePassword(user, req.sessionTokenHash!, body?.currentPassword, body?.newPassword);
  }
}
