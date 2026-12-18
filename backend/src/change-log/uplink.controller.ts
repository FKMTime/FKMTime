import { Controller, Get, UseGuards } from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';
import { OrganizerGuard } from 'src/auth/guards/organizer.guard';

import { UplinkService, UplinkStatus } from './uplink.service';

@Controller('cloud')
export class UplinkController {
  constructor(private readonly uplinkService: UplinkService) {}

  /** Whether the change log reaches the FKMTime cloud */
  @UseGuards(AuthGuard('jwt'), OrganizerGuard)
  @Get('status')
  async getStatus(): Promise<UplinkStatus> {
    return await this.uplinkService.status();
  }
}
