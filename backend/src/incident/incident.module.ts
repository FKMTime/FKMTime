import { forwardRef, Module } from '@nestjs/common';
import { AppModule } from 'src/app.module';
import { DeviceModule } from 'src/device/device.module';

import { IncidentController } from './incident.controller';
import { IncidentService } from './incident.service';
import { StationIncidentsService } from './stationIncidents.service';

@Module({
  providers: [IncidentService, StationIncidentsService],
  controllers: [IncidentController],
  exports: [IncidentService],
  imports: [forwardRef(() => DeviceModule), forwardRef(() => AppModule)],
})
export class IncidentModule {}
