import { Global, Module } from '@nestjs/common';
import { EdgeController } from './edge.controller.js';
import { EdgeService } from './edge.service.js';

@Global()
@Module({ controllers: [EdgeController], providers: [EdgeService], exports: [EdgeService] })
export class EdgeModule {}
