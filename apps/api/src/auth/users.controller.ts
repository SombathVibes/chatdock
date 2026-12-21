import { Body, Controller, Get, Param, ParseUUIDPipe, Patch, Post } from '@nestjs/common';
import { CurrentUser, Roles, type AuthUser } from './auth.decorators.js';
import { AuthService } from './auth.service.js';

/** Team management: owners manage everyone, admins manage agents. */
@Controller('users')
@Roles('owner', 'admin')
export class UsersController {
  constructor(private readonly auth: AuthService) {}

  @Get()
  list() {
    return this.auth.listUsers();
  }

  /** Creates the account with a temporary password, returned once. */
  @Post()
  create(
    @CurrentUser() actor: AuthUser,
    @Body() body: { username?: unknown; displayName?: unknown; role?: unknown },
  ) {
    return this.auth.createUser(actor, {
      username: body?.username,
      displayName: body?.displayName,
      role: body?.role,
    });
  }

  @Patch(':id')
  update(
    @CurrentUser() actor: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: { displayName?: unknown; role?: unknown; disabled?: unknown },
  ) {
    return this.auth.updateUser(actor, id, body ?? {});
  }

  @Post(':id/reset-password')
  resetPassword(@CurrentUser() actor: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.auth.resetPassword(actor, id);
  }
}
