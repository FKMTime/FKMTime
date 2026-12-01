import { Controller, Get, Post, UseGuards } from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';
import { OrganizerGuard } from 'src/auth/guards/organizer.guard';

import { RecordsService } from './records.service';

@Controller('records')
export class RecordsController {
  constructor(private readonly recordsService: RecordsService) {}

  /** Public: the public live solving page and the TV tag records too */
  @Get('public')
  async getPublicRecords() {
    return await this.recordsService.getPublicRecords();
  }

  @UseGuards(AuthGuard('jwt'), OrganizerGuard)
  @Get('status')
  async getStatus() {
    return { fetchedAt: await this.recordsService.getFetchedAt() };
  }

  @UseGuards(AuthGuard('jwt'), OrganizerGuard)
  @Post('refresh')
  async refresh() {
    return await this.recordsService.refresh();
  }
}
