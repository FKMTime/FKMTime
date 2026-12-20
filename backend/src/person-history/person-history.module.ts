import { Module } from '@nestjs/common';
import { CloudModule } from 'src/cloud/cloud.module';

import { PersonHistoryService } from './person-history.service';

@Module({
  imports: [CloudModule],
  providers: [PersonHistoryService],
  exports: [PersonHistoryService],
})
export class PersonHistoryModule {}
