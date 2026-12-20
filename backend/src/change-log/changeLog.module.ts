import { Module } from '@nestjs/common';

import { CloudModule } from '../cloud/cloud.module';
import { ChangeLogService } from './changeLog.service';
import { UplinkController } from './uplink.controller';
import { UplinkService } from './uplink.service';

@Module({
  imports: [CloudModule],
  providers: [ChangeLogService, UplinkService],
  controllers: [UplinkController],
})
export class ChangeLogModule {}
