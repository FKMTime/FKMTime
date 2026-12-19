import {
  forwardRef,
  HttpException,
  Inject,
  Injectable,
  Logger,
  OnModuleInit,
} from '@nestjs/common';
import { AppGateway } from 'src/app.gateway';
import { isH2hRound } from 'src/h2h/h2hRound';
import { Competition as WCIF, getActivityInfoFromSchedule } from 'wcif-helpers';

import { logChanges } from '../change-log/changeLog';
import { DbService, runInTransaction, Tx } from '../db/db.service';
import { DeviceType, Prisma } from '../generated/prisma/client';
import { SocketController } from '../socket/socket.controller';
import { LIVE_LOOKUP_TTL_MS, TtlCache } from '../ttl-cache';
import { CardAssignService } from './cardAssign.service';
import { DeviceDto } from './dto/device.dto';
import { DeviceConnectedDto } from './dto/deviceConnected.dto';
import {
  DeviceRequest,
  isWellFormedConnectRequest,
  RequestToConnectDto,
} from './dto/requestToConnect.dto';
import { SetCustomGroupDto } from './dto/setCustomGroup.dto';
import { UpdateBatteryPercentageDto } from './dto/updateBatteryPercentage.dto';
import { UploadFirmwareDto } from './dto/uploadFirmware.dto';
import { StationErrorService } from './stationError.service';
import { getLastGroupOfRound, groupIdToRoundId } from './stationRounds';
import { StationSignalService } from './stationSignal.service';
import { tutorialEndsAtFrom, TutorialNotice } from './tutorial';
import { TutorialIncidentService } from './tutorialIncident.service';

@Injectable()
export class DeviceService implements OnModuleInit {
  private readonly logger = new Logger(DeviceService.name);

  constructor(
    private readonly prisma: DbService,
    private readonly appGateway: AppGateway,
    @Inject(forwardRef(() => SocketController))
    private readonly socketController: SocketController,
    private readonly stationSignal: StationSignalService,
    private readonly stationErrors: StationErrorService,
    private readonly tutorialIncidents: TutorialIncidentService,
    private readonly cardAssign: CardAssignService,
  ) {}

  /**
   * Stations pointed at a round before pointing moved to groups (SPEC-007)
   * keep taking that round: they move to its last group, as the redo they
   * were pointed for usually belongs to the round's end
   */
  async onModuleInit() {
    const pointedAtRound = await this.prisma.device.findMany({
      where: { customRoundId: { not: null } },
      select: { id: true, customRoundId: true, customGroupId: true },
    });
    if (pointedAtRound.length === 0) return;
    const competition = await this.prisma.competition.findFirst();
    const wcif = competition?.wcif as unknown as WCIF | undefined;
    await runInTransaction(this.prisma, async ({ db }) => {
      const moved: string[] = [];
      for (const device of pointedAtRound) {
        const roundId = device.customRoundId;
        if (roundId === null) continue;
        await db.device.update({
          where: { id: device.id },
          data: {
            customRoundId: null,
            customGroupId:
              device.customGroupId ??
              (wcif ? getLastGroupOfRound(roundId, wcif) : null),
          },
        });
        moved.push(device.id);
      }
      await logChanges(db, { device: moved });
    });
    this.logger.log(
      `Moved ${pointedAtRound.length} station(s) pointed at a round to a group`,
    );
  }

  private readonly stationsByEspId = new TtlCache<
    number,
    Awaited<ReturnType<DeviceService['getDeviceByEspId']>>
  >(LIVE_LOOKUP_TTL_MS);

  /**
   * Firmware versions of devices that connected before they were added.
   * A device reports its version only when it connects, so without this a
   * station added afterwards has none until it reconnects, and can't be the
   * card scanner
   */
  private readonly unaddedFirmwareVersions = new Map<number, string>();

  async getAllDevices(type?: DeviceType, roomId?: string) {
    if (type && !Object.values(DeviceType).includes(type)) {
      throw new HttpException('Invalid device type', 400);
    }
    const whereParams: Prisma.DeviceWhereInput = { retiredAt: null };
    if (type) {
      whereParams['type'] = type;
    }
    if (roomId && roomId !== 'ALL') {
      whereParams['roomId'] = roomId;
    }
    const devices = await this.prisma.device.findMany({
      include: {
        room: true,
        tutorialStartedBy: { select: { fullName: true } },
      },
      where: whereParams,
      orderBy: {
        name: 'asc',
      },
    });
    const withCounts = await this.withAttemptCounts(devices);
    // From memory, never stored: the signal changes every few seconds
    // (SPEC-008), the last error matters only for a while (SPEC-010), and
    // card mode lasts as long as a panel uses it
    return withCounts.map((device) =>
      device.type === DeviceType.STATION && device.espId !== null
        ? {
            ...device,
            signal: this.stationSignal.getSignal(device.espId),
            lastError: this.stationErrors.getLastError(device.espId),
            cardAssign: this.cardAssign.availability(device),
          }
        : device,
    );
  }

  async getRetiredDevices() {
    const devices = await this.prisma.device.findMany({
      include: {
        room: true,
      },
      where: { retiredAt: { not: null } },
      orderBy: {
        name: 'asc',
      },
    });
    return this.withAttemptCounts(devices);
  }

  private async withAttemptCounts<T extends { id: string }>(devices: T[]) {
    const attemptsByDevice = await this.prisma.attempt.groupBy({
      by: ['deviceId'],
      _count: {
        _all: true,
      },
    });

    return devices.map((device) => ({
      ...device,
      count:
        attemptsByDevice.find((a) => a.deviceId === device.id)?._count?._all ||
        0,
    }));
  }

  /** A device and every attempt it recorded, newest first */
  async getDeviceAttempts(id: string) {
    const device = await this.prisma.device.findUnique({
      where: { id },
      select: {
        id: true,
        name: true,
        type: true,
        retiredAt: true,
        room: { select: { id: true, name: true } },
      },
    });
    if (!device) {
      throw new HttpException('Device not found', 404);
    }
    const attempts = await this.prisma.attempt.findMany({
      where: { deviceId: id },
      // Attempts entered without a solve time sort by when they were saved
      orderBy: [
        { solvedAt: { sort: 'desc', nulls: 'last' } },
        { createdAt: 'desc' },
      ],
      include: {
        judge: { select: { id: true, name: true } },
        result: {
          select: {
            id: true,
            roundId: true,
            person: { select: { id: true, name: true, registrantId: true } },
          },
        },
      },
    });
    return { device, attempts };
  }

  async createDevice(data: DeviceDto) {
    let device;
    try {
      device = await runInTransaction(this.prisma, async ({ db }) => {
        const created = await db.device.create({
          data: {
            name: data.name,
            espId: data.espId,
            signKey: data.signKey,
            type: data.type,
            hwVersion: data.hwVersion,
            firmwareVersion: this.unaddedFirmwareVersions.get(data.espId),
            room: {
              connect: {
                id: data.roomId,
              },
            },
          },
          include: { room: true },
        });
        await logChanges(db, { device: [created.id] });
        return created;
      });
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError) {
        if (e.code === 'P2002') {
          throw new HttpException(
            {
              message: 'Device with this name or ESP ID already exists',
            },
            409,
          );
        }
      }
      throw e;
    }
    this.unaddedFirmwareVersions.delete(data.espId);
    this.stationsByEspId.clear();
    this.appGateway.handleAddDeviceToDb(data.espId);
    await this.socketController.sendServerStatus();
    return { ...device, count: 0 };
  }

  async getDeviceByEspId(espId: number, type: DeviceType, tx?: Tx) {
    return (tx?.db ?? this.prisma).device.findFirst({
      where: {
        espId: espId,
        type: type,
        retiredAt: null,
      },
      include: {
        room: true,
      },
    });
  }

  /**
   * A station by its ESP id, cached for live solving updates. Unlike
   * getDeviceByEspId it finds a retired station too, so live solving can tell
   * it from one never registered.
   */
  async getStationByEspIdCached(espId: number) {
    return this.stationsByEspId.getOrLoad(espId, () =>
      this.prisma.device.findFirst({
        where: { espId, type: DeviceType.STATION },
        // An active row wins over a retired one with the same ESP id
        orderBy: { retiredAt: { sort: 'asc', nulls: 'first' } },
        include: { room: true },
      }),
    );
  }

  async requestToConnect(data: RequestToConnectDto) {
    if (!isWellFormedConnectRequest(data)) {
      return {
        message: 'Invalid connect request',
        status: 400,
        error: true,
      };
    }
    const existing = await this.prisma.device.findFirst({
      where: {
        espId: data.espId,
      },
      omit: { signKey: false },
    });
    const isPaired =
      existing &&
      !existing.retiredAt &&
      (existing.signKey === null || existing.signKey === data.signKey);
    if (isPaired) {
      return {
        message: 'Device already exists in database',
        status: 409,
        error: true,
      };
    }
    // Pass on only the fields a device sends: existingDevice is set below from
    // the database, never by the device. hw goes on as text, which is how the
    // panel reads it
    const request: DeviceRequest = {
      espId: data.espId,
      signKey: data.signKey,
      type: data.type,
      hw: typeof data.hw === 'string' ? data.hw : '',
    };
    // A reset device comes back with a new sign key, and a retired one asks again
    // when it is turned on. Both are reconnected to their existing row, so the
    // attempts they recorded keep their station
    this.appGateway.handleDeviceRequest(
      existing
        ? {
            ...request,
            existingDevice: { id: existing.id, name: existing.name },
          }
        : request,
    );
    return {
      message: 'Request sent',
      status: 200,
      error: false,
    };
  }

  async updateDevice(id: string, data: DeviceDto) {
    try {
      await runInTransaction(this.prisma, async ({ db }) => {
        await db.device.update({
          where: { id },
          data: {
            name: data.name,
            espId: data.espId,
            type: data.type,
            hwVersion: data.hwVersion,
            room: {
              connect: {
                id: data.roomId,
              },
            },
          },
        });
        await logChanges(db, { device: [id] });
      });
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError) {
        if (e.code === 'P2002') {
          throw new HttpException(
            {
              message: 'Device with this name or ESP ID already exists',
            },
            409,
          );
        }
      }
      throw e;
    }
    this.stationsByEspId.clear();
    await this.socketController.sendServerStatus();
    this.appGateway.handleDeviceUpdated();
    return {
      message: 'Device updated',
    };
  }

  /**
   * Points stations at a group, or sends them back to their room's groups
   * with a null group (SPEC-007)
   */
  async setCustomGroup(data: SetCustomGroupDto, userId: string) {
    const deviceIds = [...new Set(data.deviceIds)];
    if (data.groupId !== null) {
      const competition = await this.prisma.competition.findFirst();
      const wcif = competition?.wcif as unknown as WCIF | undefined;
      if (!wcif || !getActivityInfoFromSchedule(data.groupId, wcif)) {
        throw new HttpException({ message: 'Group not found' }, 400);
      }
      // Head-to-head stations pair competitors by stage (SPEC-001)
      if (isH2hRound(groupIdToRoundId(data.groupId), wcif)) {
        throw new HttpException(
          { message: "Head-to-head rounds can't run on a single station" },
          400,
        );
      }
    }
    const stations = await this.prisma.device.findMany({
      where: {
        id: { in: deviceIds },
        type: DeviceType.STATION,
        retiredAt: null,
      },
      select: { id: true },
    });
    if (stations.length !== deviceIds.length) {
      throw new HttpException(
        { message: 'Only stations in use can run a different group' },
        400,
      );
    }
    const { count } = await runInTransaction(this.prisma, async ({ db }) => {
      const updated = await db.device.updateMany({
        where: { id: { in: deviceIds } },
        data:
          data.groupId === null
            ? {
                customGroupId: null,
                customRoundSetAt: null,
                customRoundSetById: null,
              }
            : {
                customGroupId: data.groupId,
                customRoundSetAt: new Date(),
                customRoundSetById: userId,
              },
      });
      await logChanges(db, { device: deviceIds });
      return updated;
    });
    this.stationsByEspId.clear();
    this.appGateway.handleDeviceUpdated();
    // A blindfolded round mutes the station (its sound setting is in the status)
    await this.socketController.sendServerStatus();
    return { updated: count };
  }

  /** Starts or ends tutorial mode on a station (SPEC-012) */
  async setTutorial(id: string, enabled: boolean, userId: string) {
    const device = await this.prisma.device.findUnique({ where: { id } });
    if (!device) {
      throw new HttpException({ message: 'Device not found' }, 404);
    }
    if (device.type !== DeviceType.STATION || device.retiredAt) {
      throw new HttpException(
        { message: 'Only stations in use can run a tutorial' },
        400,
      );
    }
    await runInTransaction(this.prisma, async ({ db }) => {
      await db.device.update({
        where: { id },
        data: enabled
          ? {
              tutorialEndsAt: tutorialEndsAtFrom(Date.now()),
              tutorialStartedById: userId,
            }
          : { tutorialEndsAt: null, tutorialStartedById: null },
      });
      await logChanges(db, { device: [id] });
    });
    this.notifyTutorialChanged();
    return {
      message: enabled ? 'Tutorial started' : 'Tutorial ended',
    };
  }

  /**
   * A tutorial card scan or solve: the mode lasts another quiet spell, but
   * only while it is still on, so a solve finished after it ended doesn't
   * switch it back on
   */
  async extendTutorial(deviceId: string) {
    const now = Date.now();
    const extended = await runInTransaction(this.prisma, async ({ db }) => {
      const rows = await db.device.updateManyAndReturn({
        where: { id: deviceId, tutorialEndsAt: { gt: new Date(now) } },
        data: { tutorialEndsAt: tutorialEndsAtFrom(now) },
        select: { id: true },
      });
      await logChanges(db, { device: rows.map((row) => row.id) });
      return rows.length;
    });
    if (extended > 0) this.notifyTutorialChanged();
  }

  /**
   * A group started in the room: the room's first group of the day ends
   * tutorial mode on its stations, a later one only reminds delegates that
   * it is still on
   */
  async handleRoomGroupsStarted(roomId: string, isFirstOfDay: boolean) {
    const inTutorial = await this.prisma.device.findMany({
      where: {
        roomId,
        type: DeviceType.STATION,
        retiredAt: null,
        tutorialEndsAt: { gt: new Date() },
      },
      select: { id: true, espId: true, name: true },
    });
    if (inTutorial.length === 0) return;
    if (isFirstOfDay) {
      const ids = inTutorial.map((s) => s.id);
      await runInTransaction(this.prisma, async ({ db }) => {
        await db.device.updateMany({
          where: { id: { in: ids } },
          data: { tutorialEndsAt: null, tutorialStartedById: null },
        });
        await logChanges(db, { device: ids });
      });
      this.notifyTutorialChanged();
    }
    for (const station of inTutorial) {
      const notice: TutorialNotice = {
        kind: isFirstOfDay ? 'endedByGroupStart' : 'stillOn',
        espId: station.espId,
        deviceName: station.name,
      };
      this.appGateway.handleTutorialNotice(notice);
    }
  }

  private notifyTutorialChanged() {
    this.stationsByEspId.clear();
    this.appGateway.handleDeviceUpdated();
  }

  async updateBatteryPercentage(data: UpdateBatteryPercentageDto) {
    const device = await this.prisma.device.findFirst({
      where: {
        espId: data.espId,
      },
    });
    if (!device) {
      return {
        message: 'Device not found',
        status: 404,
        error: true,
      };
    }
    try {
      await this.prisma.device.update({
        where: { espId: data.espId },
        data: {
          batteryPercentage: data.batteryPercentage,
        },
      });
    } catch {
      return {
        message: 'Error updating battery percentage',
        status: 500,
        error: true,
      };
    }
    this.appGateway.handleDeviceUpdated();
    return {
      message: 'Battery percentage updated',
      status: 200,
      error: false,
    };
  }

  async updateFirmwareVersion(data: DeviceConnectedDto) {
    const device = await this.prisma.device.findFirst({
      where: {
        espId: data.espId,
      },
    });
    if (!device) {
      // Station socket messages arrive unvalidated
      if (
        Number.isInteger(data.espId) &&
        typeof data.firmwareVersion === 'string'
      ) {
        this.unaddedFirmwareVersions.set(data.espId, data.firmwareVersion);
      }
      return {
        message: 'Device not found',
        status: 404,
        error: true,
      };
    }
    if (device.firmwareVersion !== data.firmwareVersion) {
      await runInTransaction(this.prisma, async ({ db }) => {
        const updated = await db.device.update({
          where: { espId: data.espId },
          data: {
            firmwareVersion: data.firmwareVersion,
          },
        });
        await logChanges(db, { device: [updated.id] });
      });
      this.appGateway.handleDeviceUpdated();
    }
    return {
      message: 'Firmware version updated',
      status: 200,
      error: false,
    };
  }

  /** Approves a pending connect request from a device already in the database */
  async reconnectDevice(id: string) {
    const device = await this.prisma.device.findUnique({ where: { id } });
    if (!device) {
      throw new HttpException({ message: 'Device not found' }, 404);
    }
    const request =
      device.espId !== null
        ? this.appGateway.getDeviceRequest(device.espId)
        : undefined;
    if (!request) {
      throw new HttpException(
        { message: 'This device has no pending connect request' },
        404,
      );
    }
    try {
      await runInTransaction(this.prisma, async ({ db }) => {
        await db.device.update({
          where: { id },
          data: { signKey: request.signKey, retiredAt: null },
        });
        await logChanges(db, { device: [id] });
      });
    } catch (e) {
      if (
        e instanceof Prisma.PrismaClientKnownRequestError &&
        e.code === 'P2002'
      ) {
        throw new HttpException(
          { message: 'Another device already uses this sign key' },
          409,
        );
      }
      throw e;
    }
    this.appGateway.handleAddDeviceToDb(request.espId);
    await this.notifyDevicesChanged();
    return { message: 'Device reconnected' };
  }

  async restoreDevice(id: string) {
    await runInTransaction(this.prisma, async ({ db }) => {
      await db.device.update({
        where: { id },
        data: { retiredAt: null },
      });
      await logChanges(db, { device: [id] });
    });
    await this.notifyDevicesChanged();
    return { message: 'Device restored' };
  }

  /** Deletes a device, or retires it when attempts or staff records point to it */
  async deleteDevice(id: string) {
    const [attempts, staffActivities, editLogs] = await Promise.all([
      this.prisma.attempt.count({ where: { deviceId: id } }),
      this.prisma.staffActivity.count({ where: { deviceId: id } }),
      this.prisma.attemptEditLog.count({ where: { deviceId: id } }),
    ]);
    const hasHistory = attempts + staffActivities + editLogs > 0;
    const device = await this.prisma.device.findUnique({
      where: { id },
      select: { espId: true },
    });
    if (device?.espId != null) {
      this.stationErrors.forget(device.espId);
      this.appGateway.forgetStation(device.espId);
      this.tutorialIncidents.forgetStation(device.espId);
      this.cardAssign.forgetStation(device.espId);
    }
    await runInTransaction(this.prisma, async ({ db }) => {
      if (hasHistory) {
        // A retired station leaves tutorial mode (SPEC-012)
        await db.device.update({
          where: { id },
          data: {
            retiredAt: new Date(),
            tutorialEndsAt: null,
            tutorialStartedById: null,
          },
        });
      } else {
        await db.device.delete({
          where: { id },
        });
      }
      await logChanges(db, { device: [id] });
    });
    await this.notifyDevicesChanged();
    return {
      message: hasHistory ? 'Device retired' : 'Device deleted',
    };
  }

  private async notifyDevicesChanged() {
    this.stationsByEspId.clear();
    this.appGateway.handleDeviceUpdated();
    await this.socketController.sendServerStatus();
  }

  async uploadFirmware(data: UploadFirmwareDto) {
    this.socketController.sendFirmware(data.fileName, data.fileData);
  }
}
