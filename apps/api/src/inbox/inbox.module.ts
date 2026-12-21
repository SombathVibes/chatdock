import { Module } from '@nestjs/common';
import { TelegramController } from '../channels/telegram/telegram.controller.js';
import { TelegramService } from '../channels/telegram/telegram.service.js';
import { InboxController } from './inbox.controller.js';
import { InboxGateway } from './inbox.gateway.js';
import { InboxService } from './inbox.service.js';
import { MessagingService } from './messaging.service.js';
import { StickersController } from './stickers.controller.js';
import { StickersService } from './stickers.service.js';

@Module({
  controllers: [InboxController, TelegramController, StickersController],
  providers: [InboxGateway, InboxService, MessagingService, StickersService, TelegramService],
})
export class InboxModule {}
