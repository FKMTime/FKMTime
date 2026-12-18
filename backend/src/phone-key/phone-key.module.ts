import { Module } from '@nestjs/common';
import { AuthModule } from 'src/auth/auth.module';
import { CloudModule } from 'src/cloud/cloud.module';

import { PhoneKeyController } from './phone-key.controller';
import { PhoneKeyService } from './phone-key.service';

@Module({
  imports: [AuthModule, CloudModule],
  providers: [PhoneKeyService],
  controllers: [PhoneKeyController],
  exports: [PhoneKeyService],
})
export class PhoneKeyModule {}
