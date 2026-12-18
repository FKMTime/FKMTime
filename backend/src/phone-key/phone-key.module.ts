import { forwardRef, Module } from '@nestjs/common';
import { AuthModule } from 'src/auth/auth.module';
import { CloudModule } from 'src/cloud/cloud.module';
import { PersonModule } from 'src/person/person.module';

import { PhoneKeyController } from './phone-key.controller';
import { PhoneKeyService } from './phone-key.service';
import { PhoneTapService } from './phone-tap.service';

@Module({
  imports: [AuthModule, CloudModule, forwardRef(() => PersonModule)],
  providers: [PhoneKeyService, PhoneTapService],
  controllers: [PhoneKeyController],
  exports: [PhoneKeyService, PhoneTapService],
})
export class PhoneKeyModule {}
