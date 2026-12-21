import {
  ForbiddenException,
  Injectable,
  UnauthorizedException,
  type CanActivate,
  type ExecutionContext,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { FastifyReply, FastifyRequest } from 'fastify';
import type { UserRole } from '../db/schema.js';
import { ALLOW_PASSWORD_CHANGE, IS_PUBLIC, ROLES, SESSION_COOKIE } from './auth.decorators.js';
import { AuthService, SESSION_TTL_MS } from './auth.service.js';

export function sessionCookieOptions() {
  return {
    httpOnly: true,
    sameSite: 'lax' as const,
    secure: process.env.NODE_ENV === 'production',
    path: '/',
    maxAge: SESSION_TTL_MS / 1000,
  };
}

/**
 * Applied to every HTTP route. Locked by default: a route is open only when it
 * is marked @Public().
 */
@Injectable()
export class AuthGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly auth: AuthService,
  ) {}

  async canActivate(ctx: ExecutionContext) {
    if (ctx.getType() !== 'http') return true;
    const targets = [ctx.getHandler(), ctx.getClass()];
    if (this.reflector.getAllAndOverride<boolean>(IS_PUBLIC, targets)) return true;

    const req = ctx.switchToHttp().getRequest<FastifyRequest>();
    const res = ctx.switchToHttp().getResponse<FastifyReply>();
    const session = await this.auth.validate(req.cookies?.[SESSION_COOKIE]);
    if (!session) throw new UnauthorizedException('Please log in.');

    req.user = session.user;
    req.sessionTokenHash = session.tokenHash;
    if (session.refreshed) {
      res.setCookie(SESSION_COOKIE, req.cookies[SESSION_COOKIE]!, sessionCookieOptions());
    }

    if (session.user.mustChangePassword && !this.reflector.getAllAndOverride<boolean>(ALLOW_PASSWORD_CHANGE, targets)) {
      throw new ForbiddenException({ message: 'Change your temporary password first.', code: 'PASSWORD_CHANGE_REQUIRED' });
    }

    const roles = this.reflector.getAllAndOverride<UserRole[] | undefined>(ROLES, targets);
    if (roles && !roles.includes(session.user.role)) {
      throw new ForbiddenException("You don't have permission to do that.");
    }
    return true;
  }
}
