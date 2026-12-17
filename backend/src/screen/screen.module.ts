import { Module } from '@nestjs/common';

import { AuthModule } from '../auth/auth.module';
import { AnnouncementController } from './announcement.controller';
import { AnnouncementService } from './announcement.service';
import { ScreenController } from './screen.controller';
import { ScreenGateway } from './screen.gateway';
import { ScreenService } from './screen.service';

@Module({
  providers: [ScreenService, ScreenGateway, AnnouncementService],
  controllers: [ScreenController, AnnouncementController],
  imports: [AuthModule],
  exports: [ScreenService, ScreenGateway],
})
export class ScreenModule {}
