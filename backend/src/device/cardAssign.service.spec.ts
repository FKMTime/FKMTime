import { HttpException, Logger } from '@nestjs/common';

import { CardAssignSocketListener } from '../app.gateway';
import { DeviceType } from '../generated/prisma/client';
import {
  CARD_ASSIGN_DISCONNECT_GRACE_MS,
  CARD_ASSIGN_REFRESH_MS,
  CARD_ASSIGN_REPEAT_WINDOW_MS,
  STATION_OFFLINE_AFTER_MS,
} from './cardAssign';
import { CardAssignService } from './cardAssign.service';

describe('CardAssignService', () => {
  const station = {
    id: 'device-1',
    name: 'Station 1',
    espId: 1,
    type: DeviceType.STATION,
    firmwareVersion: '3.5.8',
    retiredAt: null,
  };
  const tobin = { id: 'person-1', name: 'Tobin Ashgrove' };
  const mira = { id: 'person-2', name: 'Mira Calloway' };

  let prisma: {
    device: { findUnique: jest.Mock; findMany: jest.Mock };
    person: { findUnique: jest.Mock };
    user: { findUnique: jest.Mock };
    competition: { findFirst: jest.Mock };
  };
  let appGateway: {
    onCardAssignSocket: jest.Mock;
    handleCardAssignEvent: jest.Mock;
  };
  let socketController: { sendResponseToAllSockets: jest.Mock };
  let personService: { updatePerson: jest.Mock; getPersonByCardId: jest.Mock };
  let service: CardAssignService;
  let sockets: CardAssignSocketListener;

  /** The CardAssignMode packets sent to the connector so far */
  const modes = () =>
    socketController.sendResponseToAllSockets.mock.calls
      .map(([packet]) => packet)
      .filter((packet) => packet.type === 'CardAssignMode')
      .map((packet) => packet.data);
  const lastMode = () => modes()[modes().length - 1];

  beforeEach(() => {
    jest.useFakeTimers();
    jest.spyOn(Logger.prototype, 'log').mockImplementation();
    prisma = {
      device: {
        findUnique: jest.fn().mockResolvedValue(station),
        findMany: jest.fn().mockResolvedValue([]),
      },
      person: {
        findUnique: jest.fn(({ where }) =>
          Promise.resolve([tobin, mira].find((p) => p.id === where.id) ?? null),
        ),
      },
      user: {
        findUnique: jest.fn(({ where }) =>
          Promise.resolve({ fullName: `User ${where.id}`, username: null }),
        ),
      },
      competition: {
        findFirst: jest.fn().mockResolvedValue({ defaultLocale: 'en' }),
      },
    };
    appGateway = {
      onCardAssignSocket: jest.fn(),
      handleCardAssignEvent: jest.fn(),
    };
    socketController = { sendResponseToAllSockets: jest.fn() };
    personService = {
      updatePerson: jest.fn().mockResolvedValue({ message: 'Person updated' }),
      getPersonByCardId: jest.fn().mockResolvedValue(null),
    };
    service = new CardAssignService(
      prisma as never,
      appGateway as never,
      socketController as never,
      personService as never,
    );
    service.onModuleInit();
    sockets = appGateway.onCardAssignSocket.mock.calls[0][0];
    // Heard from just now, waiting for a competitor
    service.recordStationPacket(1, false);
  });

  afterEach(() => {
    service.onModuleDestroy();
    jest.useRealTimers();
    jest.restoreAllMocks();
  });

  const startFor = async (personId: string | null, userId = 'user-1') => {
    sockets.joined('socket-1', userId, station.id);
    return service.start(station.id, personId, userId);
  };

  const conflict = async (promise: Promise<unknown>) => {
    const error = await promise.catch((e) => e);
    expect(error).toBeInstanceOf(HttpException);
    expect((error as HttpException).getStatus()).toBe(409);
    return (error as HttpException).getResponse() as { message: string };
  };

  describe('sessions', () => {
    it('starts card mode waiting for a person', async () => {
      await startFor(null);

      expect(lastMode()).toEqual({
        espId: 1,
        enabled: true,
        line1: 'Card mode',
        line2: 'Pick in panel',
        leaseSeconds: 90,
      });
      expect(service.getSession(1)).toMatchObject({
        deviceId: 'device-1',
        userId: 'user-1',
        socketId: 'socket-1',
        personId: null,
      });
    });

    it('asks for the person picked in the panel, then another one', async () => {
      await startFor(tobin.id);
      expect(lastMode()).toMatchObject({
        line1: 'Assign card to',
        line2: 'Tobin Ashgrove',
      });

      await service.start(station.id, mira.id, 'user-1');

      expect(lastMode()).toMatchObject({ line2: 'Mira Calloway' });
      expect(service.getSession(1)?.personId).toBe(mira.id);
    });

    it('writes the lines in the competition language', async () => {
      prisma.competition.findFirst.mockResolvedValue({ defaultLocale: 'pl' });

      await startFor(null);

      expect(lastMode()).toMatchObject({
        line1: 'Tryb kart',
        line2: 'Wybierz w panelu',
      });
    });

    it('refuses a station another user has, saying who', async () => {
      await startFor(tobin.id, 'user-1');

      const { message } = await conflict(
        service.start(station.id, mira.id, 'user-2'),
      );

      expect(message).toBe('User user-1 is using Station 1 for cards');
      expect(service.getSession(1)?.personId).toBe(tobin.id);
    });

    it('refuses an offline station', async () => {
      jest.advanceTimersByTime(STATION_OFFLINE_AFTER_MS);

      const { message } = await conflict(startFor(null));

      expect(message).toBe('Station 1 is offline');
      expect(modes()).toEqual([]);
    });

    it('refuses firmware without card mode', async () => {
      prisma.device.findUnique.mockResolvedValue({
        ...station,
        firmwareVersion: 'v3.5.7',
      });

      const { message } = await conflict(startFor(null));

      expect(message).toBe('Station 1 needs a firmware update to assign cards');
    });

    it('refuses a station with a solve in progress', async () => {
      service.recordStationPacket(1, true);

      const { message } = await conflict(startFor(null));

      expect(message).toBe('Station 1 has a solve in progress');
    });

    it('refuses a device that is not a station', async () => {
      prisma.device.findUnique.mockResolvedValue({
        ...station,
        type: DeviceType.ATTENDANCE_RUNNER,
      });

      await conflict(startFor(null));
    });

    it('ends card mode from the panel', async () => {
      await startFor(tobin.id);

      await service.end(station.id, 'user-1');

      expect(lastMode()).toMatchObject({ espId: 1, enabled: false });
      expect(service.getSession(1)).toBeUndefined();
    });

    it("doesn't let another user end it", async () => {
      await startFor(tobin.id, 'user-1');

      await conflict(service.end(station.id, 'user-2'));

      expect(service.getSession(1)).toBeDefined();
    });

    it('ends card mode on a deleted station', async () => {
      await startFor(null);

      service.forgetStation(1);

      expect(lastMode()).toMatchObject({ enabled: false });
      expect(service.getSession(1)).toBeUndefined();
    });
  });

  describe("the panel's connection", () => {
    it('ends card mode 10 s after the panel disconnects', async () => {
      await startFor(tobin.id);

      sockets.disconnected('socket-1');
      jest.advanceTimersByTime(9_999);
      expect(service.getSession(1)).toBeDefined();
      jest.advanceTimersByTime(1);

      expect(service.getSession(1)).toBeUndefined();
      expect(lastMode()).toMatchObject({ enabled: false });
    });

    it('keeps card mode when the same user reconnects in time', async () => {
      await startFor(tobin.id);

      sockets.disconnected('socket-1');
      jest.advanceTimersByTime(CARD_ASSIGN_DISCONNECT_GRACE_MS / 2);
      sockets.joined('socket-2', 'user-1', station.id);
      jest.advanceTimersByTime(CARD_ASSIGN_DISCONNECT_GRACE_MS);

      expect(service.getSession(1)?.socketId).toBe('socket-2');
    });

    it("doesn't hand card mode to another user who joins", async () => {
      await startFor(tobin.id);

      sockets.disconnected('socket-1');
      sockets.joined('socket-2', 'user-2', station.id);
      jest.advanceTimersByTime(CARD_ASSIGN_DISCONNECT_GRACE_MS);

      expect(service.getSession(1)).toBeUndefined();
    });

    it('waits for a join that arrives after the start', async () => {
      await service.start(station.id, null, 'user-1');
      expect(service.getSession(1)?.socketId).toBeNull();

      sockets.joined('socket-1', 'user-1', station.id);
      jest.advanceTimersByTime(CARD_ASSIGN_DISCONNECT_GRACE_MS);

      expect(service.getSession(1)?.socketId).toBe('socket-1');
    });

    it('ends a session whose panel never joins', async () => {
      await service.start(station.id, null, 'user-1');

      jest.advanceTimersByTime(CARD_ASSIGN_DISCONNECT_GRACE_MS);

      expect(service.getSession(1)).toBeUndefined();
    });
  });

  describe('the lease', () => {
    it('repeats CardAssignMode every 30 s while the session lasts', async () => {
      await startFor(tobin.id);
      expect(modes()).toHaveLength(1);

      await jest.advanceTimersByTimeAsync(29_999);
      expect(modes()).toHaveLength(1);
      await jest.advanceTimersByTimeAsync(1);
      expect(modes()).toHaveLength(2);
      expect(lastMode()).toMatchObject({
        enabled: true,
        line2: 'Tobin Ashgrove',
        leaseSeconds: 90,
      });

      await jest.advanceTimersByTimeAsync(30_000);
      expect(modes()).toHaveLength(3);
    });

    it('stops repeating once card mode ends', async () => {
      await startFor(tobin.id);
      await service.end(station.id, 'user-1');
      const sent = modes().length;

      await jest.advanceTimersByTimeAsync(CARD_ASSIGN_REFRESH_MS * 3);

      expect(modes()).toHaveLength(sent);
    });
  });

  describe('a tap on the station', () => {
    const tap = (overrides: object = {}) =>
      service.assignFromStation({
        espId: 1,
        cardId: '3735928559',
        signed: true,
        ...overrides,
      });

    it('assigns the card to the person the station asks for', async () => {
      await startFor(tobin.id);

      const reply = await tap();

      expect(reply).toEqual({
        error: false,
        line1: 'Card assigned',
        line2: 'Tobin Ashgrove',
      });
      // The same code as the panel's Assign button
      expect(personService.updatePerson).toHaveBeenCalledWith(tobin.id, {
        cardId: '3735928559',
      });
      expect(appGateway.handleCardAssignEvent).toHaveBeenCalledWith(
        'device-1',
        'cardAssignedOnDevice',
        { deviceId: 'device-1', personId: tobin.id, personName: tobin.name },
      );
      // Ready for the next person
      expect(lastMode()).toMatchObject({
        enabled: true,
        line1: 'Card mode',
        line2: 'Pick in panel',
      });
      expect(service.getSession(1)?.personId).toBeNull();
    });

    it("refuses a card that is someone else's, naming them", async () => {
      await startFor(tobin.id);
      personService.updatePerson.mockRejectedValue(
        new HttpException(
          { message: 'This card is already assigned to someone else' },
          409,
        ),
      );
      personService.getPersonByCardId.mockResolvedValue(mira);

      const reply = await tap();

      expect(reply).toMatchObject({
        error: true,
        line1: 'Card taken by',
        line2: 'Mira Calloway',
        message: 'Card taken by Mira Calloway',
        shouldResetTime: false,
      });
      expect(appGateway.handleCardAssignEvent).toHaveBeenCalledWith(
        'device-1',
        'cardAssignFailed',
        { deviceId: 'device-1', reason: 'taken', otherPersonName: mira.name },
      );
      // Still asking for the same person
      expect(service.getSession(1)?.personId).toBe(tobin.id);
    });

    it("succeeds for a card that's already this person's", async () => {
      personService.getPersonByCardId.mockResolvedValue(tobin);
      await startFor(tobin.id);

      const reply = await tap();

      expect(reply).toMatchObject({ error: false, line2: 'Tobin Ashgrove' });
    });

    it("refuses a card the station couldn't sign", async () => {
      await startFor(tobin.id);

      const reply = await tap({ signed: false });

      expect(reply).toMatchObject({ error: true, message: 'Card not signed' });
      expect(personService.updatePerson).not.toHaveBeenCalled();
    });

    it('asks to pick a person in the panel first', async () => {
      await startFor(null);

      const reply = await tap();

      expect(reply).toMatchObject({
        error: true,
        line1: 'Card mode',
        line2: 'Pick in panel',
      });
      expect(personService.updatePerson).not.toHaveBeenCalled();
    });

    it('answers a repeated tap the same way, without a second event', async () => {
      await startFor(tobin.id);
      await tap();
      personService.getPersonByCardId.mockResolvedValue(tobin);
      appGateway.handleCardAssignEvent.mockClear();

      // The station lost the answer and sends the tap again after reconnecting
      const reply = await tap();

      expect(reply).toEqual({
        error: false,
        line1: 'Card assigned',
        line2: 'Tobin Ashgrove',
      });
      expect(personService.updatePerson).toHaveBeenCalledTimes(1);
      expect(appGateway.handleCardAssignEvent).not.toHaveBeenCalled();
    });

    it('treats the same card as new once the repeat window has passed', async () => {
      await startFor(tobin.id);
      await tap();
      personService.getPersonByCardId.mockResolvedValue(tobin);

      jest.advanceTimersByTime(CARD_ASSIGN_REPEAT_WINDOW_MS);
      const reply = await tap();

      expect(reply).toMatchObject({ error: true, line2: 'Pick in panel' });
    });

    it('gives a second tap during an assignment nobody to assign to', async () => {
      await startFor(tobin.id);
      let finish: () => void = () => {};
      personService.updatePerson.mockImplementation(
        () =>
          new Promise((resolve) => {
            finish = () => resolve({ message: 'Person updated' });
          }),
      );

      const first = tap();
      await jest.advanceTimersByTimeAsync(0);
      const second = await tap({ cardId: '1234' });
      finish();

      expect(second).toMatchObject({ error: true, line2: 'Pick in panel' });
      expect(await first).toMatchObject({ error: false });
      expect(personService.updatePerson).toHaveBeenCalledTimes(1);
    });

    it('puts a station in card mode the backend forgot back to timing', async () => {
      const reply = await tap({ espId: 42 });

      expect(reply).toMatchObject({ error: true });
      expect(lastMode()).toEqual({
        espId: 42,
        enabled: false,
        line1: '',
        line2: '',
        leaseSeconds: 0,
      });
    });

    it('refuses a station that is not in card mode', async () => {
      const reply = await tap({ espId: 42 });

      expect(reply).toMatchObject({ error: true, message: 'Card mode is off' });
      expect(personService.updatePerson).not.toHaveBeenCalled();
    });
  });

  describe('requests that overlap', () => {
    it('lets only one of two users picking a free station at once have it', async () => {
      sockets.joined('socket-1', 'user-1', station.id);
      sockets.joined('socket-2', 'user-2', station.id);

      const results = await Promise.allSettled([
        service.start(station.id, null, 'user-1'),
        service.start(station.id, null, 'user-2'),
      ]);

      expect(results.map((r) => r.status).sort()).toEqual([
        'fulfilled',
        'rejected',
      ]);
      expect(service.getSession(1)?.userId).toBe('user-1');
    });

    it('asks for the person picked last, whichever lookup ends first', async () => {
      let releaseTobin: () => void = () => {};
      prisma.person.findUnique.mockImplementation(({ where }) =>
        where.id === tobin.id
          ? new Promise((resolve) => {
              releaseTobin = () => resolve(tobin);
            })
          : Promise.resolve(mira),
      );
      sockets.joined('socket-1', 'user-1', station.id);

      const first = service.start(station.id, tobin.id, 'user-1');
      const second = service.start(station.id, mira.id, 'user-1');
      await jest.advanceTimersByTimeAsync(0);
      releaseTobin();
      await Promise.all([first, second]);

      expect(service.getSession(1)?.personId).toBe(mira.id);
      expect(lastMode()).toMatchObject({ line2: 'Mira Calloway' });
    });

    it("doesn't switch card mode back on when it ended while sending", async () => {
      await startFor(tobin.id);
      let releaseLocale: () => void = () => {};
      prisma.competition.findFirst.mockImplementation(
        () =>
          new Promise((resolve) => {
            releaseLocale = () => resolve({ defaultLocale: 'en' });
          }),
      );

      jest.advanceTimersByTime(CARD_ASSIGN_REFRESH_MS);
      await service.end(station.id, 'user-1');
      releaseLocale();
      await jest.advanceTimersByTimeAsync(0);

      expect(lastMode()).toMatchObject({ enabled: false });
    });

    it('keeps the backend up when the refresh cannot read the language', async () => {
      await startFor(tobin.id);
      prisma.competition.findFirst.mockRejectedValue(
        new Error("Can't reach database server"),
      );
      jest.spyOn(Logger.prototype, 'warn').mockImplementation();

      await jest.advanceTimersByTimeAsync(CARD_ASSIGN_REFRESH_MS);

      expect(lastMode()).toMatchObject({
        enabled: true,
        line1: 'Assign card to',
      });
    });
  });

  describe('more than one room or tab', () => {
    it("keeps a station when the panel leaves another station's room", async () => {
      await startFor(tobin.id);

      sockets.left('socket-1', 'device-other');
      jest.advanceTimersByTime(CARD_ASSIGN_DISCONNECT_GRACE_MS);

      expect(service.getSession(1)?.socketId).toBe('socket-1');
    });

    it('keeps card mode while another tab of the same user is open', async () => {
      await startFor(tobin.id);
      sockets.joined('socket-2', 'user-1', station.id);

      sockets.disconnected('socket-2');
      jest.advanceTimersByTime(CARD_ASSIGN_DISCONNECT_GRACE_MS);

      expect(service.getSession(1)?.socketId).toBe('socket-1');
    });

    it('tells the panel when card mode ends without it asking', async () => {
      await startFor(tobin.id);

      sockets.disconnected('socket-1');
      jest.advanceTimersByTime(CARD_ASSIGN_DISCONNECT_GRACE_MS);

      expect(appGateway.handleCardAssignEvent).toHaveBeenCalledWith(
        'device-1',
        'cardAssignEnded',
        { deviceId: 'device-1' },
      );
    });

    it('gives a reconnected station card mode back straight away', async () => {
      await startFor(tobin.id);
      const sent = modes().length;

      service.stationConnected(1);
      await jest.advanceTimersByTimeAsync(0);

      expect(modes()).toHaveLength(sent + 1);
      expect(lastMode()).toMatchObject({ enabled: true, line2: tobin.name });
    });
  });

  describe('the picker', () => {
    it('says why a station cannot be picked', async () => {
      service.recordStationPacket(2, true);
      prisma.device.findMany.mockResolvedValue([
        { ...station, room: { id: 'room-1', name: 'Main hall' } },
        { ...station, id: 'device-2', espId: 2, name: 'Station 2' },
        { ...station, id: 'device-3', espId: 3, name: 'Station 3' },
        {
          ...station,
          id: 'device-4',
          espId: 4,
          name: 'Station 4',
          firmwareVersion: '3.5.7',
        },
      ]);
      service.recordStationPacket(4, false);
      await startFor(null, 'user-2');

      const stations = await service.getStations('user-1');

      expect(stations.map((s) => s.cardAssign)).toEqual([
        { available: false, reason: 'inUse', usedBy: 'User user-2' },
        { available: false, reason: 'solving' },
        { available: false, reason: 'offline' },
        { available: false, reason: 'firmware' },
      ]);
      expect(stations[0]).not.toHaveProperty('firmwareVersion');
    });

    it('lets the user who has it keep it', async () => {
      await startFor(null, 'user-1');

      expect(service.availability(station, 'user-1')).toEqual({
        available: true,
      });
    });
  });
});
