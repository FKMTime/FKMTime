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
  CreateSceneDto,
  SaveCurrentSceneDto,
  UpdateSceneDto,
} from './dto/scene.dto';
import { SceneService } from './scene.service';
import { ScreenGateway } from './screen.gateway';

@UseGuards(OrganizerGuard)
@Controller('scenes')
export class SceneController {
  constructor(
    private readonly sceneService: SceneService,
    private readonly screenGateway: ScreenGateway,
  ) {}

  @Get()
  async list() {
    return this.sceneService.list();
  }

  @Post()
  async create(@Body() dto: CreateSceneDto) {
    const scene = await this.sceneService.create(dto);
    this.screenGateway.scenesUpdated();
    return scene;
  }

  /** Save as scene: what every screen shows now */
  @Post('from-current')
  async saveCurrent(@Body() dto: SaveCurrentSceneDto) {
    const scene = await this.sceneService.saveCurrent(dto.name);
    this.screenGateway.scenesUpdated();
    return scene;
  }

  @Patch(':id')
  async update(@Param('id') id: string, @Body() dto: UpdateSceneDto) {
    const scene = await this.sceneService.update(id, dto);
    this.screenGateway.scenesUpdated();
    return scene;
  }

  @Delete(':id')
  @HttpCode(HttpStatus.NO_CONTENT)
  async remove(@Param('id') id: string) {
    await this.sceneService.remove(id);
    this.screenGateway.scenesUpdated();
  }

  /** One screenProgram per screen whose program changed */
  @Post(':id/apply')
  @HttpCode(HttpStatus.NO_CONTENT)
  async apply(@Param('id') id: string) {
    const changed = await this.sceneService.apply(id);
    changed.forEach((settings) => this.screenGateway.program(settings));
    this.screenGateway.scenesUpdated();
    this.screenGateway.broadcast();
  }

  /** "Not now" to "Lunch starts: apply Lunch break?" */
  @Post(':id/not-now')
  @HttpCode(HttpStatus.NO_CONTENT)
  async notNow(@Param('id') id: string) {
    await this.sceneService.answerPrompt(id);
    this.screenGateway.scenesUpdated();
  }
}
