import { Controller, Get, Headers } from '@nestjs/common';

import { WAITING_AREA_INSTRUCTION } from '../competition/groupAnnouncement';
import { AnnouncementService } from './announcement.service';
import { VolunteersService } from './volunteers.service';

/**
 * What a paired venue screen fetches for itself, with its own token rather
 * than a user's sign-in (SPEC-022)
 */
@Controller('screen')
export class ScreenFeedController {
  constructor(
    private readonly volunteersService: VolunteersService,
    private readonly announcementService: AnnouncementService,
  ) {}

  @Get('missing-volunteers')
  async missingVolunteers(@Headers('x-screen-token') token?: string) {
    const screen = await this.volunteersService.screenFor(token);
    return { groups: await this.volunteersService.missing(screen.roomId) };
  }

  /** The line under a "starting soon" card, as the group cards carry it */
  @Get('waiting-area')
  async waitingArea(@Headers('x-screen-token') token?: string) {
    await this.volunteersService.screenFor(token);
    const { waitingAreaText } = await this.announcementService.settings();
    return { text: waitingAreaText ?? WAITING_AREA_INSTRUCTION };
  }
}
