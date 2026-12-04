import { INestApplication } from '@nestjs/common';
import { Socket } from 'socket.io-client';
import { AppGateway, StationInfo } from 'src/app.gateway';
import { CompetitionService } from 'src/competition/competition.service';
import { DbService } from 'src/db/db.service';
import { found } from 'src/test-utils/found';
import * as request from 'supertest';

import {
  AttemptStatus,
  AttemptType,
  Person,
  Prisma,
} from '../src/generated/prisma/client';
import { createTestApp } from './helpers/app.helper';
import {
  connectSocketIo,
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
  stationA: 773001,
  stationB: 773002,
  unregistered: 773099,
};
const CARD = {
  competitor: 7730010,
  judge: 7730012,
  withPersonalBest: 7730013,
  unknown: 7730999,
};

describe('Live solving (e2e)', () => {
  let app: INestApplication;
  let db: DbService;
  let gateway: AppGateway;
  let url: string;
  let adminToken: string;
  let fixtures: StationFixtures;
  let stationServer: Awaited<ReturnType<typeof startStationSocketServer>>;
  let station: StationClient;
  let viewer: Socket;
  let roomId: string;
  let stationAId: string;
  let competitor: Person;
  const sockets: Socket[] = [];

  const connect = async () => {
    const socket = await connectSocketIo(url);
    sockets.push(socket);
    return socket;
  };

  /** Joins live solving the way the public page does; resolves the snapshot */
  const joinLiveSolving = async (socket: Socket) => {
    const snapshot = waitForEvent<StationInfo[]>(socket, 'currentStations');
    socket.emit('joinLiveSolving');
    const stations = await snapshot;
    await waitForRoomMembership(gateway, 'live-solving', socket);
    return stations;
  };

  /** Sends a live packet from a station and resolves what viewers receive */
  const sendLivePacket = async (data: Record<string, unknown>) => {
    const received = waitForEvent<StationInfo>(
      viewer,
      'currentTimeInfo',
      (info) => info.espId === data.espId,
    );
    const ack = await station.request('CurrentTimeInfo', data);
    expect(ack).toMatchObject({ type: 'EmptyResp', data: { error: false } });
    return received;
  };

  beforeAll(async () => {
    ({ app, db, adminToken } = await createTestApp());
    url = await listenOnRandomPort(app);
    gateway = app.get(AppGateway, { strict: false });
    stationServer = await startStationSocketServer(app);
    fixtures = new StationFixtures(db, 'e2e-rt-live');
    await fixtures.purgeLeftovers(Object.values(CARD));
    await fixtures.disableResultSubmission();

    const room = await fixtures.createRoom('room', [
      '333-r1-g3',
      '333bf-r1-g2',
    ]);
    roomId = room.id;
    ({ id: stationAId } = await fixtures.createDevice(
      'station-a',
      ESP.stationA,
      room.id,
    ));
    await fixtures.createDevice('station-b', ESP.stationB, room.id);
    competitor = await fixtures.giveCard(10, CARD.competitor);
    await fixtures.giveCard(12, CARD.judge);

    station = await StationClient.connect(stationServer.path);
    await station.waitForType('ServerStatus');
    viewer = await connect();
  }, 30000);

  afterAll(async () => {
    sockets.forEach((s) => s.close());
    station?.close();
    stationServer?.destroyConnections();
    await fixtures?.cleanup();
    await app.close();
  }, 30000);

  it('lets an anonymous viewer join and get the stations seen so far', async () => {
    const stations = await joinLiveSolving(viewer);

    expect(Array.isArray(stations)).toBe(true);
    expect(stations.some((s) => s.espId === ESP.stationA)).toBe(false);
  });

  type WcifPerson = {
    registrantId: number | null;
    personalBests?: { eventId: string; type: string; best: number }[];
  };

  /** The seeded competitors as the WCIF has them */
  const wcifPersons = async () => {
    const { wcif } = await db.competition.findFirstOrThrow();
    return (wcif as { persons: WcifPerson[] }).persons;
  };

  /** A competitor's WCA personal best in an event, null where none */
  const personalBestOf = (person: WcifPerson | undefined, eventId: string) => {
    const best = (type: string) =>
      person?.personalBests?.find(
        (pb) => pb.eventId === eventId && pb.type === type,
      )?.best ?? null;
    return { single: best('single'), average: best('average') };
  };

  /** A registrant's WCA personal best in an event, from the seeded WCIF */
  const wcifPersonalBest = async (registrantId: number, eventId: string) =>
    personalBestOf(
      (await wcifPersons()).find((p) => p.registrantId === registrantId),
      eventId,
    );

  it('relays what a station shows, with the competitor and round', async () => {
    const info = await sendLivePacket({
      espId: ESP.stationA,
      time: 1234,
      inspection: 3000,
      competitor: CARD.competitor,
      groupId: '333-r1-g3',
    });

    expect(info).toEqual({
      espId: ESP.stationA,
      deviceName: 'e2e-rt-live-station-a',
      roomId,
      personName: competitor.name,
      registrantId: 10,
      // The dummy WCA gives everyone its default avatar, which counts as none
      avatarUrl: null,
      countryIso2: competitor.countryIso2,
      round: {
        eventId: '333',
        format: 'a',
        attempts: [],
        // What a PR has to beat: no rounds here yet, so the WCA's (SPEC-017)
        personalBest: await wcifPersonalBest(10, '333'),
      },
      pendingPenalty: null,
      groupId: '333-r1-g3',
      time: 1234,
      inspection: 3000,
      timerRunning: null,
      inspectionRunning: null,
      cumulativeLimitCentiseconds: null,
      cumulativeRemainingCentiseconds: null,
      serverReceivedAt: expect.any(Number),
      lastSolve: null,
    });
  });

  it("sends the competitor's WCA personal best for PR tags (SPEC-017)", async () => {
    // Invented bests, written into the stored WCIF so the test doesn't
    // depend on which competitors the dummy WCA gives one
    const personalBests = [
      { eventId: '333', type: 'single', best: 987 },
      { eventId: '333', type: 'average', best: 1123 },
    ];
    const competition = await db.competition.findFirstOrThrow();
    const original = competition.wcif as { persons: WcifPerson[] };
    const person = found(
      await db.person.findFirst({
        where: { registrantId: { notIn: [10, 12] } },
        orderBy: { registrantId: 'asc' },
      }),
      'a seeded competitor other than the ones on cards already',
    );
    const registrantId = found(person.registrantId, 'registrant id');
    const competitionService = app.get(CompetitionService, { strict: false });
    await db.competition.update({
      where: { id: competition.id },
      data: {
        wcif: {
          ...original,
          persons: original.persons.map((p) =>
            p.registrantId === registrantId ? { ...p, personalBests } : p,
          ),
        } as unknown as Prisma.InputJsonValue,
      },
    });
    competitionService.invalidateWcifCache();
    try {
      await fixtures.giveCard(registrantId, CARD.withPersonalBest);

      const info = await sendLivePacket({
        espId: ESP.stationB,
        competitor: CARD.withPersonalBest,
        groupId: '333-r1-g3',
      });

      expect(info.round?.personalBest).toEqual({ single: 987, average: 1123 });
    } finally {
      await db.competition.update({
        where: { id: competition.id },
        data: { wcif: original as unknown as Prisma.InputJsonValue },
      });
      competitionService.invalidateWcifCache();
    }
  });

  it('relays an idle packet from an unregistered station with placeholders', async () => {
    const info = await sendLivePacket({ espId: ESP.unregistered });

    expect(info).toEqual({
      espId: ESP.unregistered,
      deviceName: `Station ${ESP.unregistered}`,
      roomId: null,
      personName: null,
      registrantId: null,
      avatarUrl: null,
      countryIso2: null,
      round: null,
      pendingPenalty: null,
      groupId: null,
      time: null,
      inspection: null,
      timerRunning: null,
      inspectionRunning: null,
      cumulativeLimitCentiseconds: null,
      cumulativeRemainingCentiseconds: null,
      serverReceivedAt: expect.any(Number),
      lastSolve: null,
    });
  });

  it('relays whether the timer and inspection are running', async () => {
    const info = await sendLivePacket({
      espId: ESP.stationA,
      time: 2500,
      inspection: 4000,
      timerRunning: true,
      inspectionRunning: false,
    });

    expect(info).toMatchObject({
      time: 2500,
      timerRunning: true,
      inspectionRunning: false,
    });
  });

  it('leaves the competitor empty when the card is unknown', async () => {
    const info = await sendLivePacket({
      espId: ESP.stationB,
      time: 10,
      competitor: CARD.unknown,
      groupId: '333-r1-g3',
    });

    expect(info).toMatchObject({
      deviceName: 'e2e-rt-live-station-b',
      personName: null,
      registrantId: null,
      groupId: '333-r1-g3',
      time: 10,
    });
  });

  describe('cumulative time limit (333bf-r1: 10:00.00 for the round)', () => {
    let resultId: string;

    const bldPacket = () =>
      sendLivePacket({
        espId: ESP.stationA,
        time: 500,
        competitor: CARD.competitor,
        groupId: '333bf-r1-g2',
      });

    const addAttempt = (attemptNumber: number, value: number) =>
      db.attempt.create({
        data: {
          resultId,
          attemptNumber,
          value,
          penalty: 0,
          status: AttemptStatus.STANDARD,
          type: AttemptType.STANDARD_ATTEMPT,
        },
      });

    beforeAll(async () => {
      const result = await db.result.create({
        data: {
          personId: competitor.id,
          roundId: '333bf-r1',
          eventId: '333bf',
        },
      });
      resultId = result.id;
    });

    it('reports the whole limit before any attempt', async () => {
      const info = await bldPacket();

      expect(info.cumulativeLimitCentiseconds).toBe(60000);
      expect(info.cumulativeRemainingCentiseconds).toBe(60000);
    });

    it('subtracts the submitted attempts', async () => {
      await addAttempt(1, 20000);

      const info = await bldPacket();

      expect(info.cumulativeRemainingCentiseconds).toBe(40000);
    });

    it('never goes below zero', async () => {
      await addAttempt(2, 50000);

      const info = await bldPacket();

      expect(info.cumulativeRemainingCentiseconds).toBe(0);
    });

    it('lists the round result on the public results endpoint without logging in', async () => {
      const res = await request(app.getHttpServer())
        .get('/result/public/round/333bf-r1')
        .query({ search: '10' })
        .expect(200);

      const result = res.body.find((r: any) => r.id === resultId);
      expect(result.person).toEqual(
        expect.objectContaining({ id: competitor.id, registrantId: 10 }),
      );
      expect(result.person).not.toHaveProperty('cardId');
      expect(result.attempts).toHaveLength(2);
    });
  });

  it('replays the latest packet of every station to a viewer who joins later', async () => {
    await sendLivePacket({ espId: ESP.stationB, time: 100 });
    await sendLivePacket({ espId: ESP.stationB, time: 200 });
    const late = await connect();

    const stations = await joinLiveSolving(late);

    const stationB = stations.filter((s) => s.espId === ESP.stationB);
    expect(stationB).toHaveLength(1);
    expect(stationB[0].time).toBe(200);
    expect(stations.map((s) => s.espId)).toEqual(
      expect.arrayContaining([ESP.stationA, ESP.unregistered]),
    );
  });

  it('stops sending packets to a viewer who left', async () => {
    const leaving = await connect();
    await joinLiveSolving(leaving);
    leaving.emit('leaveLiveSolving');
    await waitForRoomMembership(gateway, 'live-solving', leaving, false);
    const packets = recordEvents(leaving, 'currentTimeInfo');

    await sendLivePacket({ espId: ESP.stationA, time: 300 });
    // emits to one socket stay in order: once the reply to a later join is
    // in, a packet sent to it before would have arrived as well
    await joinLiveSolving(leaving);

    expect(packets.received).toHaveLength(0);
    packets.stop();
  });

  it('does not expose station sign keys on the public results endpoint', async () => {
    const entered = await station.request('EnterAttempt', {
      value: 1500,
      valueMs: 15000,
      penalty: 0,
      inspectionTime: 5000,
      solvedAt: new Date().toISOString(),
      espId: ESP.stationA,
      judgeId: CARD.judge,
      competitorId: CARD.competitor,
      groupId: '333-r1-g3',
      sessionId: 'e2e-rt-live-session-1',
    });
    expect(entered.data.status).toBe(200);

    const res = await request(app.getHttpServer())
      .get('/result/public/round/333-r1')
      .expect(200);

    const result = res.body.find((r: any) => r.person.id === competitor.id);
    expect(result.attempts[0].device).not.toHaveProperty('signKey');
  });

  it('sends viewers the station with its entered solve and who did it', async () => {
    const received = waitForEvent<StationInfo>(
      viewer,
      'currentTimeInfo',
      (info) => info.espId === ESP.stationA && info.lastSolve?.value === 1700,
    );

    const entered = await station.request('EnterAttempt', {
      value: 1700,
      valueMs: 17000,
      penalty: 2,
      inspectionTime: 5000,
      solvedAt: new Date().toISOString(),
      espId: ESP.stationA,
      judgeId: CARD.judge,
      competitorId: CARD.competitor,
      groupId: '333-r1-g3',
      sessionId: 'e2e-rt-live-session-2',
    });
    expect(entered.data.status).toBe(200);

    const info = await received;
    expect(info.lastSolve).toEqual({
      personName: competitor.name,
      value: 1700,
      penalty: 2,
      attemptNumber: expect.any(Number),
      isExtra: false,
    });

    // The next packet already counts it, +2 added, without waiting for the
    // cache to expire (SPEC-017)
    const next = await sendLivePacket({
      espId: ESP.stationA,
      competitor: CARD.competitor,
      groupId: '333-r1-g3',
    });
    expect(next.round).toEqual({
      eventId: '333',
      format: 'a',
      attempts: expect.arrayContaining([1900]),
      // The round in progress isn't "before" itself
      personalBest: await wcifPersonalBest(10, '333'),
    });
  });

  it('relays the penalty the judge picked before submitting (SPEC-017)', async () => {
    const plusTwo = await sendLivePacket({
      espId: ESP.stationA,
      time: 1234,
      competitor: CARD.competitor,
      groupId: '333-r1-g3',
      penalty: 2,
    });
    expect(plusTwo.pendingPenalty).toBe(2);

    const dnf = await sendLivePacket({
      espId: ESP.stationA,
      time: 1234,
      competitor: CARD.competitor,
      groupId: '333-r1-g3',
      penalty: -1,
    });
    expect(dnf.pendingPenalty).toBe(-1);
  });

  it('takes a retired station off live solving, even while it keeps sending', async () => {
    const removed = waitForEvent<{ espId: number }>(viewer, 'stationRemoved');

    // Station A has entered solves, so deleting it retires it
    await request(app.getHttpServer())
      .delete(`/device/${stationAId}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(204);
    expect(
      await db.device.findUnique({ where: { id: stationAId } }),
    ).toMatchObject({ retiredAt: expect.any(Date) });
    expect(await removed).toEqual({ espId: ESP.stationA });

    const packets = recordEvents<StationInfo>(viewer, 'currentTimeInfo');
    const ack = await station.request('CurrentTimeInfo', {
      espId: ESP.stationA,
      time: 400,
    });
    expect(ack).toMatchObject({ type: 'EmptyResp', data: { error: false } });
    const late = await connect();
    const stations = await joinLiveSolving(late);

    expect(stations.map((s) => s.espId)).not.toContain(ESP.stationA);
    expect(stations.map((s) => s.espId)).toContain(ESP.stationB);
    // Packets handled in order: one from station B arriving means station
    // A's was dropped, not still on its way
    await sendLivePacket({ espId: ESP.stationB, time: 500 });
    expect(packets.received.map((s) => s.espId)).not.toContain(ESP.stationA);
    packets.stop();
  });

  describe('stations waiting for a delegate (SPEC-017)', () => {
    type StationIncident = { deviceName: string; attemptId: string };
    let staff: Socket;
    let attemptId: string;

    beforeAll(async () => {
      staff = await connectSocketIo(url, adminToken);
      sockets.push(staff);
      const joined = waitForEvent<StationIncident[]>(staff, 'stationIncidents');
      staff.emit('joinIncidents');
      await joined;
      await waitForRoomMembership(gateway, 'incidents', staff);

      const result = await db.result.upsert({
        where: {
          personId_roundId: { personId: competitor.id, roundId: '333-r1' },
        },
        update: {},
        create: { personId: competitor.id, roundId: '333-r1', eventId: '333' },
      });
      ({ id: attemptId } = await db.attempt.create({
        data: {
          resultId: result.id,
          attemptNumber: 5,
          value: 1500,
          penalty: 0,
          status: AttemptStatus.UNRESOLVED,
          type: AttemptType.STANDARD_ATTEMPT,
          deviceId: stationAId,
        },
      }));
    });

    it('tells staff which station has one, and the public nothing', async () => {
      const publicView = recordEvents(viewer, 'stationIncidents');
      const listed = waitForEvent<StationIncident[]>(
        staff,
        'stationIncidents',
        (list) => list.some((i) => i.attemptId === attemptId),
      );

      // What the panel sends after any attempt change
      staff.emit('attemptUpdated');

      expect(await listed).toContainEqual(
        expect.objectContaining({
          deviceName: 'e2e-rt-live-station-a',
          attemptId,
        }),
      );
      publicView.stop();
      expect(publicView.received).toEqual([]);
    });

    it('takes the station off once the attempt is resolved', async () => {
      await db.attempt.update({
        where: { id: attemptId },
        data: { status: AttemptStatus.RESOLVED },
      });
      const cleared = waitForEvent<StationIncident[]>(
        staff,
        'stationIncidents',
        (list) => !list.some((i) => i.attemptId === attemptId),
      );

      staff.emit('attemptUpdated');

      await cleared;
    });
  });

  describe('public competition endpoints used by the live pages', () => {
    it('returns the competition without logging in, without secrets', async () => {
      const res = await request(app.getHttpServer())
        .get('/competition/public')
        .expect(200);

      expect(res.body).toMatchObject({
        id: expect.any(String),
        name: expect.any(String),
        wcif: expect.any(Object),
      });
      for (const secret of [
        'scoretakingToken',
        'cubingContestsToken',
        'fkmToken',
        'wifiPassword',
      ]) {
        expect(res.body).not.toHaveProperty(secret);
      }
    });

    it('returns the rooms with their current groups without logging in', async () => {
      const res = await request(app.getHttpServer())
        .get('/competition/public/rooms')
        .expect(200);

      expect(res.body).toContainEqual(
        expect.objectContaining({
          id: roomId,
          currentGroupIds: ['333-r1-g3', '333bf-r1-g2'],
        }),
      );
    });

    it('still serves the authenticated competition info to logged-in users', async () => {
      await request(app.getHttpServer())
        .get('/competition')
        .set('Authorization', `Bearer ${adminToken}`)
        .expect(200);
    });
  });
});
