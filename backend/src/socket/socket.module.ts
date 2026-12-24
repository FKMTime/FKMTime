import { forwardRef, Module } from '@nestjs/common';

import { AppModule } from '../app.module';
import { AttendanceModule } from '../attendance/attendance.module';
import { CompetitionModule } from '../competition/competition.module';
import { DeviceModule } from '../device/device.module';
import { PersonModule } from '../person/person.module';
import { PhoneKeyModule } from '../phone-key/phone-key.module';
import { ResultModule } from '../result/result.module';
import { ConnectorStatusService } from './connectorStatus.service';
import { SocketController } from './socket.controller';
import { SocketServer } from './socket.server';
import { SocketService } from './socket.service';

@Module({
  imports: [
    forwardRef(() => ResultModule),
    forwardRef(() => DeviceModule),
    forwardRef(() => AttendanceModule),
    forwardRef(() => CompetitionModule),
    forwardRef(() => PersonModule),
    forwardRef(() => PhoneKeyModule),
    forwardRef(() => AppModule),
  ],
  providers: [
    SocketServer,
    SocketService,
    SocketController,
    ConnectorStatusService,
  ],
  controllers: [],
  exports: [SocketServer, SocketController],
})
export class SocketModule {}
