import { Body, Controller, Delete, Get, Header, HttpCode, Param, Post } from '@nestjs/common';
import { StickersService } from './stickers.service.js';

@Controller('stickers')
export class StickersController {
  constructor(private readonly stickers: StickersService) {}

  @Get()
  list() {
    return this.stickers.list();
  }

  @Get('emoji')
  @Header('Cache-Control', 'private, max-age=3600')
  emoji() {
    return this.stickers.animatedEmoji();
  }

  @Get('discover')
  discover() {
    return this.stickers.discover();
  }

  @Get('sets/:name')
  getSet(@Param('name') name: string) {
    return this.stickers.getSet(name);
  }

  /** Body: { link } — a t.me/addstickers/… link or a set name. */
  @Post('sets')
  add(@Body() body: { link?: unknown }) {
    return this.stickers.addSet(typeof body?.link === 'string' ? body.link : '');
  }

  @Delete('sets/:name')
  @HttpCode(204)
  remove(@Param('name') name: string) {
    return this.stickers.removeSet(name);
  }
}
