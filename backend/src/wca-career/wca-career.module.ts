import { Module } from '@nestjs/common';

import { WcaCareerService } from './wca-career.service';

@Module({
  providers: [WcaCareerService],
  exports: [WcaCareerService],
})
export class WcaCareerModule {}
