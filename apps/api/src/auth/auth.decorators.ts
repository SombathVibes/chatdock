import { createParamDecorator, SetMetadata, type ExecutionContext } from '@nestjs/common';
import type { Permission, UserRole } from '../db/schema.js';
import type { Permissions } from './permissions.js';

export interface AuthUser {
  id: string;
  username: string;
  displayName: string;
  role: UserRole;
  permissions: Permissions;
  mustChangePassword: boolean;
  /** Everything this person may see belongs to this team. */
  teamId: string;
  teamName: string;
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

export const CAN = 'auth:can';
/** Route needs all of these permissions. */
export const Can = (...permissions: Permission[]) => SetMetadata(CAN, permissions);

export const ALLOW_PASSWORD_CHANGE = 'auth:allow-password-change';
/** Route stays usable while the user still has to replace a temporary password. */
export const AllowPendingPasswordChange = () => SetMetadata(ALLOW_PASSWORD_CHANGE, true);

/** The logged-in user. */
export const CurrentUser = createParamDecorator(
  (_: unknown, ctx: ExecutionContext) => ctx.switchToHttp().getRequest().user as AuthUser,
);
