import { Controller, Get, Post, UseGuards } from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';
import { AdminGuard } from 'src/auth/guards/admin.guard';

import { PhoneKeyService } from './phone-key.service';

@UseGuards(AuthGuard('jwt'), AdminGuard)
@Controller('phone-keys')
export class PhoneKeyController {
  constructor(private readonly phoneKeyService: PhoneKeyService) {}

  @Get('status')
  status() {
    return this.phoneKeyService.status();
  }

  @Post('refresh')
  async refresh() {
    return await this.phoneKeyService.refresh();
  }
}
