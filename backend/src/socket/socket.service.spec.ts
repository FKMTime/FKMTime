import { CompetitionService } from '../competition/competition.service';
import { DeviceService } from '../device/device.service';
import { StationErrorService } from '../device/stationError.service';
import { StationSignalService } from '../device/stationSignal.service';
import { DeviceType } from '../generated/prisma/client';
import { PersonService } from '../person/person.service';
import { storedWcifFrom } from '../test-utils/stored-wcif';
import { unusedDependency } from '../test-utils/unused-dependency';
import { LIVE_LOOKUP_TTL_MS } from '../ttl-cache';
import { SocketService } from './socket.service';

jest.mock('../change-log/changeLog', () => ({
  ...jest.requireActual('../change-log/changeLog'),
  logChanges: jest.fn(),
}));

describe('SocketService', () => {
  describe('handleCurrentTimeInfo', () => {
    const now = new Date('2026-03-14T10:00:00Z').getTime();
    const station = {
      id: 'device-1',
      name: 'Station A',
      espId: 7,
      type: DeviceType.STATION,
      roomId: 'room-1',
    };
    const person = {
      id: 'person-1',
      name: 'Alex Example',
      registrantId: 12,
      countryIso2: 'PL',
      avatarUrl: 'https://avatars.example.com/alex-thumb.jpg',
    };
    const wcif = {
      events: [
        {
          id: '333bf',
          rounds: [
            {
              id: '333bf-r1',
              format: '3',
              timeLimit: {
                centiseconds: 60000,
                cumulativeRoundIds: ['333bf-r1'],
              },
            },
          ],
        },
      ],
    };
    const update = {
      espId: 7,
      time: 1234,
      inspection: 5000,
      competitor: 4242,
      groupId: '333bf-r1-g1',
    };

    let prisma: {
      device: Record<string, jest.Mock>;
      attempt: Record<string, jest.Mock>;
      staffActivity: Record<string, jest.Mock>;
      attemptEditLog: Record<string, jest.Mock>;
      person: Record<string, jest.Mock>;
      competition: Record<string, jest.Mock>;
      $transaction: jest.Mock;
    };
    let resultService: {
      getCumulativeSumForMultipleRounds: jest.Mock;
      getLiveRoundAttempts: jest.Mock;
      getLivePersonalBest: jest.Mock;
    };
    let resultFromDeviceService: { enterAttempt: jest.Mock };
    let appGateway: Record<string, jest.Mock>;
    let deviceService: DeviceService;
    let stationSignal: StationSignalService;
    let stationErrors: StationErrorService;
    let personService: PersonService;
    let competitionService: CompetitionService;
    let cardAssign: {
      recordStationPacket: jest.Mock;
      availability: jest.Mock;
      forgetStation: jest.Mock;
    };
    let service: SocketService;

    beforeEach(() => {
      jest.useFakeTimers({ now });
      prisma = {
        device: {
          findFirst: jest.fn().mockResolvedValue(station),
          findUnique: jest.fn().mockResolvedValue(station),
          update: jest.fn().mockResolvedValue({}),
          delete: jest.fn().mockResolvedValue({}),
        },
        attempt: { count: jest.fn().mockResolvedValue(0) },
        staffActivity: { count: jest.fn().mockResolvedValue(0) },
        attemptEditLog: { count: jest.fn().mockResolvedValue(0) },
        person: {
          findFirst: jest.fn().mockResolvedValue(person),
          update: jest.fn().mockResolvedValue({}),
        },
        competition: { findFirst: jest.fn().mockResolvedValue({ wcif }) },
        $transaction: jest.fn((work) => work(prisma)),
      };
      resultService = {
        getCumulativeSumForMultipleRounds: jest.fn().mockResolvedValue(15000),
        getLiveRoundAttempts: jest.fn().mockResolvedValue([9876, -1]),
        getLivePersonalBest: jest
          .fn()
          .mockResolvedValue({ single: 8811, average: null }),
      };
      resultFromDeviceService = {
        enterAttempt: jest.fn().mockResolvedValue({}),
      };
      appGateway = {
        broadcastCurrentTimeInfo: jest.fn(),
        forgetStation: jest.fn(),
        hideStation: jest.fn(),
        handleDeviceUpdated: jest.fn(),
        handleDeviceSignal: jest.fn(),
        handleDeviceError: jest.fn(),
      };
      const socketController = { sendServerStatus: jest.fn() };
      cardAssign = {
        recordStationPacket: jest.fn(),
        availability: jest.fn(),
        forgetStation: jest.fn(),
      };
      stationSignal = new StationSignalService(appGateway as never);
      stationErrors = new StationErrorService(appGateway as never);
      deviceService = new DeviceService(
        prisma as never,
        appGateway as never,
        socketController as never,
        stationSignal,
        stationErrors,
        { forgetStation: jest.fn() } as never,
        cardAssign as never,
      );
      personService = new PersonService(prisma as never, {} as never);
      competitionService = new CompetitionService(
        prisma as never,
        appGateway as never,
        resultService as never,
        {} as never,
        socketController as never,
        unusedDependency(),
        storedWcifFrom(prisma),
      );
      service = new SocketService(
        resultService as never,
        resultFromDeviceService as never,
        deviceService,
        {} as never,
        competitionService,
        {} as never,
        personService,
        appGateway as never,
        stationSignal,
        stationErrors,
        cardAssign as never,
        {} as never,
        {} as never,
      );
    });

    afterEach(() => {
      jest.useRealTimers();
    });

    const lookups = () => ({
      device: prisma.device.findFirst.mock.calls.length,
      person: prisma.person.findFirst.mock.calls.length,
      competition: prisma.competition.findFirst.mock.calls.length,
      cumulative:
        resultService.getCumulativeSumForMultipleRounds.mock.calls.length,
    });

    it('broadcasts the same payload as before', async () => {
      await service.handleCurrentTimeInfo(update);

      expect(appGateway.broadcastCurrentTimeInfo).toHaveBeenCalledWith({
        espId: 7,
        deviceName: 'Station A',
        roomId: 'room-1',
        personName: 'Alex Example',
        registrantId: 12,
        avatarUrl: 'https://avatars.example.com/alex-thumb.jpg',
        countryIso2: 'PL',
        round: {
          eventId: '333bf',
          format: '3',
          attempts: [9876, -1],
          personalBest: { single: 8811, average: null },
        },
        pendingPenalty: null,
        groupId: '333bf-r1-g1',
        time: 1234,
        inspection: 5000,
        timerRunning: null,
        inspectionRunning: null,
        cumulativeLimitCentiseconds: 60000,
        cumulativeRemainingCentiseconds: 45000,
        serverReceivedAt: now,
      });
      expect(prisma.device.findFirst).toHaveBeenCalledWith({
        where: { espId: 7, type: DeviceType.STATION },
        orderBy: { retiredAt: { sort: 'asc', nulls: 'first' } },
        include: { room: true },
      });
      expect(
        resultService.getCumulativeSumForMultipleRounds,
      ).toHaveBeenCalledWith('person-1', ['333bf-r1']);
    });

    it("sends the competitor's round so far (SPEC-017)", async () => {
      await service.handleCurrentTimeInfo(update);

      expect(resultService.getLiveRoundAttempts).toHaveBeenCalledWith(
        'person-1',
        '333bf-r1',
      );
    });

    it("sends the competitor's personal best before the round (SPEC-017)", async () => {
      await service.handleCurrentTimeInfo(update);

      expect(resultService.getLivePersonalBest).toHaveBeenCalledWith(
        'person-1',
        12,
        '333bf-r1',
        wcif,
      );
    });

    it('sends no round or avatar without a competitor', async () => {
      await service.handleCurrentTimeInfo({ espId: 7, time: 4200 });

      expect(appGateway.broadcastCurrentTimeInfo).toHaveBeenCalledWith(
        expect.objectContaining({
          avatarUrl: null,
          countryIso2: null,
          round: null,
        }),
      );
      expect(resultService.getLiveRoundAttempts).not.toHaveBeenCalled();
      expect(resultService.getLivePersonalBest).not.toHaveBeenCalled();
    });

    it.each([
      [2, 2],
      [4, 4],
      [16, 16],
      [-1, -1],
      [0, 0],
      [5, null],
      [-2, null],
      [128, null],
      [2.5, null],
      [undefined, null],
      [null, null],
    ])(
      "passes the judge's penalty %p on as %p before submitting (SPEC-017)",
      async (penalty, pendingPenalty) => {
        await service.handleCurrentTimeInfo({ ...update, penalty });

        expect(appGateway.broadcastCurrentTimeInfo).toHaveBeenCalledWith(
          expect.objectContaining({ pendingPenalty }),
        );
      },
    );

    it('forwards the running flags the station reports', async () => {
      await service.handleCurrentTimeInfo({
        ...update,
        timerRunning: true,
        inspectionRunning: false,
      });

      expect(appGateway.broadcastCurrentTimeInfo).toHaveBeenCalledWith(
        expect.objectContaining({
          espId: 7,
          time: 1234,
          timerRunning: true,
          inspectionRunning: false,
        }),
      );
    });

    it('tells card mode whether the station is mid-attempt', async () => {
      await service.handleCurrentTimeInfo({ espId: 7 });
      await service.handleCurrentTimeInfo({ espId: 7, competitor: 1234 });
      await service.handleCurrentTimeInfo({ espId: 7, timerRunning: true });

      expect(cardAssign.recordStationPacket.mock.calls).toEqual([
        [7, false],
        [7, true],
        [7, true],
      ]);
    });

    it('sends null flags for firmware that does not report them', async () => {
      await service.handleCurrentTimeInfo({ espId: 7, time: 4200 });

      expect(appGateway.broadcastCurrentTimeInfo).toHaveBeenCalledWith(
        expect.objectContaining({
          timerRunning: null,
          inspectionRunning: null,
        }),
      );
    });

    it("passes the station's RSSI to the signal service", async () => {
      await service.handleCurrentTimeInfo({ ...update, rssi: -66 });

      expect(stationSignal.getSignal(7)).toMatchObject({
        level: 'weak',
        rssi: -66,
      });
      expect(appGateway.handleDeviceSignal).toHaveBeenCalledWith(
        expect.objectContaining({ espId: 7, level: 'weak', rssi: -66 }),
      );
    });

    it('leaves the signal unknown without an RSSI or with null', async () => {
      await service.handleCurrentTimeInfo(update);
      await service.handleCurrentTimeInfo({ ...update, rssi: null });

      expect(stationSignal.getSignal(7)).toMatchObject({
        level: 'unknown',
        reportedRssi: false,
      });
      expect(appGateway.handleDeviceSignal).not.toHaveBeenCalled();
    });

    it('passes StationLink to the signal service', () => {
      service.handleStationLink({
        espId: 7,
        apSignal: -68,
        txBitrateKbps: 6000,
        txRetriesPercent: 120,
      });

      expect(stationSignal.getSignal(7)).toMatchObject({
        level: 'weak',
        rssi: -68,
        link: { apSignal: -68, txBitrateKbps: 6000, txRetriesPercent: 120 },
      });
    });

    it('reads each cached lookup once for repeated updates within the TTL', async () => {
      for (let i = 0; i < 5; i++) {
        await service.handleCurrentTimeInfo({ ...update, time: 1000 + i });
        jest.advanceTimersByTime(LIVE_LOOKUP_TTL_MS / 10);
      }

      expect(lookups()).toEqual({
        device: 1,
        person: 1,
        competition: 1,
        cumulative: 5,
      });
      expect(appGateway.broadcastCurrentTimeInfo).toHaveBeenCalledTimes(5);
      expect(
        appGateway.broadcastCurrentTimeInfo.mock.calls.map(
          ([info]) => info.time,
        ),
      ).toEqual([1000, 1001, 1002, 1003, 1004]);
    });

    it('reads again once the TTL has passed', async () => {
      await service.handleCurrentTimeInfo(update);
      jest.advanceTimersByTime(LIVE_LOOKUP_TTL_MS);
      await service.handleCurrentTimeInfo(update);

      expect(lookups()).toEqual({
        device: 2,
        person: 2,
        competition: 2,
        cumulative: 2,
      });
    });

    it('shows a renamed station under its new name straight away', async () => {
      await service.handleCurrentTimeInfo(update);
      prisma.device.findFirst.mockResolvedValue({
        ...station,
        name: 'Station B',
      });
      await deviceService.updateDevice(station.id, {
        ...station,
        name: 'Station B',
      } as never);
      await service.handleCurrentTimeInfo(update);

      expect(prisma.device.findFirst).toHaveBeenCalledTimes(2);
      expect(
        appGateway.broadcastCurrentTimeInfo.mock.calls.map(
          ([info]) => info.deviceName,
        ),
      ).toEqual(['Station A', 'Station B']);
    });

    it('takes a retired station off live solving', async () => {
      prisma.attempt.count.mockResolvedValue(3);
      await service.handleCurrentTimeInfo(update);
      prisma.device.findFirst.mockResolvedValue({
        ...station,
        retiredAt: new Date(now),
      });
      await deviceService.deleteDevice(station.id);
      await service.handleCurrentTimeInfo(update);

      expect(appGateway.forgetStation).toHaveBeenCalledWith(7);
      expect(appGateway.broadcastCurrentTimeInfo).toHaveBeenCalledTimes(1);
    });

    it('keeps a tutorial solve off live solving (SPEC-012)', async () => {
      await service.handleCurrentTimeInfo({ ...update, groupId: 'tutorial' });

      expect(appGateway.hideStation).toHaveBeenCalledWith(7);
      expect(appGateway.broadcastCurrentTimeInfo).not.toHaveBeenCalled();

      await service.handleCurrentTimeInfo(update);

      expect(appGateway.broadcastCurrentTimeInfo).toHaveBeenCalledTimes(1);
    });

    it('falls back to the default name once a station is deleted', async () => {
      await service.handleCurrentTimeInfo(update);
      prisma.device.findFirst.mockResolvedValue(null);
      await deviceService.deleteDevice(station.id);
      await service.handleCurrentTimeInfo(update);

      expect(appGateway.broadcastCurrentTimeInfo).toHaveBeenLastCalledWith(
        expect.objectContaining({ deviceName: 'Station 7', roomId: null }),
      );
    });

    it('looks the card up again after a card is reassigned', async () => {
      await service.handleCurrentTimeInfo(update);
      prisma.person.findFirst.mockResolvedValue(null);
      await personService.updatePerson(person.id, { cardId: null } as never);
      await service.handleCurrentTimeInfo(update);

      expect(lookups().person).toBe(2);
      expect(appGateway.broadcastCurrentTimeInfo).toHaveBeenLastCalledWith(
        expect.objectContaining({
          personName: null,
          registrantId: null,
          cumulativeLimitCentiseconds: null,
        }),
      );
    });

    describe("a station's last error (SPEC-010)", () => {
      const attempt = { espId: 7, competitorId: 123 } as never;
      const notFound = {
        message: 'Competitor not found',
        shouldResetTime: true,
        status: 404,
        error: true,
        errorDetails: { key: 'competitorNotFound', cardId: 123 },
      };

      it('records an error reply without sending the details to the station', async () => {
        resultFromDeviceService.enterAttempt.mockResolvedValue(notFound);

        const reply = await service.enterAttempt(attempt);

        expect(reply).not.toHaveProperty('errorDetails');
        expect(reply).toMatchObject({ error: true, status: 404 });
        expect(stationErrors.getLastError(7)).toMatchObject({
          key: 'competitorNotFound',
          kind: 'problem',
          message: 'Competitor not found',
          cardId: '123',
          count: 1,
        });
        expect(appGateway.handleDeviceError).toHaveBeenCalledWith({
          espId: 7,
          lastError: expect.objectContaining({ key: 'competitorNotFound' }),
        });
      });

      it('clears it on the next successful reply', async () => {
        resultFromDeviceService.enterAttempt.mockResolvedValue(notFound);
        await service.enterAttempt(attempt);
        resultFromDeviceService.enterAttempt.mockResolvedValue({
          message: 'Attempt entered',
          status: 200,
        });

        await service.enterAttempt(attempt);

        expect(stationErrors.getLastError(7)).toBeNull();
        expect(appGateway.handleDeviceError).toHaveBeenLastCalledWith({
          espId: 7,
          lastError: null,
        });
      });

      it('records a failure while handling the request', () => {
        service.recordInternalError(7, 'Internal server error');

        expect(stationErrors.getLastError(7)).toMatchObject({
          key: 'internalError',
          kind: 'problem',
        });
      });
    });

    it('reads the WCIF again after it is synced', async () => {
      await service.handleCurrentTimeInfo(update);
      competitionService.invalidateWcifCache();
      await service.handleCurrentTimeInfo(update);

      expect(lookups().competition).toBe(2);
    });

    it('shows the remaining cumulative time as of each update', async () => {
      await service.handleCurrentTimeInfo(update);
      resultService.getCumulativeSumForMultipleRounds.mockResolvedValue(20000);
      await service.handleCurrentTimeInfo(update);

      expect(lookups().cumulative).toBe(2);
      expect(appGateway.broadcastCurrentTimeInfo).toHaveBeenLastCalledWith(
        expect.objectContaining({ cumulativeRemainingCentiseconds: 40000 }),
      );
    });
  });
});
