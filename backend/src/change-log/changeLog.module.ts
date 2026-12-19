import { Module } from '@nestjs/common';

import { ChangeLogService } from './changeLog.service';

@Module({
  providers: [ChangeLogService],
})
export class ChangeLogModule {}
