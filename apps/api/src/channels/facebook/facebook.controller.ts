import { randomBytes, timingSafeEqual } from 'node:crypto';
import {
  Body,
  Logger,
  Controller,
  Delete,
  ForbiddenException,
  Get,
  Headers,
  HttpCode,
  Param,
  Post,
  Query,
  Req,
  Res,
  type RawBodyRequest,
} from '@nestjs/common';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { Can, CurrentUser, Public, type AuthUser } from '../../auth/auth.decorators.js';
import { isServerless } from '../../common/background.js';
import { RouteConfig } from '@nestjs/platform-fastify';
import { FacebookService } from './facebook.service.js';
import type { WebhookBody } from './facebook.types.js';

const STATE_COOKIE = 'dl_fb_state';

function sameText(a: string, b: string) {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

@Controller()
export class FacebookController {
  private readonly logger = new Logger(FacebookController.name);

  constructor(private readonly facebook: FacebookService) {}

  /** Facebook calls this once when you save the webhook in the Meta dashboard. */
  @Public()
  @Get('webhooks/facebook')
  verify(
    @Query('hub.mode') mode: string | undefined,
    @Query('hub.verify_token') token: string | undefined,
    @Query('hub.challenge') challenge: string | undefined,
    @Res() reply: FastifyReply,
  ) {
    if (mode !== 'subscribe' || !this.facebook.checkVerifyToken(token) || !challenge || !/^[\w-]{1,128}$/.test(challenge)) {
      throw new ForbiddenException('Verify token does not match');
    }
    return reply.type('text/plain').send(challenge);
  }

  /** New messages. Answer fast (Facebook retries slow webhooks) and process after. */
  @Public()
  @Post('webhooks/facebook')
  @HttpCode(200)
  @RouteConfig({ rateLimit: { max: 1200, timeWindow: '1 minute' } })
  async receive(
    @Req() req: RawBodyRequest<FastifyRequest>,
    @Headers('x-hub-signature-256') signature: string | undefined,
    @Body() body: WebhookBody,
  ) {
    if (!this.facebook.verifySignature(req.rawBody, signature)) {
      this.logger.warn(
        `Webhook refused: ${signature ? 'signature does not match FACEBOOK_APP_SECRET' : 'no signature'} (${req.rawBody?.length ?? 0} bytes)`,
      );
      throw new ForbiddenException('Signature does not match');
    }
    const events = body.entry?.reduce((n, e) => n + (e.messaging?.length ?? 0), 0) ?? 0;
    this.logger.log(`Webhook received: ${body.object ?? '?'} with ${events} event(s)`);
    const work = this.facebook.handleWebhook(body);
    // On Vercel the function may stop after answering, so finish first (Facebook waits up to 20 s).
    if (isServerless()) await work;
    return 'EVENT_RECEIVED';
  }

  /** Where Facebook sends people back after login. Must be listed in the Meta app's Facebook Login settings. */
  private redirectUri() {
    return (
      process.env.FACEBOOK_REDIRECT_URI?.trim() ||
      `${(process.env.WEB_ORIGIN ?? 'http://localhost:3000').replace(/\/$/, '')}/api/channels/facebook/callback`
    );
  }

  private back(reply: FastifyReply, params: Record<string, string>) {
    const web = (process.env.WEB_ORIGIN ?? 'http://localhost:3000').replace(/\/$/, '');
    return reply.redirect(`${web}/?${new URLSearchParams(params)}`, 302);
  }

  /** "Connect Facebook Pages" button: opens Facebook's login window. */
  @Can('channels')
  @Get('channels/facebook/connect')
  connect(@CurrentUser() user: AuthUser, @Res() reply: FastifyReply) {
    if (!this.facebook.loginReady) {
      return this.back(reply, { facebook: 'error', message: 'Facebook is not set up on the server yet (see docs/facebook-setup.md).' });
    }
    // Random state in a short-lived cookie: the callback only accepts the login we started,
    // and only for the team that started it (someone may log in to another team in between).
    const state = randomBytes(24).toString('base64url');
    reply.setCookie(STATE_COOKIE, `${state}.${user.teamId}`, {
      httpOnly: true,
      sameSite: 'lax',
      secure: process.env.NODE_ENV === 'production',
      path: '/api/channels/facebook',
      maxAge: 600,
    });
    return reply.redirect(this.facebook.loginUrl(state, this.redirectUri()), 302);
  }

  @Can('channels')
  @Get('channels/facebook/callback')
  async callback(
    @CurrentUser() user: AuthUser,
    @Query('code') code: string | undefined,
    @Query('state') state: string | undefined,
    @Query('error_description') error: string | undefined,
    @Req() req: FastifyRequest,
    @Res() reply: FastifyReply,
  ) {
    const expected = req.cookies?.[STATE_COOKIE];
    reply.clearCookie(STATE_COOKIE, { path: '/api/channels/facebook' });
    if (error) return this.back(reply, { facebook: 'error', message: error });
    if (!code || !state || !expected || !sameText(`${state}.${user.teamId}`, expected)) {
      return this.back(reply, { facebook: 'error', message: 'The Facebook login expired or was not started here. Please try again.' });
    }
    try {
      const { connected, failed } = await this.facebook.completeLogin(user.teamId, code, this.redirectUri());
      return this.back(reply, {
        facebook: 'connected',
        pages: connected.join(', '),
        ...(failed.length ? { failed: failed.join(', ') } : {}),
      });
    } catch (err) {
      this.logger.warn(`Facebook Login failed: ${(err as Error).message}`);
      return this.back(reply, { facebook: 'error', message: (err as Error).message });
    }
  }

  @Can('channels')
  @Delete('channels/facebook/pages/:pageId')
  @HttpCode(204)
  async disconnect(@CurrentUser() user: AuthUser, @Param('pageId') pageId: string) {
    await this.facebook.disconnect(user.teamId, pageId);
  }

  /** For the "Connect Facebook Pages" screen. */
  @Can('channels')
  @Get('channels/facebook/status')
  status(@CurrentUser() user: AuthUser) {
    return this.facebook.status(user.teamId);
  }
}
