import { MiddlewareConsumer, Module, NestModule } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { APP_FILTER } from '@nestjs/core';
import { ScheduleModule } from '@nestjs/schedule';
import { ThrottlerModule } from '@nestjs/throttler';

import { AppController } from './app.controller';
import { AppGateway } from './app.gateway';
import { AttemptModule } from './attempt/attempt.module';
import { AttendanceModule } from './attendance/attendance.module';
import { AttendanceGroupGuard } from './attendance/attendanceGroup.guard';
import { AttendanceScopeModule } from './attendance/attendanceScope.module';
import { AuthModule } from './auth/auth.module';
import { StageLeaderGuard } from './auth/guards/stageLeader.guard';
import { SocketSessionSweepService } from './auth/socketSessionSweep.service';
import { AvatarModule } from './avatar/avatar.module';
import { ChangeLogModule } from './change-log/changeLog.module';
import { CompetitionModule } from './competition/competition.module';
import { ContestsModule } from './contests/contests.module';
import { DbModule } from './db/db.module';
import { PrismaNotFoundFilter } from './db/prisma-not-found.filter';
import { DelegateGrantModule } from './delegate-grant/delegateGrant.module';
import { DeviceModule } from './device/device.module';
import { validate } from './env.validation';
import { EventsModule } from './events/events.module';
import { H2hModule } from './h2h/h2h.module';
import { IncidentModule } from './incident/incident.module';
import { ServerLogModule } from './logging/serverLog.module';
import { LoggerMiddleware } from './middleware/logger.middleware';
import { PersonModule } from './person/person.module';
import { PhoneKeyModule } from './phone-key/phone-key.module';
import { RecordsModule } from './records/records.module';
import { ResultModule } from './result/result.module';
import { ScrambleSetModule } from './scramble-set/scramble-set.module';
import { ScramblingModule } from './scrambling/scrambling.module';
import { ScramblingDeviceModule } from './scrambling-device/scrambling-device.module';
import { ScreenModule } from './screen/screen.module';
import { SettingsModule } from './settings/settings.module';
import { SocketModule } from './socket/socket.module';
import { StationTesterModule } from './station-tester/station-tester.module';
import { UserModule } from './user/user.module';
import { WcaModule } from './wca/wca.module';

@Module({
  providers: [
    AppGateway,
    StageLeaderGuard,
    AttendanceGroupGuard,
    SocketSessionSweepService,
    { provide: APP_FILTER, useClass: PrismaNotFoundFilter },
  ],
  controllers: [AppController],
  imports: [
    ConfigModule.forRoot({
      envFilePath: process.env.NODE_ENV
        ? `.env.${process.env.NODE_ENV}`
        : '.env',
      validate,
      isGlobal: true,
    }),
    DbModule,
    ScheduleModule.forRoot(),
    ThrottlerModule.forRoot([{ ttl: 60000, limit: 10 }]),
    AuthModule,
    UserModule,
    CompetitionModule,
    PersonModule,
    ResultModule,
    AttemptModule,
    SettingsModule,
    DeviceModule,
    ServerLogModule,
    AttendanceModule,
    AttendanceScopeModule,
    WcaModule,
    RecordsModule,
    AvatarModule,
    SocketModule,
    StationTesterModule,
    EventsModule,
    ContestsModule,
    ScramblingDeviceModule,
    ScrambleSetModule,
    ScramblingModule,
    IncidentModule,
    DelegateGrantModule,
    H2hModule,
    ScreenModule,
    PhoneKeyModule,
    ChangeLogModule,
  ],
  exports: [AppGateway],
})
export class AppModule implements NestModule {
  configure(consumer: MiddlewareConsumer) {
    consumer.apply(LoggerMiddleware).forRoutes('*');
  }
}
