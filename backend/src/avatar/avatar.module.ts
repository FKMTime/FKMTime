import { Module } from '@nestjs/common';

import { AvatarController } from './avatar.controller';
import { AvatarCacheService } from './avatarCache.service';

@Module({
  providers: [AvatarCacheService],
  controllers: [AvatarController],
  exports: [AvatarCacheService],
})
export class AvatarModule {}
