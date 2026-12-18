import { Module } from '@nestjs/common';

import { AuthModule } from '../auth/auth.module';
import { AnnouncementController } from './announcement.controller';
import { AnnouncementService } from './announcement.service';
import { SceneController } from './scene.controller';
import { SceneService } from './scene.service';
import { ScreenController } from './screen.controller';
import { ScreenGateway } from './screen.gateway';
import { ScreenService } from './screen.service';
import { ScreenFeedController } from './screenFeed.controller';
import { VolunteersService } from './volunteers.service';

@Module({
  providers: [
    ScreenService,
    ScreenGateway,
    AnnouncementService,
    SceneService,
    VolunteersService,
  ],
  controllers: [
    ScreenController,
    AnnouncementController,
    SceneController,
    ScreenFeedController,
  ],
  imports: [AuthModule],
  exports: [ScreenService, ScreenGateway],
})
export class ScreenModule {}
