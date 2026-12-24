import { Global, Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { AuthController } from './auth.controller.js';
import { AuthGuard } from './auth.guard.js';
import { AuthService } from './auth.service.js';
import { TeamsController } from './teams.controller.js';
import { InvitesController, UsersController } from './users.controller.js';

@Global()
@Module({
  controllers: [AuthController, TeamsController, UsersController, InvitesController],
  providers: [AuthService, { provide: APP_GUARD, useClass: AuthGuard }],
  exports: [AuthService],
})
export class AuthModule {}
