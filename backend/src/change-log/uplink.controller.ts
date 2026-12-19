import { Controller, Get, HttpCode, Post, UseGuards } from '@nestjs/common';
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

  /** Sends the change log now, instead of after a wait */
  @UseGuards(AuthGuard('jwt'), OrganizerGuard)
  @Post('retry')
  @HttpCode(202)
  retry(): void {
    this.uplinkService.retry();
  }
}
