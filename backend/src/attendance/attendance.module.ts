import { forwardRef, Module } from '@nestjs/common';
import { AppModule } from 'src/app.module';
import { CompetitionModule } from 'src/competition/competition.module';

import { AuthModule } from '../auth/auth.module';
import { AttendanceController } from './attendance.controller';
import { AttendanceService } from './attendance.service';
import { AttendanceScopeModule } from './attendanceScope.module';
import { ReplacementsService } from './replacements.service';

@Module({
  providers: [AttendanceService, ReplacementsService],
  controllers: [AttendanceController],
  imports: [
    AuthModule,
    AttendanceScopeModule,
    forwardRef(() => AppModule),
    forwardRef(() => CompetitionModule),
  ],
  exports: [AttendanceService],
})
export class AttendanceModule {}
