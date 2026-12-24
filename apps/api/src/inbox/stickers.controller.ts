import { Body, Controller, Delete, Get, Header, HttpCode, Param, Post } from '@nestjs/common';
import { Can, CurrentUser, type AuthUser } from '../auth/auth.decorators.js';
import { StickersService } from './stickers.service.js';

@Controller('stickers')
export class StickersController {
  constructor(private readonly stickers: StickersService) {}

  @Get()
  list(@CurrentUser() user: AuthUser) {
    return this.stickers.list(user.teamId);
  }

  @Get('emoji')
  @Header('Cache-Control', 'private, max-age=3600')
  emoji(@CurrentUser() user: AuthUser) {
    return this.stickers.animatedEmoji(user.teamId);
  }

  @Get('discover')
  discover(@CurrentUser() user: AuthUser) {
    return this.stickers.discover(user.teamId);
  }

  @Get('sets/:name')
  getSet(@CurrentUser() user: AuthUser, @Param('name') name: string) {
    return this.stickers.getSet(user.teamId, name);
  }

  /** Body: { link } — a t.me/addstickers/… link or a set name. */
  @Can('stickers')
  @Post('sets')
  add(@CurrentUser() user: AuthUser, @Body() body: { link?: unknown }) {
    return this.stickers.addSet(user.teamId, typeof body?.link === 'string' ? body.link : '');
  }

  @Can('stickers')
  @Delete('sets/:name')
  @HttpCode(204)
  remove(@CurrentUser() user: AuthUser, @Param('name') name: string) {
    return this.stickers.removeSet(user.teamId, name);
  }
}
