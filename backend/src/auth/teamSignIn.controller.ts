import {
  Body,
  Controller,
  Get,
  Headers,
  HttpCode,
  Post,
  UseGuards,
} from '@nestjs/common';
import { Throttle, ThrottlerGuard } from '@nestjs/throttler';
import { IsNotEmpty, IsString, MaxLength } from 'class-validator';

import { TeamSignInService } from './teamSignIn.service';

class TeamCallback {
  @IsString()
  @IsNotEmpty()
  @MaxLength(4096)
  code: string;

  @IsString()
  @IsNotEmpty()
  @MaxLength(128)
  state: string;

  @IsString()
  @IsNotEmpty()
  @MaxLength(128)
  proof: string;
}

@Controller('auth/team')
export class TeamSignInController {
  constructor(private readonly team: TeamSignInService) {}

  @Get()
  configuration() {
    return { enabled: this.team.enabled() };
  }

  @UseGuards(ThrottlerGuard)
  @Throttle({ default: { ttl: 60000, limit: 20 } })
  @Post('start')
  @HttpCode(200)
  start(@Headers('origin') origin: string) {
    return this.team.start(origin);
  }

  @UseGuards(ThrottlerGuard)
  @Throttle({ default: { ttl: 60000, limit: 20 } })
  @Post('login')
  @HttpCode(200)
  finish(@Headers('origin') origin: string, @Body() data: TeamCallback) {
    return this.team.finish(origin, data.state, data.proof, data.code);
  }
}
