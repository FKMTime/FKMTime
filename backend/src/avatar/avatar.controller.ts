import {
  Controller,
  Get,
  HttpException,
  Param,
  ParseIntPipe,
  Res,
} from '@nestjs/common';
import type { Response } from 'express';

import { AvatarCacheService } from './avatarCache.service';

@Controller('avatars')
export class AvatarController {
  constructor(private readonly avatarCacheService: AvatarCacheService) {}

  /**
   * Public: the live boards show it on the public page and the TV. Serves
   * the stored copy, so it works at a venue without internet; without one
   * yet it sends the browser to the WCA (SPEC-017)
   */
  @Get(':registrantId')
  async getAvatar(
    @Param('registrantId', ParseIntPipe) registrantId: number,
    @Res() res: Response,
  ) {
    const person =
      await this.avatarCacheService.getByRegistrantId(registrantId);
    if (!person?.avatarUrl) {
      throw new HttpException('This person has no avatar', 404);
    }
    const copy = person.cachedAvatar;
    if (copy && copy.sourceUrl === person.avatarUrl) {
      res.set({
        'Content-Type': copy.contentType,
        'X-Content-Type-Options': 'nosniff',
        'Cache-Control': 'public, max-age=3600',
      });
      res.send(Buffer.from(copy.data));
      return;
    }
    // Not stored yet, or the avatar changed since: the copy comes with the
    // next refresh, so the browser mustn't keep this answer
    res.set('Cache-Control', 'no-store');
    res.redirect(302, person.avatarUrl);
  }
}
