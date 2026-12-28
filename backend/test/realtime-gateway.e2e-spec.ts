import { INestApplication } from '@nestjs/common';
import { SchedulerRegistry } from '@nestjs/schedule';
import { Socket } from 'socket.io-client';
import { AppGateway } from 'src/app.gateway';
import { SocketSessionSweepService } from 'src/auth/socketSessionSweep.service';
import { AUTO_SETUP_DURATION_MS } from 'src/competition/autoSetup';
import { CompetitionService } from 'src/competition/competition.service';
import { DbService } from 'src/db/db.service';
import * as request from 'supertest';

import {
  AttemptStatus,
  AttemptType,
  Person,
  Role,
} from '../src/generated/prisma/client';
import { found } from '../src/test-utils/found';
import { createTestApp } from './helpers/app.helper';
import {
  createUserWithRoles,
  deleteSetupUsers,
} from './helpers/setup-roles.helper';
import {
  connectSocketIo,
  isSocketInRoom,
  joinRoom,
  listenOnRandomPort,
  recordEvents,
  waitForEvent,
  waitForRoomMembership,
} from './helpers/socketio.helper';
import { StationFixtures } from './helpers/station-fixtures.helper';
import {
  startStationSocketServer,
  StationClient,
} from './helpers/station-socket.helper';

// Invented hardware ids and RFID card numbers, unique to this spec
const ESP = {
  station: 772001,
  runnerAttendance: 772002,
  requested: 772098,
};
const CARD = {
  competitor: 7720023,
  delegateCase: 7720017,
  judge: 7720018,
  unknown: 7720999,
};
const GROUP = '333-r1-g2';
const pendingRequest = {
  espId: 772097,
  signKey: 773097,
  type: 'STATION',
  hw: 'V4',
};

let sessionCounter = 0;
const newSession = () => `e2e-rt-gateway-session-${++sessionCounter}`;

describe('socket.io gateways (e2e)', () => {
  let app: INestApplication;
  let db: DbService;
  let gateway: AppGateway;
  let url: string;
  let adminToken: string;
  let organizerToken: string;
  let delegateToken: string;
  let staffToken: string;
  let fixtures: StationFixtures;
  let stationServer: Awaited<ReturnType<typeof startStationSocketServer>>;
  let station: StationClient;
  let roomId: string;
  let competitor: Person;
  let delegateCase: Person;
  let judge: Person;
  const sockets: Socket[] = [];
  const adminTokenRef = () => adminToken;

  const connect = async (token?: string) => {
    const socket = await connectSocketIo(url, token);
    sockets.push(socket);
    return socket;
  };

  const enterAttempt = (overrides: Record<string, unknown> = {}) =>
    station.request('EnterAttempt', {
      value: 1111,
      valueMs: 11111,
      penalty: 0,
      inspectionTime: 7000,
      solvedAt: new Date().toISOString(),
      espId: ESP.station,
      judgeId: CARD.judge,
      competitorId: CARD.competitor,
      isDelegate: false,
      sessionId: newSession(),
      ...overrides,
    });

  /**
   * Emits arriving on one socket keep their order, so once the reply to a
   * later request is in, anything emitted before it has arrived too.
   */
  const flush = async (socket: Socket) => {
    const reply = waitForEvent(socket, 'currentStations');
    socket.emit('joinLiveSolving');
    await reply;
    socket.emit('leaveLiveSolving');
    await waitForRoomMembership(gateway, 'live-solving', socket, false);
  };

  /** The rounds' results and head-to-head rooms the server has the socket in */
  const publicRoundRooms = async (socket: Socket) => {
    const connected = await gateway.server.fetchSockets();
    const { rooms } = found(
      connected.find((s) => s.id === socket.id),
      'socket',
    );
    return [...rooms].filter((room) => /^(results|h2h)-/.test(room));
  };

  beforeAll(async () => {
    ({ app, db, adminToken } = await createTestApp());
    url = await listenOnRandomPort(app);
    gateway = app.get(AppGateway, { strict: false });
    stationServer = await startStationSocketServer(app);
    fixtures = new StationFixtures(db, 'e2e-rt-gateway');
    await fixtures.purgeLeftovers(Object.values(CARD));
    await fixtures.disableResultSubmission();

    const room = await fixtures.createRoom('room', [GROUP]);
    roomId = room.id;
    await fixtures.createDevice('station', ESP.station, room.id);
    await fixtures.createDevice(
      'runner-att',
      ESP.runnerAttendance,
      room.id,
      'ATTENDANCE_RUNNER',
    );
    competitor = await fixtures.giveCard(23, CARD.competitor);
    delegateCase = await fixtures.giveCard(17, CARD.delegateCase);
    judge = await fixtures.giveCard(18, CARD.judge);

    organizerToken = await fixtures.createUserToken(app, 'organizer', [
      Role.ORGANIZER,
    ]);
    delegateToken = await fixtures.createUserToken(app, 'delegate', [
      Role.DELEGATE,
    ]);
    staffToken = await fixtures.createUserToken(app, 'staff', [Role.STAFF]);

    station = await StationClient.connect(stationServer.path);
    await station.waitForType('ServerStatus');
  }, 30000);

  afterAll(async () => {
    sockets.forEach((s) => s.close());
    station?.close();
    stationServer?.destroyConnections();
    await fixtures?.cleanup();
    await app.close();
  }, 30000);

  describe('public rooms', () => {
    it('accepts connections without a token', async () => {
      const socket = await connect();
      expect(socket.connected).toBe(true);
    });

    it('joins and leaves a round results room', async () => {
      const socket = await connect();

      await joinRoom(gateway, socket, 'joinResults', 'results-333-r1', {
        roundId: '333-r1',
      });
      socket.emit('leaveResults', { roundId: '333-r1' });
      await waitForRoomMembership(gateway, 'results-333-r1', socket, false);
    });

    it.each([
      ['a number', 3331],
      ['nothing', undefined],
      ['a list', ['333-r1']],
      ['text that is not a round', 'not a round'],
      ['a round id that is too long', `${'a'.repeat(38)}-r1`],
    ])('ignores %s in place of a round id', async (_, roundId) => {
      const socket = await connect();

      socket.emit('joinResults', { roundId });
      socket.emit('joinH2h', { roundId });
      await flush(socket);

      expect(await publicRoundRooms(socket)).toEqual([]);
    });

    it('follows at most 20 rounds at once, results and head-to-head together', async () => {
      const socket = await connect();
      for (let round = 1; round <= 10; round++) {
        // Asking twice takes one place
        socket.emit('joinResults', { roundId: `333-r${round}` });
        socket.emit('joinResults', { roundId: `333-r${round}` });
        socket.emit('joinH2h', { roundId: `333-r${round}` });
      }
      socket.emit('joinResults', { roundId: '222-r1' });
      socket.emit('joinH2h', { roundId: '222-r1' });
      await flush(socket);

      expect(await publicRoundRooms(socket)).toHaveLength(20);
      expect(await publicRoundRooms(socket)).not.toContain('results-222-r1');
      expect(await publicRoundRooms(socket)).not.toContain('h2h-222-r1');

      // Leaving one makes room for another, whose events arrive
      socket.emit('leaveH2h', { roundId: '333-r1' });
      await joinRoom(gateway, socket, 'joinResults', 'results-222-r1', {
        roundId: '222-r1',
      });
      const entered = waitForEvent(socket, 'resultEntered');
      gateway.handleResultEntered('222-r1');
      await entered;
    });

    it('counts none of the other rooms of a signed-in user', async () => {
      const socket = await connect(adminTokenRef());
      for (let i = 0; i < 25; i++)
        socket.emit('joinCardAssign', { deviceId: `device-${i}` });
      await joinRoom(gateway, socket, 'joinH2h', 'h2h-333-r1', {
        roundId: '333-r1',
      });
      for (let round = 1; round <= 25; round++)
        socket.emit('joinResults', { roundId: `333-r${round}` });
      await joinRoom(gateway, socket, 'joinDevices', 'device');

      expect(await publicRoundRooms(socket)).toHaveLength(20);
    });

    it('joins live solving and gets the current stations right away', async () => {
      const socket = await connect();
      const stations = waitForEvent(socket, 'currentStations');

      socket.emit('joinLiveSolving');

      expect(Array.isArray(await stations)).toBe(true);
      expect(await isSocketInRoom(gateway, 'live-solving', socket)).toBe(true);
      socket.emit('leaveLiveSolving');
      await waitForRoomMembership(gateway, 'live-solving', socket, false);
    });
  });

  describe('protected rooms', () => {
    // every row has 4 entries: jest-each treats a shorter row as a done-callback test
    const protectedRooms: [string, string, string, unknown][] = [
      ['joinDevices', 'leaveDevices', 'device', undefined],
      [
        'joinDeviceRequests',
        'leaveDeviceRequests',
        'device-requests',
        undefined,
      ],
      ['joinCompetition', 'leaveCompetition', 'competition', undefined],
      ['joinStatistics', 'leaveStatistics', 'statistics', undefined],
      [
        'joinAttendance',
        'leaveAttendance',
        `attendance-${GROUP}`,
        { groupId: GROUP },
      ],
      ['joinIncidents', 'leaveIncidents', 'incidents', undefined],
    ];

    const expectRejected = async (
      socket: Socket,
      message: string,
      room: string,
      payload?: unknown,
    ) => {
      const exception = waitForEvent(socket, 'exception');
      if (payload === undefined) socket.emit(message);
      else socket.emit(message, payload);
      expect(await exception).toMatchObject({ status: 'error' });
      expect(await isSocketInRoom(gateway, room, socket)).toBe(false);
    };

    it.each(protectedRooms)(
      'rejects %s without a token',
      async (join, _leave, room, payload) => {
        const socket = await connect();
        await expectRejected(socket, join, room, payload);
      },
    );

    it.each(protectedRooms)(
      'rejects %s with an invalid token',
      async (join, _leave, room, payload) => {
        const socket = await connect('not-a-jwt');
        await expectRejected(socket, join, room, payload);
      },
    );

    it.each(protectedRooms)(
      'rejects %s for a staff member',
      async (join, _leave, room, payload) => {
        const socket = await connect(staffToken);
        await expectRejected(socket, join, room, payload);
      },
    );

    it.each(protectedRooms)(
      'lets an admin %s and leave again',
      async (join, leave, room, payload) => {
        const socket = await connect(adminToken);
        await joinRoom(gateway, socket, join, room, payload);
        if (payload === undefined) socket.emit(leave);
        else socket.emit(leave, payload);
        await waitForRoomMembership(gateway, room, socket, false);
      },
    );

    it.each(protectedRooms.filter(([join]) => join !== 'joinIncidents'))(
      'lets an organizer %s',
      async (join, _leave, room, payload) => {
        const socket = await connect(organizerToken);
        await joinRoom(gateway, socket, join, room, payload);
      },
    );

    it('keeps an organizer out of the incidents room', async () => {
      const socket = await connect(organizerToken);
      await expectRejected(socket, 'joinIncidents', 'incidents');
    });

    it('lets a delegate join the incidents and devices rooms', async () => {
      const socket = await connect(delegateToken);
      await joinRoom(gateway, socket, 'joinIncidents', 'incidents');
      await joinRoom(gateway, socket, 'joinDevices', 'device');
    });

    it('sends the pending device requests to whoever joins the devices room', async () => {
      const socket = await connect(organizerToken);
      const previous = gateway.deviceRequests;
      await station.request('RequestToConnectDevice', pendingRequest);
      const requests = waitForEvent(socket, 'deviceRequests');

      try {
        socket.emit('joinDevices');
        expect(await requests).toEqual([pendingRequest]);
      } finally {
        gateway.deviceRequests = previous;
      }
    });
  });

  describe('events caused by stations', () => {
    let observer: Socket;

    beforeAll(async () => {
      observer = await connect(adminToken);
      await joinRoom(gateway, observer, 'joinResults', 'results-333-r1', {
        roundId: '333-r1',
      });
      await joinRoom(gateway, observer, 'joinCompetition', 'competition');
      await joinRoom(
        gateway,
        observer,
        'joinAttendance',
        `attendance-${GROUP}`,
        { groupId: GROUP },
      );
      await joinRoom(gateway, observer, 'joinIncidents', 'incidents');
      await joinRoom(gateway, observer, 'joinDevices', 'device');
    });

    it('announces an attempt entered on a station to results, statistics and attendance viewers', async () => {
      const resultEntered = waitForEvent(observer, 'resultEntered');
      const statistics = waitForEvent(observer, 'statisticsUpdated');
      const competitorPresent = waitForEvent(
        observer,
        'newAttendance',
        (p: any) => p.competitorId === competitor.id,
      );
      const judgePresent = waitForEvent(
        observer,
        'newAttendance',
        (p: any) => p.competitorId === judge.id,
      );

      const res = await enterAttempt();

      expect(res.data.status).toBe(200);
      // A results slide lights up the attempt just entered (SPEC-022)
      expect(await resultEntered).toEqual({
        resultId: expect.any(String),
        attemptNumber: expect.any(Number),
      });
      await statistics;
      await competitorPresent;
      await judgePresent;
    });

    it("announces a station's Wi-Fi signal to the devices room without a list refetch", async () => {
      const updates = recordEvents(observer, 'deviceUpdated');
      const signal = waitForEvent(
        observer,
        'deviceSignal',
        (p: any) => p.espId === ESP.station,
      );

      await station.request('CurrentTimeInfo', {
        espId: ESP.station,
        rssi: -70,
      });

      expect(await signal).toEqual({
        espId: ESP.station,
        level: 'weak',
        rssi: -70,
        link: null,
        reportedRssi: true,
      });
      updates.stop();
      expect(updates.received).toHaveLength(0);
    });

    it("announces a station's last error to the devices room without a list refetch", async () => {
      const updates = recordEvents(observer, 'deviceUpdated');
      const lastError = waitForEvent(
        observer,
        'deviceError',
        (p: any) => p.espId === ESP.station && p.lastError !== null,
      );

      await station.request('PersonInfo', {
        cardId: CARD.unknown.toString(),
        espId: ESP.station,
        isCompetitor: true,
      });

      expect(await lastError).toEqual({
        espId: ESP.station,
        lastError: expect.objectContaining({
          key: 'competitorNotFound',
          kind: 'problem',
          cardId: CARD.unknown.toString(),
        }),
      });
      updates.stop();
      expect(updates.received).toHaveLength(0);
    });

    it('does not announce results to viewers of another round', async () => {
      const other = await connect();
      await joinRoom(gateway, other, 'joinResults', 'results-222-r1', {
        roundId: '222-r1',
      });
      const events = recordEvents(other, 'resultEntered');

      await enterAttempt();
      await flush(other);

      expect(events.received).toHaveLength(0);
      events.stop();
    });

    it('notifies the delegates when a station calls one', async () => {
      const incident = waitForEvent(observer, 'newIncident');

      const res = await enterAttempt({
        competitorId: CARD.delegateCase,
        isDelegate: true,
      });

      expect(res.data.status).toBe(200);
      const created = found(
        await db.attempt.findFirst({
          where: { result: { personId: delegateCase.id, roundId: '333-r1' } },
        }),
        'attempt entered as a delegate case',
      );
      expect(await incident).toEqual({
        id: created.id,
        deviceName: 'e2e-rt-gateway-station',
        competitorName: delegateCase.name,
      });
    });

    it('points the delegate notification at the new unresolved attempt', async () => {
      const incident = waitForEvent(observer, 'newIncident');
      const data = { competitorId: CARD.competitor, isDelegate: true };

      await enterAttempt(data);

      const unresolved = found(
        await db.attempt.findFirst({
          where: {
            result: { personId: competitor.id, roundId: '333-r1' },
            status: AttemptStatus.UNRESOLVED,
          },
        }),
        'unresolved attempt',
      );
      try {
        expect((await incident).id).toBe(unresolved.id);
      } finally {
        // Later tests enter the competitor's next attempt by number
        await db.attemptEditLog.deleteMany({
          where: { attemptId: unresolved.id },
        });
        await db.attempt.delete({ where: { id: unresolved.id } });
      }
    });

    it('shows a connection request from a new device to the devices room once', async () => {
      const shown = waitForEvent(observer, 'deviceRequests', (list: any[]) =>
        list.some((r) => r.espId === ESP.requested),
      );
      const payload = {
        espId: ESP.requested,
        signKey: ESP.requested,
        type: 'STATION',
        hw: 'V4',
      };

      await station.request('RequestToConnectDevice', payload);
      const list = await shown;
      await station.request('RequestToConnectDevice', payload);

      expect(list.filter((r: any) => r.espId === ESP.requested)).toEqual([
        payload,
      ]);
      expect(
        gateway.deviceRequests.filter((r) => r.espId === ESP.requested),
      ).toHaveLength(1);
    });

    it('tells the devices room when a station reports its battery', async () => {
      const updated = waitForEvent(observer, 'deviceUpdated');

      await station.request('UpdateBatteryPercentage', {
        espId: ESP.station,
        batteryPercentage: 77,
      });

      await updated;
    });

    it('announces attendance scanned on an attendance device', async () => {
      const present = waitForEvent(
        observer,
        'newAttendance',
        (p: any) => p.competitorId === judge.id,
      );

      await station.request('CreateAttendance', {
        cardId: CARD.judge,
        espId: ESP.runnerAttendance,
      });

      await present;
    });
  });

  describe('events caused by HTTP actions', () => {
    let observer: Socket;

    beforeAll(async () => {
      observer = await connect(adminToken);
      await joinRoom(gateway, observer, 'joinResults', 'results-333-r1', {
        roundId: '333-r1',
      });
      await joinRoom(gateway, observer, 'joinCompetition', 'competition');
      await joinRoom(gateway, observer, 'joinIncidents', 'incidents');
      await joinRoom(gateway, observer, 'joinDevices', 'device');
    });

    it('announces a manually entered attempt to the results room', async () => {
      const resultEntered = waitForEvent(observer, 'resultEntered');

      await request(app.getHttpServer())
        .post('/attempt')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          attemptNumber: 3,
          value: 2222,
          penalty: 0,
          roundId: '333-r1',
          competitorId: competitor.id,
          status: AttemptStatus.STANDARD,
          type: AttemptType.STANDARD_ATTEMPT,
        })
        .expect(201);

      expect(await resultEntered).toEqual({
        resultId: expect.any(String),
        attemptNumber: 3,
      });
    });

    it('announces an updated attempt to incidents and statistics viewers', async () => {
      const attemptUpdated = waitForEvent(observer, 'attemptUpdated');
      const statistics = waitForEvent(observer, 'statisticsUpdated');
      const unresolved = found(
        await db.attempt.findFirst({
          where: { result: { personId: delegateCase.id } },
        }),
        'unresolved attempt',
      );

      await request(app.getHttpServer())
        .put(`/attempt/${unresolved.id}`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          attemptNumber: unresolved.attemptNumber,
          status: AttemptStatus.RESOLVED,
          type: unresolved.type,
          penalty: 0,
          value: unresolved.value,
        })
        .expect(200);

      await attemptUpdated;
      await statistics;
    });

    it('removes the request and refreshes the stations when the requested device is added', async () => {
      const cleared = waitForEvent(
        observer,
        'deviceRequests',
        (list: any[]) => !list.some((r) => r.espId === ESP.requested),
      );

      const res = await request(app.getHttpServer())
        .post('/device')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          name: 'e2e-rt-gateway-requested',
          espId: ESP.requested,
          signKey: ESP.requested,
          roomId,
          type: 'STATION',
          hwVersion: 'V4',
        })
        .expect(201);

      await cleared;
      await station.waitFor(
        (m) =>
          m.type === 'ServerStatus' &&
          m.data.devices.some((d: any) => d.espId === ESP.requested),
      );

      const updated = waitForEvent(observer, 'deviceUpdated');
      await request(app.getHttpServer())
        .put(`/device/${res.body.id}`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          name: 'e2e-rt-gateway-requested-renamed',
          espId: ESP.requested,
          roomId,
          type: 'STATION',
          hwVersion: 'V4',
        })
        .expect(200);
      await updated;

      const deleted = waitForEvent(observer, 'deviceUpdated');
      await request(app.getHttpServer())
        .delete(`/device/${res.body.id}`)
        .set('Authorization', `Bearer ${adminToken}`)
        .expect(204);
      await deleted;
    });

    it('announces a group a room starts to the public screens (SPEC-022)', async () => {
      const screen = await connect();
      await joinRoom(gateway, screen, 'joinLiveSolving', 'live-solving');
      const roomsUpdated = waitForEvent(screen, 'roomsUpdated');
      const announcement = waitForEvent(
        screen,
        'announcement',
        (a: any) => a.kind === 'groupStarted',
      );

      await request(app.getHttpServer())
        .put('/competition/rooms')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ rooms: [{ id: roomId, currentGroupIds: ['333-r1-g1'] }] })
        .expect(200);

      await roomsUpdated;
      expect(await announcement).toMatchObject({
        roomId,
        groupId: '333-r1-g1',
        competitors: expect.any(Array),
      });

      // Back to the group the station tests use
      await request(app.getHttpServer())
        .put('/competition/rooms')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ rooms: [{ id: roomId, currentGroupIds: [GROUP] }] })
        .expect(200);
    });
  });

  describe('messages sent by clients', () => {
    let organizer: Socket;
    let delegate: Socket;

    beforeAll(async () => {
      organizer = await connect(organizerToken);
      await joinRoom(gateway, organizer, 'joinDevices', 'device');
      await joinRoom(gateway, organizer, 'joinCompetition', 'competition');
      delegate = await connect(delegateToken);
      await joinRoom(gateway, delegate, 'joinIncidents', 'incidents');
    });

    afterEach(() => {
      gateway.deviceRequests = gateway.deviceRequests.filter(
        (r) => r.espId !== ESP.requested,
      );
    });

    it('answers deviceRequests with the pending requests', async () => {
      const previous = gateway.deviceRequests;
      const shown = waitForEvent(
        organizer,
        'deviceRequests',
        (list: { espId: number }[]) =>
          list.some((r) => r.espId === pendingRequest.espId),
      );
      try {
        await station.request('RequestToConnectDevice', pendingRequest);
        await shown;
        const reply = waitForEvent(organizer, 'deviceRequests');
        organizer.emit('deviceRequests');
        expect(await reply).toEqual([pendingRequest]);
      } finally {
        // A broadcast here would reach the listener in the next test.
        gateway.deviceRequests = previous;
      }
    });

    it('drops a device request on removeDeviceRequest', async () => {
      gateway.deviceRequests.push({
        espId: ESP.requested,
        signKey: ESP.requested,
        type: 'STATION' as any,
        hw: 'V4',
      });
      const updated = waitForEvent(
        organizer,
        'deviceRequests',
        (list: any[]) => !list.some((r) => r.espId === ESP.requested),
      );

      organizer.emit('removeDeviceRequest', { espId: ESP.requested });

      await updated;
      expect(
        gateway.deviceRequests.some((r) => r.espId === ESP.requested),
      ).toBe(false);
    });

    it('does not let an anonymous client drop device requests', async () => {
      gateway.deviceRequests.push({
        espId: ESP.requested,
        signKey: ESP.requested,
        type: 'STATION' as any,
        hw: 'V4',
      });
      const anonymous = await connect();
      const exception = waitForEvent(anonymous, 'exception');

      anonymous.emit('removeDeviceRequest', { espId: ESP.requested });

      await exception;
      expect(
        gateway.deviceRequests.some((r) => r.espId === ESP.requested),
      ).toBe(true);
    });

    it('relays deviceUpdated from an organizer to the devices room', async () => {
      const relayed = waitForEvent(organizer, 'deviceUpdated');
      organizer.emit('deviceUpdated');
      await relayed;
    });

    it('does not relay deviceUpdated from an anonymous client', async () => {
      const anonymous = await connect();
      const events = recordEvents(organizer, 'deviceUpdated');
      const exception = waitForEvent(anonymous, 'exception');

      anonymous.emit('deviceUpdated');
      await exception;
      await flush(organizer);

      expect(events.received).toHaveLength(0);
      events.stop();
    });

    it('relays attemptUpdated from a delegate to incidents and statistics viewers', async () => {
      const attemptUpdated = waitForEvent(delegate, 'attemptUpdated');
      const statistics = waitForEvent(organizer, 'statisticsUpdated');

      delegate.emit('attemptUpdated');

      await attemptUpdated;
      await statistics;
    });

    it('does not relay attemptUpdated from an organizer', async () => {
      const events = recordEvents(delegate, 'attemptUpdated');
      const exception = waitForEvent(organizer, 'exception');

      organizer.emit('attemptUpdated');
      await exception;
      await flush(delegate);

      expect(events.received).toHaveLength(0);
      events.stop();
    });
  });

  describe('server-to-client events', () => {
    // resultEntered, groupShouldBeChanged and newIncident are only emitted
    // by the server; a client sending them must not reach anyone
    it.each([
      ['resultEntered', 'statisticsUpdated'],
      ['resultEntered', 'resultEntered'],
      ['groupShouldBeChanged', 'groupShouldBeChanged'],
      ['newIncident', 'newIncident'],
    ])(
      'ignores %s sent by a client (no %s relayed)',
      async (message, relayedEvent) => {
        const organizer = await connect(adminTokenRef());
        await joinRoom(gateway, organizer, 'joinCompetition', 'competition');
        await joinRoom(gateway, organizer, 'joinIncidents', 'incidents');
        await joinRoom(gateway, organizer, 'joinResults', 'results-333-r1', {
          roundId: '333-r1',
        });
        const relayed = recordEvents(organizer, relayedEvent);
        const anonymous = await connect();

        anonymous.emit(message, '333-r1');
        await flush(anonymous);
        await flush(organizer);

        expect(relayed.received).toHaveLength(0);
        relayed.stop();
      },
    );
  });

  describe('auto setup', () => {
    const autoSetupStatus = (value: boolean) => (m: any) =>
      m.type === 'ServerStatus' && m.data.autoSetup === value;

    it('ignores autosetup:start from an anonymous client', async () => {
      const anonymous = await connect();
      const exception = waitForEvent(anonymous, 'exception');

      anonymous.emit('autosetup:start');
      await exception;

      const status = await station.request('ServerStatus', {});
      expect(status.data.autoSetup).toBe(false);
    });

    it.each(['wifiSsid', 'wifiPassword'] as const)(
      'refuses to start without %s',
      async (field) => {
        const competition = found(
          await db.competition.findFirst(),
          'seeded competition',
        );
        await db.competition.update({
          where: { id: competition.id },
          data: { [field]: '' },
        });

        try {
          // The gateway answers nothing, so await the handler's work directly
          await app.get(CompetitionService, { strict: false }).startAutoSetup();

          const status = await station.request('ServerStatus', {});
          expect(status.data.autoSetup).toBe(false);
        } finally {
          await db.competition.update({
            where: { id: competition.id },
            data: { [field]: competition[field] },
          });
        }
      },
    );

    it('switches auto setup on and off for the stations', async () => {
      const organizer = await connect(organizerToken);
      station.clear();

      organizer.emit('autosetup:start');
      await station.waitFor(autoSetupStatus(true));

      organizer.emit('autosetup:stop');
      await station.waitFor(autoSetupStatus(false));

      const status = await station.request('ServerStatus', {});
      expect(status.data.autoSetup).toBe(false);
    });

    it('tells the devices page the time left, on joining and on changes', async () => {
      const service = app.get(CompetitionService, { strict: false });
      const organizer = await connect(organizerToken);
      const onJoin = waitForEvent(organizer, 'autoSetupStatus');
      organizer.emit('joinDevices');
      expect(await onJoin).toEqual({
        remainingMs: null,
        durationMs: AUTO_SETUP_DURATION_MS,
        bluetooth: null,
      });

      const started = waitForEvent(organizer, 'autoSetupStatus');
      await service.startAutoSetup();
      const { remainingMs } = (await started) as { remainingMs: number };
      expect(remainingMs).toBeGreaterThan(AUTO_SETUP_DURATION_MS - 5_000);
      expect(remainingMs).toBeLessThanOrEqual(AUTO_SETUP_DURATION_MS);

      const stopped = waitForEvent(organizer, 'autoSetupStatus');
      await service.stopAutoSetup();
      expect(await stopped).toEqual({
        remainingMs: null,
        durationMs: AUTO_SETUP_DURATION_MS,
        bluetooth: null,
      });
    });

    it('tells the devices page when Bluetooth stops responding (SPEC-018)', async () => {
      const organizer = await connect(organizerToken);
      const onJoin = waitForEvent(organizer, 'autoSetupStatus');
      organizer.emit('joinDevices');
      expect(await onJoin).toMatchObject({ bluetooth: null });

      const connector = await StationClient.connect(stationServer.path);
      try {
        const reported = waitForEvent(organizer, 'autoSetupStatus');
        const reply = await connector.request('ConnectorStatus', {
          bluetooth: 'no_adapter',
        });
        expect(reply).toMatchObject({
          type: 'EmptyResp',
          data: { error: false },
        });
        expect(await reported).toMatchObject({ bluetooth: 'no_adapter' });

        const gone = waitForEvent(organizer, 'autoSetupStatus');
        connector.close();
        expect(await gone).toMatchObject({ bluetooth: null });
      } finally {
        connector.close();
      }
    });

    it('switches itself off after five minutes', async () => {
      const service = app.get(CompetitionService, { strict: false });
      // Real sockets need real timers: catch only the auto setup one
      const realSetTimeout = global.setTimeout;
      let expire: (() => void) | undefined;
      const spy = jest.spyOn(global, 'setTimeout').mockImplementation(((
        fn: () => void,
        ms?: number,
      ) => {
        if (ms === 300_000) {
          expire = fn;
          return realSetTimeout(() => {}, 0);
        }
        return realSetTimeout(fn, ms);
      }) as typeof setTimeout);

      try {
        await service.startAutoSetup();
        let status = await station.request('ServerStatus', {});
        expect(status.data.autoSetup).toBe(true);

        station.clear();
        found(expire, 'five-minute auto setup timer')();
        await station.waitFor(autoSetupStatus(false));
        status = await station.request('ServerStatus', {});
        expect(status.data.autoSetup).toBe(false);
      } finally {
        spy.mockRestore();
        await service.stopAutoSetup();
      }
    });
  });

  describe("when a connected user's access changes", () => {
    const SUFFIX = 'rt-sessions';
    const sweep = () => app.get(SocketSessionSweepService).sweep();

    beforeAll(async () => {
      // The session checks below drive sweeps explicitly, including the gap
      // between the guard refusing a message and the server disconnecting.
      const scheduler = app.get(SchedulerRegistry);
      for (const name of scheduler.getIntervals())
        scheduler.deleteInterval(name);
      await deleteSetupUsers(db, SUFFIX);
    });
    afterAll(() => deleteSetupUsers(db, SUFFIX));

    it('ends the connection after a role change', async () => {
      const user = await createUserWithRoles(app, db, `demoted-${SUFFIX}`, [
        Role.DELEGATE,
        Role.STAFF,
      ]);
      const socket = await connect(user.token);
      await joinRoom(gateway, socket, 'joinIncidents', 'incidents');
      const ended = waitForEvent(socket, 'disconnect');
      await db.user.update({
        where: { id: user.id },
        data: { roles: [Role.STAFF] },
      });
      const refused = waitForEvent(socket, 'exception');
      socket.emit('joinCompetition');
      await refused;

      await sweep();
      expect(await ended).toBe('io server disconnect');

      // The panel connects again and keeps what the user may still use
      const again = await connect(user.token);
      await joinRoom(gateway, again, 'joinDelegateAccess', `user-${user.id}`);
      await sweep();
      await sweep();
      expect(again.connected).toBe(true);
      expect(await isSocketInRoom(gateway, `user-${user.id}`, again)).toBe(
        true,
      );
    });

    it('ends the connection of a session that logged out', async () => {
      const user = await createUserWithRoles(app, db, `logout-${SUFFIX}`, [
        Role.DELEGATE,
      ]);
      const socket = await connect(user.token);
      await joinRoom(gateway, socket, 'joinIncidents', 'incidents');
      const ended = waitForEvent(socket, 'disconnect');
      await request(app.getHttpServer())
        .post('/auth/logout')
        .set('Authorization', `Bearer ${user.token}`)
        .expect(204);

      await sweep();
      expect(await ended).toBe('io server disconnect');
    });

    it.each([
      ['incidents', 'joinIncidents', undefined],
      ['card-assign-rt-sessions', 'joinCardAssign', { deviceId: SUFFIX }],
    ])(
      'ends the connection of a deleted user in %s',
      async (room, message, payload) => {
        const user = await createUserWithRoles(
          app,
          db,
          `${message}-${SUFFIX}`,
          [Role.DELEGATE],
        );
        const socket = await connect(user.token);
        await joinRoom(gateway, socket, message, room, payload);
        await sweep();
        expect(await isSocketInRoom(gateway, room, socket)).toBe(true);

        const ended = waitForEvent(socket, 'disconnect');
        await db.user.delete({ where: { id: user.id } });
        await sweep();
        await ended;
      },
    );
  });
});
