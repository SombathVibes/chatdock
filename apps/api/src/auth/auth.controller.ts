import { Body, Controller, Get, HttpCode, Post, Req, Res } from '@nestjs/common';
import { RouteConfig } from '@nestjs/platform-fastify';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { AllowPendingPasswordChange, CurrentUser, Public, SESSION_COOKIE, type AuthUser } from './auth.decorators.js';
import { sessionCookieOptions } from './auth.guard.js';
import { AuthService } from './auth.service.js';

const byIp = (req: FastifyRequest) => req.ip;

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

  /** For the login page. */
  @Public()
  @Get('options')
  options() {
    return { signup: this.auth.signupOpen };
  }

  /** Create a team and become its owner. */
  @Public()
  @Post('signup')
  @HttpCode(200)
  @RouteConfig({ rateLimit: { max: 10, timeWindow: '1 hour', keyGenerator: byIp } })
  async signup(
    @Body() body: { teamName?: unknown; username?: unknown; displayName?: unknown; password?: unknown },
    @Req() req: FastifyRequest,
    @Res({ passthrough: true }) res: FastifyReply,
  ) {
    const { teamName, username, displayName, password } = body ?? {};
    const { token, user } = await this.auth.signup({ teamName, username, displayName, password }, req.headers['user-agent']);
    res.setCookie(SESSION_COOKIE, token, sessionCookieOptions());
    return user;
  }

  /** The invite's secret is in the body, so it never lands in a server log. */
  @Public()
  @Post('invite/check')
  @HttpCode(200)
  @RouteConfig({ rateLimit: { max: 30, timeWindow: '1 minute', keyGenerator: byIp } })
  checkInvite(@Body() body: { token?: unknown }) {
    return this.auth.checkInvite(body?.token);
  }

  @Public()
  @Post('invite/accept')
  @HttpCode(200)
  @RouteConfig({ rateLimit: { max: 10, timeWindow: '1 minute', keyGenerator: byIp } })
  async acceptInvite(
    @Body() body: { token?: unknown; username?: unknown; displayName?: unknown; password?: unknown },
    @Req() req: FastifyRequest,
    @Res({ passthrough: true }) res: FastifyReply,
  ) {
    const { username, displayName, password } = body ?? {};
    const { token, user } = await this.auth.acceptInvite(
      body?.token,
      { username, displayName, password },
      req.headers['user-agent'],
    );
    res.setCookie(SESSION_COOKIE, token, sessionCookieOptions());
    return user;
  }

  /** Join with an account that exists already. */
  @Public()
  @Post('invite/login')
  @HttpCode(200)
  @RouteConfig({ rateLimit: { max: 5, timeWindow: '1 minute' } })
  async acceptInviteWithLogin(
    @Body() body: { token?: unknown; username?: unknown; password?: unknown },
    @Req() req: FastifyRequest,
    @Res({ passthrough: true }) res: FastifyReply,
  ) {
    const { username, password } = body ?? {};
    const { token, user } = await this.auth.acceptInviteWithLogin(body?.token, { username, password }, req.headers['user-agent']);
    res.setCookie(SESSION_COOKIE, token, sessionCookieOptions());
    return user;
  }

  /** Join with the account that is logged in here. */
  @Post('invite/join')
  @HttpCode(200)
  @RouteConfig({ rateLimit: { max: 10, timeWindow: '1 minute', keyGenerator: byIp } })
  async join(
    @CurrentUser() actor: AuthUser,
    @Body() body: { token?: unknown },
    @Req() req: FastifyRequest,
    @Res({ passthrough: true }) res: FastifyReply,
  ) {
    const { token, user } = await this.auth.joinTeam(actor, req.sessionTokenHash!, body?.token, req.headers['user-agent']);
    res.setCookie(SESSION_COOKIE, token, sessionCookieOptions());
    return user;
  }

  @AllowPendingPasswordChange()
  @Post('logout')
  @HttpCode(204)
  async logout(@CurrentUser() user: AuthUser, @Req() req: FastifyRequest, @Res({ passthrough: true }) res: FastifyReply) {
    await this.auth.logout(user, req.sessionTokenHash!);
    res.clearCookie(SESSION_COOKIE, { path: '/' });
  }

  @AllowPendingPasswordChange()
  @Get('me')
  me(@CurrentUser() user: AuthUser, @Req() req: FastifyRequest) {
    return this.auth.fresh(user, req.cookies[SESSION_COOKIE]);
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
