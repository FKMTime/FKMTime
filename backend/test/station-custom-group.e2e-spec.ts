import { INestApplication } from '@nestjs/common';
import { sha512 } from 'js-sha512';
import { DbService } from 'src/db/db.service';
import { DeviceService } from 'src/device/device.service';
import { getTranslation } from 'src/translations/translations';
import * as request from 'supertest';
import { Competition as WCIF } from 'wcif-helpers';

import {
  DeviceType,
  Person,
  Role,
  StaffRole,
} from '../src/generated/prisma/client';
import { found } from '../src/test-utils/found';
import { createTestApp } from './helpers/app.helper';
import {
  seededPersonPicker,
  WcifLike,
  WcifPerson,
} from './helpers/seed.helper';
import { StationFixtures } from './helpers/station-fixtures.helper';
import {
  startStationSocketServer,
  StationClient,
} from './helpers/station-socket.helper';

/**
 * SPEC-007: a delegate points a station at a group, and it takes attempts
 * for that group while the rest of its room carries on.
 */

// Invented hardware ids, RFID card numbers and device token, unique to this spec
const ESP = {
  pointed: 772001,
  following: 772002,
  attendance: 772003,
  retired: 772004,
};
const CARD = {
  competitor: 7720010,
  other: 7720011,
  judge: 7720012,
};
const SCRAMBLING_TOKEN = 'e2e-custom-group-scrambling-token';
const PREFIX = 'e2e-custom-group';
const ROOM_GROUP = 'skewb-r1-g1';
const POINTED_ROUND = '333-r1';

let sessionCounter = 0;
const newSession = () => `${PREFIX}-session-${++sessionCounter}`;

describe('Stations running a different group (e2e)', () => {
  let app: INestApplication;
  let db: DbService;
  let fixtures: StationFixtures;
  let stationServer: Awaited<ReturnType<typeof startStationSocketServer>>;
  let station: StationClient;
  let delegateToken: string;
  let organizerToken: string;
  let pointedGroup: string;
  let defaultLocale: string;
  /** The language of replies to the other competitor and the judge */
  let readerLocale: string;

  let roomId: string;
  let pointedId: string;
  let followingId: string;
  let attendanceId: string;
  let retiredId: string;
  let scramblingDeviceId: string;
  let competitor: Person;
  /** The first solve at the pointed station, resent after it is pointed back */
  let pointedSessionId: string;
  let other: Person;
  let judge: Person;

  const server = () => app.getHttpServer();

  const setGroup = (
    deviceIds: string[],
    groupId: string | null,
    token = delegateToken,
  ) =>
    request(server())
      .put('/device/custom-group')
      .set('Authorization', `Bearer ${token}`)
      .send({ deviceIds, groupId });

  const attempt = (overrides: Record<string, unknown> = {}) => ({
    value: 1234,
    valueMs: 12345,
    penalty: 0,
    inspectionTime: 8000,
    solvedAt: new Date().toISOString(),
    espId: ESP.pointed,
    judgeId: CARD.judge,
    competitorId: CARD.competitor,
    isDelegate: false,
    sessionId: newSession(),
    ...overrides,
  });

  const attemptsOf = (personId: string, roundId: string) =>
    db.attempt.findMany({ where: { result: { personId, roundId } } });

  const scanCard = (espId: number, cardId: number) =>
    station.request('PersonInfo', {
      cardId: cardId.toString(),
      espId,
      isCompetitor: true,
    });

  beforeAll(async () => {
    ({ app, db } = await createTestApp());
    stationServer = await startStationSocketServer(app);
    fixtures = new StationFixtures(db, PREFIX);
    await fixtures.purgeLeftovers(Object.values(CARD));
    await db.scramblingDevice.deleteMany({
      where: { name: { startsWith: `${PREFIX}-` } },
    });
    await fixtures.disableResultSubmission();
    const competition = found(
      await db.competition.findFirst(),
      'seeded competition',
    );
    defaultLocale = found(
      competition.defaultLocale,
      'competition default locale',
    );
    const wcif = competition.wcif as unknown as WCIF;
    const groups = wcif.schedule.venues
      .flatMap((venue) => venue.rooms)
      .flatMap((room) => room.activities)
      .filter((activity) => activity.activityCode === POINTED_ROUND)
      .flatMap((round) => round.childActivities ?? []);
    const starts = groups.map((group) => Date.parse(group.startTime));
    expect(new Set(starts).size).toBeGreaterThan(1);
    pointedGroup = groups[starts.lastIndexOf(Math.max(...starts))].activityCode;

    const room = await fixtures.createRoom('room', [ROOM_GROUP]);
    roomId = room.id;
    pointedId = (await fixtures.createDevice('pointed', ESP.pointed, roomId))
      .id;
    followingId = (
      await fixtures.createDevice('following', ESP.following, roomId)
    ).id;
    attendanceId = (
      await fixtures.createDevice(
        'attendance',
        ESP.attendance,
        roomId,
        DeviceType.ATTENDANCE_SCRAMBLER,
      )
    ).id;
    retiredId = (await fixtures.createDevice('retired', ESP.retired, roomId))
      .id;
    await db.device.update({
      where: { id: retiredId },
      data: { retiredAt: new Date() },
    });
    scramblingDeviceId = (
      await db.scramblingDevice.create({
        data: {
          name: `${PREFIX}-scrambling`,
          encryptedToken: sha512(SCRAMBLING_TOKEN),
          room: { connect: { id: roomId } },
        },
      })
    ).id;

    const pick = seededPersonPicker(competition.wcif as unknown as WcifLike);
    const inBoth = (p: WcifPerson) =>
      ['333', 'skewb'].every((id) => p.registration.eventIds.includes(id));
    competitor = await fixtures.giveCard(
      pick('in 333 and skewb', inBoth),
      CARD.competitor,
    );
    // From the host country, like the judge, so replies are in their language
    const fromHost = (p: WcifPerson) =>
      p.countryIso2 === competition.countryIso2;
    other = await fixtures.giveCard(
      pick(
        'in 333 and skewb, from the host country',
        (p) => inBoth(p) && fromHost(p),
      ),
      CARD.other,
    );
    judge = await fixtures.giveCard(
      pick('from the host country', fromHost),
      CARD.judge,
    );
    readerLocale = found(
      competition.countryIso2,
      'competition country',
    ).toLowerCase();

    delegateToken = await fixtures.createUserToken(app, 'delegate', [
      Role.DELEGATE,
    ]);
    organizerToken = await fixtures.createUserToken(app, 'organizer', [
      Role.ORGANIZER,
    ]);

    station = await StationClient.connect(stationServer.path);
  }, 30000);

  afterAll(async () => {
    station?.close();
    stationServer?.destroyConnections();
    if (scramblingDeviceId) {
      await db.scramblingDevice.delete({ where: { id: scramblingDeviceId } });
    }
    await fixtures?.cleanup();
    await app.close();
  }, 30000);

  describe('PUT /device/custom-group', () => {
    it('is for delegates only', async () => {
      await setGroup([pointedId], pointedGroup, organizerToken).expect(403);
    });

    it('refuses a group the competition does not have', async () => {
      await setGroup([pointedId], '333-r1-g99').expect(400);
      await setGroup([pointedId], '333-r9-g1').expect(400);
    });

    it('refuses a round id without a group', async () => {
      await setGroup([pointedId], POINTED_ROUND).expect(400);
    });

    it('refuses anything but stations in use, changing nothing', async () => {
      await setGroup([pointedId, attendanceId], pointedGroup).expect(400);
      await setGroup([pointedId, retiredId], pointedGroup).expect(400);

      const pointed = found(
        await db.device.findUnique({ where: { id: pointedId } }),
        'pointed station',
      );
      expect(pointed.customGroupId).toBeNull();
    });

    it('points a station at a group and lists it', async () => {
      const res = await setGroup([pointedId], pointedGroup).expect(200);

      expect(res.body).toEqual({ updated: 1 });
      const devices = await request(server())
        .get('/device')
        .set('Authorization', `Bearer ${delegateToken}`)
        .query({ roomId })
        .expect(200);
      const pointed = devices.body.find((d: any) => d.id === pointedId);
      expect(pointed).toMatchObject({
        customGroupId: pointedGroup,
        customRoundSetAt: expect.any(String),
      });
      expect(
        devices.body.find((d: any) => d.id === followingId).customGroupId,
      ).toBeNull();
    });
  });

  describe('a pointed station', () => {
    it('offers only its group at the card scan', async () => {
      const res = await scanCard(ESP.pointed, CARD.competitor);

      expect(res.type).toBe('PersonInfoResp');
      expect(res.data.possibleGroups.map((g: any) => g.groupId)).toEqual([
        pointedGroup,
      ]);
    });

    it('files the attempt in its round, while the room keeps its own', async () => {
      const pointedAttempt = attempt({ groupId: pointedGroup });
      pointedSessionId = pointedAttempt.sessionId;
      const pointedRes = await station.request('EnterAttempt', pointedAttempt);
      const roomRes = await station.request(
        'EnterAttempt',
        attempt({ espId: ESP.following, groupId: ROOM_GROUP }),
      );

      expect(pointedRes.data).toMatchObject({ status: 200, error: false });
      expect(roomRes.data).toMatchObject({ status: 200, error: false });
      expect(await attemptsOf(competitor.id, POINTED_ROUND)).toHaveLength(1);
      expect(await attemptsOf(competitor.id, 'skewb-r1')).toHaveLength(1);
    });

    it('marks the competitor and the judge present in its group', async () => {
      const presence = (personId: string, role: StaffRole) =>
        db.staffActivity.findUnique({
          where: {
            personId_groupId_role: { personId, groupId: pointedGroup, role },
          },
        });

      expect(await presence(competitor.id, StaffRole.COMPETITOR)).toMatchObject(
        { deviceId: pointedId },
      );
      expect(await presence(judge.id, StaffRole.JUDGE)).toMatchObject({
        deviceId: pointedId,
      });
    });

    it('files a solve sent without a group in its round', async () => {
      const res = await station.request(
        'EnterAttempt',
        attempt({ competitorId: CARD.other }),
      );

      expect(res.data).toMatchObject({ status: 200, error: false });
      expect(await attemptsOf(other.id, POINTED_ROUND)).toHaveLength(1);
    });

    it("refuses a solve started in the room's round and keeps the time", async () => {
      const res = await station.request(
        'EnterAttempt',
        attempt({ competitorId: CARD.other, groupId: ROOM_GROUP }),
      );

      expect(res.data).toMatchObject({
        message: getTranslation('stationRoundChanged', readerLocale),
        status: 409,
        error: true,
        shouldResetTime: false,
      });
      expect(await attemptsOf(other.id, 'skewb-r1')).toHaveLength(0);
    });

    it('lets the scrambling device in its room scramble for its round', async () => {
      const res = await request(server())
        .get('/scrambling/room')
        .set('Authorization', `Token ${SCRAMBLING_TOKEN}`)
        .expect(200);

      expect(res.body).toMatchObject({
        id: roomId,
        currentGroupIds: [ROOM_GROUP],
        stationRounds: [
          { roundId: POINTED_ROUND, stationNames: [`${PREFIX}-pointed`] },
        ],
      });
    });
  });

  describe('back to the room', () => {
    it("clears the group, so the station takes the room's groups again", async () => {
      await setGroup([pointedId], null).expect(200);

      const pointed = await db.device.findUnique({ where: { id: pointedId } });
      expect(pointed).toMatchObject({
        customGroupId: null,
        customRoundSetAt: null,
        customRoundSetById: null,
      });
      const scan = await scanCard(ESP.pointed, CARD.other);
      expect(scan.data.possibleGroups.map((g: any) => g.groupId)).toEqual([
        ROOM_GROUP,
      ]);
    });

    it('refuses a solve started while it was pointed', async () => {
      const res = await station.request(
        'EnterAttempt',
        attempt({
          competitorId: CARD.other,
          groupId: pointedGroup,
        }),
      );

      expect(res.data).toMatchObject({ status: 409, shouldResetTime: false });
      expect(await attemptsOf(other.id, POINTED_ROUND)).toHaveLength(1);
    });

    it('answers a solve resent after a lost reply as already entered', async () => {
      const res = await station.request(
        'EnterAttempt',
        attempt({
          sessionId: pointedSessionId,
          groupId: pointedGroup,
        }),
      );

      expect(res.data).toMatchObject({
        message: getTranslation('attemptAlreadyEntered', defaultLocale),
        status: 409,
        shouldResetTime: true,
      });
      expect(await attemptsOf(competitor.id, POINTED_ROUND)).toHaveLength(1);
    });

    it("still files a solve from the room's previous group of the same round", async () => {
      const res = await station.request(
        'EnterAttempt',
        attempt({ competitorId: CARD.other, groupId: 'skewb-r1-g9' }),
      );

      expect(res.data).toMatchObject({ status: 200, error: false });
      expect(await attemptsOf(other.id, 'skewb-r1')).toHaveLength(1);
    });
  });

  describe('a station pointed at a round before the upgrade', () => {
    it("moves to the round's last group at boot", async () => {
      await db.device.update({
        where: { id: followingId },
        data: { customRoundId: POINTED_ROUND, customGroupId: null },
      });

      await app.get(DeviceService).onModuleInit();

      const moved = await db.device.findUnique({ where: { id: followingId } });
      expect(moved).toMatchObject({
        customRoundId: null,
        customGroupId: pointedGroup,
      });
      await setGroup([followingId], null).expect(200);
    });
  });
});
