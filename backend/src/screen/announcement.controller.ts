import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Put,
  UseGuards,
} from '@nestjs/common';
import { OrganizerGuard } from 'src/auth/guards/organizer.guard';

import { AnnouncementService } from './announcement.service';
import {
  AnnouncementSettingsDto,
  CallNextGroupDto,
  CreateAnnouncementDto,
} from './dto/announcement.dto';
import { ScreenGateway } from './screen.gateway';

@Controller('announcements')
export class AnnouncementController {
  constructor(
    private readonly announcementService: AnnouncementService,
    private readonly screenGateway: ScreenGateway,
  ) {}

  /**
   * Public, like the live solving page: a screen that starts or reconnects
   * shows the messages still up
   */
  @Get()
  async active() {
    return this.announcementService.active();
  }

  @Post()
  @UseGuards(OrganizerGuard)
  async create(@Body() dto: CreateAnnouncementDto) {
    const announcement = await this.announcementService.create(dto);
    this.screenGateway.announce(announcement);
    return announcement;
  }

  @Post(':id/clear')
  @UseGuards(OrganizerGuard)
  @HttpCode(HttpStatus.NO_CONTENT)
  async clear(@Param('id') id: string) {
    await this.announcementService.clear(id);
    this.screenGateway.announcementCleared(id);
  }

  @Post('next-group')
  @UseGuards(OrganizerGuard)
  async callNextGroup(@Body() dto: CallNextGroupDto) {
    const card = await this.announcementService.nextGroupCard(dto.roomId);
    this.screenGateway.announce(card);
    return card;
  }

  @Get('settings')
  @UseGuards(OrganizerGuard)
  async settings() {
    return this.announcementService.settings();
  }

  @Put('settings')
  @UseGuards(OrganizerGuard)
  async updateSettings(@Body() dto: AnnouncementSettingsDto) {
    const settings = await this.announcementService.updateSettings(dto);
    this.screenGateway.announcementSettingsUpdated();
    return settings;
  }
}
