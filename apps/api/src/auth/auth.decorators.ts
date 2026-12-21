import { createParamDecorator, SetMetadata, type ExecutionContext } from '@nestjs/common';
import type { UserRole } from '../db/schema.js';

export interface AuthUser {
  id: string;
  username: string;
  displayName: string;
  role: UserRole;
  mustChangePassword: boolean;
}

declare module 'fastify' {
  interface FastifyRequest {
    user?: AuthUser;
    sessionTokenHash?: string;
  }
}

export const SESSION_COOKIE = 'dl_session';

export const IS_PUBLIC = 'auth:public';
/** Route needs no login (health check, login itself, platform webhooks). */
export const Public = () => SetMetadata(IS_PUBLIC, true);

export const ROLES = 'auth:roles';
/** Route is limited to these roles. */
export const Roles = (...roles: UserRole[]) => SetMetadata(ROLES, roles);

export const ALLOW_PASSWORD_CHANGE = 'auth:allow-password-change';
/** Route stays usable while the user still has to replace a temporary password. */
export const AllowPendingPasswordChange = () => SetMetadata(ALLOW_PASSWORD_CHANGE, true);

/** The logged-in user. */
export const CurrentUser = createParamDecorator(
  (_: unknown, ctx: ExecutionContext) => ctx.switchToHttp().getRequest().user as AuthUser,
);
