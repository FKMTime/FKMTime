import { forwardRef, Module } from '@nestjs/common';
import { AppModule } from 'src/app.module';
import { AuthModule } from 'src/auth/auth.module';
import { AvatarModule } from 'src/avatar/avatar.module';
import { DbModule } from 'src/db/db.module';
import { DeviceModule } from 'src/device/device.module';
import { PersonModule } from 'src/person/person.module';
import { PersonHistoryModule } from 'src/person-history/person-history.module';
import { PhoneKeyModule } from 'src/phone-key/phone-key.module';
import { RecordsModule } from 'src/records/records.module';
import { ResultModule } from 'src/result/result.module';
import { WcaCareerModule } from 'src/wca-career/wca-career.module';

import { IntegratedLiveController } from '../integrated-live/integratedLive.controller';
import { IntegratedLiveService } from '../integrated-live/integratedLive.service';
import { IntegratedLiveRoundsService } from '../integrated-live/integratedLiveRounds.service';
import { SocketModule } from '../socket/socket.module';
import { WcaModule } from '../wca/wca.module';
import { AutoSetupGateway } from './autosetup.gateway';
import { CompetitionController } from './competition.controller';
import { CompetitionService } from './competition.service';
import { ImportService } from './import.service';
import { IntegratedLiveConnectionService } from './integratedLiveConnection.service';
import { RoomsService } from './rooms.service';
import { ScoretakersService } from './scoretakers.service';
import { StatisticsService } from './statistics.service';
import { SyncService } from './sync.service';

@Module({
  providers: [
    CompetitionService,
    RoomsService,
    ImportService,
    SyncService,
    StatisticsService,
    AutoSetupGateway,
    IntegratedLiveConnectionService,
    IntegratedLiveService,
    IntegratedLiveRoundsService,
    ScoretakersService,
  ],
  controllers: [CompetitionController, IntegratedLiveController],
  imports: [
    AuthModule,
    WcaModule,
    RecordsModule,
    AvatarModule,
    DbModule,
    PhoneKeyModule,
    PersonHistoryModule,
    WcaCareerModule,
    forwardRef(() => SocketModule),
    forwardRef(() => ResultModule),
    forwardRef(() => PersonModule),
    forwardRef(() => AppModule),
    forwardRef(() => DeviceModule),
  ],
  exports: [
    CompetitionService,
    SyncService,
    IntegratedLiveConnectionService,
    IntegratedLiveService,
    IntegratedLiveRoundsService,
  ],
})
export class CompetitionModule {}
