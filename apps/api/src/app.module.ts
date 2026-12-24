import { Module } from '@nestjs/common';
import { AuthModule } from './auth/auth.module.js';
import { DbModule } from './db/db.module.js';
import { EdgeModule } from './edge/edge.module.js';
import { InboxModule } from './inbox/inbox.module.js';
import { LinkPreviewModule } from './link-preview/link-preview.module.js';

@Module({
  imports: [DbModule, EdgeModule, AuthModule, InboxModule, LinkPreviewModule],
})
export class AppModule {}
