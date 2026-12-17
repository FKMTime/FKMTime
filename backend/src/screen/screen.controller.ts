import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Patch,
  Post,
  UseGuards,
} from '@nestjs/common';
import { OrganizerGuard } from 'src/auth/guards/organizer.guard';

import {
  AddScreenDto,
  ScreenCommandDto,
  UpdateScreenDto,
} from './dto/screen.dto';
import { SceneService } from './scene.service';
import { ScreenGateway } from './screen.gateway';
import { ScreenService } from './screen.service';

@UseGuards(OrganizerGuard)
@Controller('screens')
export class ScreenController {
  constructor(
    private readonly screenService: ScreenService,
    private readonly screenGateway: ScreenGateway,
    private readonly sceneService: SceneService,
  ) {}

  @Get()
  async list() {
    return this.screenService.list();
  }

  @Post()
  async add(@Body() dto: AddScreenDto) {
    const { socketId, token, settings } = await this.screenService.add(dto);
    await this.screenGateway.paired(socketId, token, settings);
    this.screenGateway.broadcast();
    return settings;
  }

  @Patch(':id')
  async update(@Param('id') id: string, @Body() dto: UpdateScreenDto) {
    const settings = await this.screenService.update(id, dto);
    this.screenGateway.program(settings);
    this.screenGateway.broadcast();
    return settings;
  }

  @Delete(':id')
  @HttpCode(HttpStatus.NO_CONTENT)
  async remove(@Param('id') id: string) {
    await this.screenService.remove(id);
    this.screenGateway.revoked(id);
    this.screenGateway.broadcast();
  }

  @Post(':id/command')
  @HttpCode(HttpStatus.NO_CONTENT)
  async command(@Param('id') id: string, @Body() dto: ScreenCommandDto) {
    await this.screenService.assertExists(id);
    this.screenGateway.command(id, dto.kind);
  }

  /** Back on what the active scene gives it */
  @Post(':id/reset-to-scene')
  async resetToScene(@Param('id') id: string) {
    const settings = await this.sceneService.resetScreen(id);
    this.screenGateway.program(settings);
    this.screenGateway.broadcast();
    return settings;
  }
}
