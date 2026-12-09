import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Put,
  Query,
  UseGuards,
} from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';
import { GetUser } from 'src/auth/decorator/getUser.decorator';
import { JwtAuthDto } from 'src/auth/dto/jwt-auth.dto';
import { DelegateGuard } from 'src/auth/guards/delegate.guard';
import { OrganizerGuard } from 'src/auth/guards/organizer.guard';

import { AdminGuard } from '../auth/guards/admin.guard';
import { DeviceType } from '../generated/prisma/client';
import { CardAssignService } from './cardAssign.service';
import { DeviceService } from './device.service';
import { DeviceLogService } from './deviceLog.service';
import { DeviceDto } from './dto/device.dto';
import { SetCardAssignDto } from './dto/setCardAssign.dto';
import { SetCustomGroupDto } from './dto/setCustomGroup.dto';
import { SetTutorialDto } from './dto/setTutorial.dto';
import { UploadFirmwareDto } from './dto/uploadFirmware.dto';

@Controller('device')
export class DeviceController {
  constructor(
    private readonly deviceService: DeviceService,
    private readonly deviceLogService: DeviceLogService,
    private readonly cardAssignService: CardAssignService,
  ) {}

  @UseGuards(OrganizerGuard)
  @Get()
  async getAllDevices(
    @Query('type') type: DeviceType,
    @Query('roomId') roomId: string,
  ) {
    return this.deviceService.getAllDevices(type, roomId);
  }

  @UseGuards(OrganizerGuard)
  @Get('retired')
  async getRetiredDevices() {
    return this.deviceService.getRetiredDevices();
  }

  /**
   * Stations the user can pick as the card scanner on Assign cards.
   * Open to whoever can assign a card, like PUT /person/:id
   */
  @UseGuards(AuthGuard('jwt'))
  @Get('card-assign')
  async getCardAssignStations(@GetUser() user: JwtAuthDto) {
    return this.cardAssignService.getStations(user.userId);
  }

  @UseGuards(OrganizerGuard)
  @Post()
  async createDevice(@Body() data: DeviceDto) {
    return this.deviceService.createDevice(data);
  }

  // Before ':id', which would otherwise take "custom-group" as an id
  @UseGuards(AuthGuard('jwt'), DelegateGuard)
  @Put('custom-group')
  async setCustomGroup(
    @Body() data: SetCustomGroupDto,
    @GetUser() user: JwtAuthDto,
  ) {
    return this.deviceService.setCustomGroup(data, user.userId);
  }

  /** Starts or ends tutorial mode on a station (SPEC-012) */
  @UseGuards(AuthGuard('jwt'), DelegateGuard)
  @Put(':id/tutorial')
  async setTutorial(
    @Param('id') id: string,
    @Body() data: SetTutorialDto,
    @GetUser() user: JwtAuthDto,
  ) {
    return this.deviceService.setTutorial(id, data.enabled, user.userId);
  }

  /** Starts card mode on a station, or changes its person */
  @UseGuards(AuthGuard('jwt'))
  @Put(':id/card-assign')
  async startCardAssign(
    @Param('id') id: string,
    @Body() data: SetCardAssignDto,
    @GetUser() user: JwtAuthDto,
  ) {
    return this.cardAssignService.start(id, data.personId ?? null, user.userId);
  }

  /** Puts a station in card mode back to timing solves */
  @UseGuards(AuthGuard('jwt'))
  @Delete(':id/card-assign')
  async endCardAssign(@Param('id') id: string, @GetUser() user: JwtAuthDto) {
    return this.cardAssignService.end(id, user.userId);
  }

  @UseGuards(OrganizerGuard)
  @Put(':id')
  async updateDevice(@Param('id') id: string, @Body() data: DeviceDto) {
    return this.deviceService.updateDevice(id, data);
  }

  /** The device's whole log file, as the connector wrote it (SPEC-009) */
  @UseGuards(OrganizerGuard)
  @Get(':id/attempts')
  async getDeviceAttempts(@Param('id') id: string) {
    return this.deviceService.getDeviceAttempts(id);
  }

  @UseGuards(AdminGuard)
  @Get(':id/logs')
  async downloadDeviceLogs(@Param('id') id: string) {
    return this.deviceLogService.download(id);
  }

  @UseGuards(OrganizerGuard)
  @HttpCode(HttpStatus.OK)
  @Post(':id/reconnect')
  async reconnectDevice(@Param('id') id: string) {
    return this.deviceService.reconnectDevice(id);
  }

  @UseGuards(OrganizerGuard)
  @HttpCode(HttpStatus.OK)
  @Post(':id/restore')
  async restoreDevice(@Param('id') id: string) {
    return this.deviceService.restoreDevice(id);
  }

  @UseGuards(OrganizerGuard)
  @HttpCode(HttpStatus.NO_CONTENT)
  @Delete(':id')
  async deleteDevice(@Param('id') id: string) {
    return this.deviceService.deleteDevice(id);
  }

  @UseGuards(AdminGuard)
  @HttpCode(HttpStatus.OK)
  @Post('upload-firmware')
  async uploadFirmware(@Body() data: UploadFirmwareDto) {
    return this.deviceService.uploadFirmware(data);
  }
}
