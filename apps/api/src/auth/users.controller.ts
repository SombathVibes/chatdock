import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post } from '@nestjs/common';
import { Can, CurrentUser, type AuthUser } from './auth.decorators.js';
import { AuthService } from './auth.service.js';

/** Team management: owners manage everyone, admins manage agents. */
@Controller('users')
@Can('team')
export class UsersController {
  constructor(private readonly auth: AuthService) {}

  @Get()
  list(@CurrentUser() actor: AuthUser) {
    return this.auth.listUsers(actor.teamId);
  }

  @Patch(':id')
  update(
    @CurrentUser() actor: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: { displayName?: unknown; role?: unknown; disabled?: unknown; permissions?: unknown },
  ) {
    return this.auth.updateUser(actor, id, body ?? {});
  }

  @Post(':id/reset-password')
  resetPassword(@CurrentUser() actor: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.auth.resetPassword(actor, id);
  }
}

/** Links to join the team: owners invite anyone, admins invite agents. */
@Controller('invites')
@Can('team')
export class InvitesController {
  constructor(private readonly auth: AuthService) {}

  @Get()
  list(@CurrentUser() actor: AuthUser) {
    return this.auth.listInvites(actor.teamId);
  }

  @Post()
  create(@CurrentUser() actor: AuthUser, @Body() body: { role?: unknown }) {
    return this.auth.createInvite(actor, body?.role);
  }

  @Delete(':id')
  @HttpCode(204)
  cancel(@CurrentUser() actor: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.auth.cancelInvite(actor, id);
  }
}
