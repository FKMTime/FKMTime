import { Controller, Get, Headers } from '@nestjs/common';

import { VolunteersService } from './volunteers.service';

/**
 * What a paired venue screen fetches for itself, with its own token rather
 * than a user's sign-in (SPEC-022)
 */
@Controller('screen')
export class ScreenFeedController {
  constructor(private readonly volunteersService: VolunteersService) {}

  @Get('missing-volunteers')
  async missingVolunteers(@Headers('x-screen-token') token?: string) {
    const screen = await this.volunteersService.screenFor(token);
    return { groups: await this.volunteersService.missing(screen.roomId) };
  }
}
