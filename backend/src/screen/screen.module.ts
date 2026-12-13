import { Module } from '@nestjs/common';

import { AuthModule } from '../auth/auth.module';
import { ScreenController } from './screen.controller';
import { ScreenGateway } from './screen.gateway';
import { ScreenService } from './screen.service';

@Module({
  providers: [ScreenService, ScreenGateway],
  controllers: [ScreenController],
  imports: [AuthModule],
  exports: [ScreenService, ScreenGateway],
})
export class ScreenModule {}
