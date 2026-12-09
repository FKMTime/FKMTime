import {
  forwardRef,
  HttpException,
  Inject,
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';

import { AppGateway } from '../app.gateway';
import { DbService } from '../db/db.service';
import { DeviceType } from '../generated/prisma/client';
import { PersonService } from '../person/person.service';
import { SocketController } from '../socket/socket.controller';
import { getTranslation } from '../translations/translations';
import {
  AssignCardDto,
  CARD_ASSIGN_DISCONNECT_GRACE_MS,
  CARD_ASSIGN_LEASE_SECONDS,
  CARD_ASSIGN_REFRESH_MS,
  CardAssignAvailability,
  CardAssignModePacket,
  firmwareSupportsCardAssign,
  STATION_OFFLINE_AFTER_MS,
} from './cardAssign';

/** One panel using one station as its card scanner */
export interface CardAssignSession {
  deviceId: string;
  espId: number;
  deviceName: string;
  userId: string;
  /** Who started it, as the picker shows it to other users */
  userName: string;
  /** The panel's socket.io connection; null while it's away */
  socketId: string | null;
  personId: string | null;
  personName: string | null;
  since: number;
}

/** What a station last said about itself, from its live packets */
interface StationPresence {
  lastSeenAt: number;
  solving: boolean;
}

/** The answer to a station's AssignCard request */
export type AssignCardReply =
  | { error: false; line1: string; line2: string }
  | {
      error: true;
      status: number;
      message: string;
      line1: string;
      line2: string;
      shouldResetTime: false;
    };

/** The fields of a station the picker needs */
interface StationForAvailability {
  id: string;
  espId: number | null;
  type: DeviceType;
  firmwareVersion: string | null;
}

/**
 * Card mode on stations: sessions live in memory only. The station
 * leaves card mode by itself when its lease runs out, so a restart that
 * loses them leaves no station stuck.
 */
@Injectable()
export class CardAssignService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(CardAssignService.name);
  /** By the station's ESP id */
  private sessions = new Map<number, CardAssignSession>();
  private refreshTimers = new Map<number, NodeJS.Timeout>();
  private endTimers = new Map<number, NodeJS.Timeout>();
  /** Panels in a card-assign room: socket id → who and which device */
  private watchers = new Map<string, { userId: string; deviceId: string }>();
  private stations = new Map<number, StationPresence>();

  constructor(
    private readonly prisma: DbService,
    private readonly appGateway: AppGateway,
    @Inject(forwardRef(() => SocketController))
    private readonly socketController: SocketController,
    @Inject(forwardRef(() => PersonService))
    private readonly personService: PersonService,
  ) {}

  onModuleInit() {
    this.appGateway.onCardAssignSocket({
      joined: (socketId, userId, deviceId) =>
        this.socketJoined(socketId, userId, deviceId),
      left: (socketId) => this.socketGone(socketId),
      disconnected: (socketId) => this.socketGone(socketId),
    });
  }

  onModuleDestroy() {
    [...this.refreshTimers.values(), ...this.endTimers.values()].forEach(
      clearTimeout,
    );
    this.refreshTimers.clear();
    this.endTimers.clear();
  }

  /* ===== What stations say about themselves ===== */

  /** A live packet from a station; solving is unknown for some packets */
  recordStationPacket(espId: number, solving?: boolean) {
    const previous = this.stations.get(espId);
    this.stations.set(espId, {
      lastSeenAt: Date.now(),
      solving: solving ?? previous?.solving ?? false,
    });
  }

  private isOnline(espId: number) {
    const presence = this.stations.get(espId);
    return (
      !!presence && Date.now() - presence.lastSeenAt < STATION_OFFLINE_AFTER_MS
    );
  }

  private isSolving(espId: number) {
    return this.isOnline(espId) && !!this.stations.get(espId)?.solving;
  }

  /**
   * Whether the user can pick the station as the card scanner. Without a
   * user (the Devices page), any session makes it in use.
   */
  availability(
    device: StationForAvailability,
    userId?: string,
  ): CardAssignAvailability {
    if (device.type !== DeviceType.STATION || device.espId === null) {
      return { available: false, reason: 'offline' };
    }
    const session = this.sessions.get(device.espId);
    if (session && session.userId !== userId) {
      return { available: false, reason: 'inUse', usedBy: session.userName };
    }
    if (!this.isOnline(device.espId)) {
      return { available: false, reason: 'offline' };
    }
    // Already in card mode for this user: only the connection matters
    if (session) return { available: true };
    if (!firmwareSupportsCardAssign(device.firmwareVersion)) {
      return { available: false, reason: 'firmware' };
    }
    if (this.isSolving(device.espId)) {
      return { available: false, reason: 'solving' };
    }
    return { available: true };
  }

  /** Every station in use, for the panel's card scanner picker */
  async getStations(userId: string) {
    const stations = await this.prisma.device.findMany({
      where: { type: DeviceType.STATION, retiredAt: null },
      select: {
        id: true,
        name: true,
        espId: true,
        type: true,
        firmwareVersion: true,
        room: { select: { id: true, name: true } },
      },
      orderBy: { name: 'asc' },
    });
    return stations.map(({ firmwareVersion, type, ...station }) => ({
      ...station,
      cardAssign: this.availability(
        { ...station, type, firmwareVersion },
        userId,
      ),
    }));
  }

  /* ===== Sessions ===== */

  /**
   * Starts card mode on a station, or changes the person it asks for.
   * Checks the station only when starting: a station that drops off mid
   * session picks up where it was once it's back.
   */
  async start(deviceId: string, personId: string | null, userId: string) {
    const device = await this.prisma.device.findUnique({
      where: { id: deviceId },
    });
    if (!device) {
      throw new HttpException({ message: 'Station not found' }, 404);
    }
    if (device.type !== DeviceType.STATION || device.retiredAt) {
      throw new HttpException(
        { message: 'Only stations in use can assign cards' },
        409,
      );
    }
    const existing =
      device.espId === null ? undefined : this.sessions.get(device.espId);
    if (!existing) {
      const availability = this.availability(device, userId);
      if (!availability.available) {
        throw new HttpException(
          { message: this.unavailableMessage(device.name, availability) },
          409,
        );
      }
    } else if (existing.userId !== userId) {
      throw new HttpException(
        {
          message: this.unavailableMessage(device.name, {
            available: false,
            reason: 'inUse',
            usedBy: existing.userName,
          }),
        },
        409,
      );
    }
    // Checked above: a station without an ESP id is offline
    const espId = device.espId as number;

    let personName: string | null = null;
    if (personId !== null) {
      const person = await this.prisma.person.findUnique({
        where: { id: personId },
        select: { name: true },
      });
      if (!person) {
        throw new HttpException({ message: 'Person not found' }, 404);
      }
      personName = person.name;
    }

    const session: CardAssignSession = existing
      ? { ...existing, deviceName: device.name }
      : {
          deviceId: device.id,
          espId,
          deviceName: device.name,
          userId,
          userName: await this.userName(userId),
          socketId: null,
          personId: null,
          personName: null,
          since: Date.now(),
        };
    session.personId = personId;
    session.personName = personName;
    if (session.socketId === null) {
      session.socketId = this.watcherSocket(device.id, userId);
    }
    this.sessions.set(espId, session);
    if (session.socketId === null) this.scheduleEnd(espId);
    else this.cancelEnd(espId);

    await this.sendMode(session);
    if (!this.refreshTimers.has(espId)) {
      const timer = setInterval(() => {
        const current = this.sessions.get(espId);
        if (current) void this.sendMode(current);
      }, CARD_ASSIGN_REFRESH_MS);
      timer.unref?.();
      this.refreshTimers.set(espId, timer);
    }
    if (!existing) {
      this.logger.log(
        `${device.name} is in card mode for user ${userId}${personName ? `, for ${personName}` : ''}`,
      );
    }
    return {
      deviceId: device.id,
      personId,
      personName,
    };
  }

  /** Ends card mode on a station, from the panel */
  async end(deviceId: string, userId: string) {
    const session = [...this.sessions.values()].find(
      (s) => s.deviceId === deviceId,
    );
    if (!session) return { message: 'Card mode already ended' };
    if (session.userId !== userId) {
      throw new HttpException(
        {
          message: `${session.userName} is using ${session.deviceName} for cards`,
        },
        409,
      );
    }
    this.endSession(session.espId, 'ended in the panel');
    return { message: 'Card mode ended' };
  }

  /** A device was deleted or retired: its card mode ends with it */
  forgetStation(espId: number) {
    this.endSession(espId, 'the station was deleted');
    this.stations.delete(espId);
  }

  getSession(espId: number) {
    return this.sessions.get(espId);
  }

  private endSession(espId: number, why: string) {
    const session = this.sessions.get(espId);
    clearInterval(this.refreshTimers.get(espId));
    this.refreshTimers.delete(espId);
    this.cancelEnd(espId);
    if (!session) return;
    this.sessions.delete(espId);
    this.send({
      espId,
      enabled: false,
      line1: '',
      line2: '',
      leaseSeconds: 0,
    });
    this.logger.log(`${session.deviceName} left card mode: ${why}`);
  }

  private scheduleEnd(espId: number) {
    if (this.endTimers.has(espId)) return;
    const timer = setTimeout(() => {
      this.endTimers.delete(espId);
      this.endSession(espId, 'the panel disconnected');
    }, CARD_ASSIGN_DISCONNECT_GRACE_MS);
    timer.unref?.();
    this.endTimers.set(espId, timer);
  }

  private cancelEnd(espId: number) {
    clearTimeout(this.endTimers.get(espId));
    this.endTimers.delete(espId);
  }

  /* ===== The panel's connection is the lease ===== */

  private socketJoined(socketId: string, userId: string, deviceId: string) {
    if (!userId) return;
    this.watchers.set(socketId, { userId, deviceId });
    // The same user back after a reconnect, or a join that came after the PUT
    for (const session of this.sessions.values()) {
      if (session.deviceId === deviceId && session.userId === userId) {
        session.socketId = socketId;
        this.cancelEnd(session.espId);
      }
    }
  }

  private socketGone(socketId: string) {
    this.watchers.delete(socketId);
    for (const session of this.sessions.values()) {
      if (session.socketId === socketId) {
        session.socketId = null;
        this.scheduleEnd(session.espId);
      }
    }
  }

  private watcherSocket(deviceId: string, userId: string) {
    for (const [socketId, watcher] of this.watchers) {
      if (watcher.deviceId === deviceId && watcher.userId === userId) {
        return socketId;
      }
    }
    return null;
  }

  /* ===== The station's tap ===== */

  /**
   * A card tapped on a station in card mode. Assigns it through the same
   * code as the panel's Assign button, so the rules are the same.
   */
  async assignFromStation(data: AssignCardDto): Promise<AssignCardReply> {
    const locale = await this.locale();
    const t = (key: string) => getTranslation(key, locale);
    const espId = data?.espId;
    if (typeof espId === 'number') this.recordStationPacket(espId);
    const session =
      typeof espId === 'number' ? this.sessions.get(espId) : undefined;
    if (!session) {
      return this.error(404, t('cardModeOff'), '');
    }
    if (data.signed === false) {
      this.appGateway.handleCardAssignEvent(
        session.deviceId,
        'cardAssignFailed',
        { deviceId: session.deviceId, reason: 'notSigned' },
      );
      return this.error(400, t('cardNotSigned'), '');
    }
    if (!session.personId || !session.personName) {
      return this.error(409, t('cardModeHeader'), t('cardModePickInPanel'));
    }
    const cardId = data.cardId == null ? '' : String(data.cardId).trim();
    if (!cardId) {
      return this.error(400, t('invalidCard'), '');
    }

    const { personId, personName, deviceId } = session;
    try {
      await this.personService.updatePerson(personId, { cardId });
    } catch (e) {
      if (!(e instanceof HttpException) || e.getStatus() !== 409) throw e;
      const holder = await this.personService.getPersonByCardId(cardId);
      const otherPersonName = holder?.name ?? '';
      this.appGateway.handleCardAssignEvent(deviceId, 'cardAssignFailed', {
        deviceId,
        reason: 'taken',
        ...(holder && { otherPersonName }),
      });
      return this.error(409, t('cardTakenBy'), otherPersonName);
    }

    this.logger.log(
      `Card ${cardId} assigned to ${personName} on ${session.deviceName} by user ${session.userId}`,
    );
    // Back to waiting for the next person, unless the panel left meanwhile
    const current = this.sessions.get(session.espId);
    if (current) {
      current.personId = null;
      current.personName = null;
      await this.sendMode(current);
    }
    this.appGateway.handleCardAssignEvent(deviceId, 'cardAssignedOnDevice', {
      deviceId,
      personId,
      personName,
    });
    return { error: false, line1: t('cardAssigned'), line2: personName };
  }

  /* ===== Helpers ===== */

  private async sendMode(session: CardAssignSession) {
    const t = (key: string, locale: string) => getTranslation(key, locale);
    const locale = await this.locale();
    this.send(
      session.personName
        ? {
            espId: session.espId,
            enabled: true,
            line1: t('cardAssignHeader', locale),
            line2: session.personName,
            leaseSeconds: CARD_ASSIGN_LEASE_SECONDS,
          }
        : {
            espId: session.espId,
            enabled: true,
            line1: t('cardModeHeader', locale),
            line2: t('cardModePickInPanel', locale),
            leaseSeconds: CARD_ASSIGN_LEASE_SECONDS,
          },
    );
  }

  private send(packet: CardAssignModePacket) {
    this.socketController.sendResponseToAllSockets({
      type: 'CardAssignMode',
      data: packet,
    });
  }

  private error(status: number, line1: string, line2: string): AssignCardReply {
    return {
      error: true,
      status,
      message: line2 ? `${line1} ${line2}` : line1,
      line1,
      line2,
      shouldResetTime: false,
    };
  }

  private unavailableMessage(
    deviceName: string,
    availability: CardAssignAvailability,
  ) {
    switch (availability.reason) {
      case 'inUse':
        return `${availability.usedBy} is using ${deviceName} for cards`;
      case 'firmware':
        return `${deviceName} needs a firmware update to assign cards`;
      case 'solving':
        return `${deviceName} has a solve in progress`;
      default:
        return `${deviceName} is offline`;
    }
  }

  private async userName(userId: string) {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { fullName: true, username: true },
    });
    return user?.fullName || user?.username || 'Another user';
  }

  /** Station lines are in the competition's default language */
  private async locale() {
    const competition = await this.prisma.competition.findFirst({
      select: { defaultLocale: true },
    });
    return competition?.defaultLocale ?? 'en';
  }
}
