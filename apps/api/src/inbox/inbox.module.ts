import { Module } from '@nestjs/common';
import { FacebookController } from '../channels/facebook/facebook.controller.js';
import { FacebookService } from '../channels/facebook/facebook.service.js';
import { MediaController } from '../media/media.controller.js';
import { MediaStore } from '../media/media-store.js';
import { TelegramController, TelegramWebhookController } from '../channels/telegram/telegram.controller.js';
import { TelegramService } from '../channels/telegram/telegram.service.js';
import { InboxController } from './inbox.controller.js';
import { InboxGateway } from './inbox.gateway.js';
import { InboxService } from './inbox.service.js';
import { MessagingService } from './messaging.service.js';
import { StickersController } from './stickers.controller.js';
import { StickersService } from './stickers.service.js';

import { ChannelsController } from '../channels/channels.controller.js';
@Module({
  controllers: [ChannelsController, InboxController, TelegramController, TelegramWebhookController, StickersController, FacebookController, MediaController],
  providers: [InboxGateway, InboxService, MessagingService, StickersService, TelegramService, FacebookService, MediaStore],
})
export class InboxModule {}
