import { INestApplication } from '@nestjs/common';
import { KeyObject, randomBytes, randomUUID, sign } from 'crypto';
import { DbService } from 'src/db/db.service';
import { tapMessage } from 'src/phone-key/phoneKey';
import { getTranslation } from 'src/translations/translations';
import * as request from 'supertest';

import {
  AttemptStatus,
  AttemptType,
  DeviceType,
  Person,
  StaffActivityStatus,
  StaffRole,
} from '../src/generated/prisma/client';
import { found } from '../src/test-utils/found';
import { createTestApp } from './helpers/app.helper';
import { newPhone } from './helpers/fake-cloud.helper';
import { seededPersonPicker, WcifLike } from './helpers/seed.helper';
import { StationFixtures } from './helpers/station-fixtures.helper';
import {
  startStationSocketServer,
  StationClient,
} from './helpers/station-socket.helper';

// Invented hardware ids and RFID card numbers, unique to this spec
const ESP = { station: 784001, other: 784002, attendance: 784003 };
const CARD = { competitor: 7840010, runner: 7840011 };

type Phone = ReturnType<typeof newPhone>;

const proof = (phone: Phone, espId: number, nonce = randomBytes(16)) => ({
  publicKey: phone.compressed.toString('hex'),
  nonce: nonce.toString('hex'),
  signature: sign('sha256', tapMessage(espId, nonce), {
    key: phone.privateKey as KeyObject,
    dsaEncoding: 'ieee-p1363',
  }).toString('hex'),
});

describe('Phone taps (e2e)', () => {
  let app: INestApplication;
  let db: DbService;
  let adminToken: string;
  let fixtures: StationFixtures;
  let stationServer: Awaited<ReturnType<typeof startStationSocketServer>>;
  let station: StationClient;
  let defaultLocale: string;
  let competitor: Person;
  let runner: Person;
  let phone: Phone;
  let runnerPhone: Phone;
  let stationId: string;
  const phoneKeyIds: string[] = [];

  const linkPhone = async (person: Person, linked: Phone) => {
    const row = await db.phoneKey.create({
      data: {
        personId: person.id,
        cardId: linked.key.phoneId,
        publicKey: new Uint8Array(linked.compressed),
        source: 'cloud',
      },
    });
    phoneKeyIds.push(row.id);
    return row;
  };

  const errorWith = (key: string, status: number) =>
    expect.objectContaining({
      type: 'Error',
      error: true,
      data: expect.objectContaining({
        message: getTranslation(key, defaultLocale),
        status,
        error: true,
      }),
    });

  beforeAll(async () => {
    ({ app, db, adminToken } = await createTestApp());
    stationServer = await startStationSocketServer(app);
    fixtures = new StationFixtures(db, 'e2e-phone-taps');
    await fixtures.purgeLeftovers(Object.values(CARD));
    await fixtures.disableResultSubmission();
    const competition = found(
      await db.competition.findFirst(),
      'seeded competition',
    );
    defaultLocale = found(competition.defaultLocale, 'default locale');

    const room = await fixtures.createRoom('room', ['333-r1-g1']);
    stationId = (await fixtures.createDevice('station', ESP.station, room.id))
      .id;
    await fixtures.createDevice('other', ESP.other, room.id);
    await fixtures.createDevice(
      'attendance',
      ESP.attendance,
      room.id,
      DeviceType.ATTENDANCE_RUNNER,
    );
    const pick = seededPersonPicker(competition.wcif as unknown as WcifLike);
    const in333 = (p: WcifLike['persons'][number]) =>
      p.registration.eventIds.includes('333');
    competitor = await fixtures.giveCard(
      pick('in 333', in333),
      CARD.competitor,
    );
    runner = await fixtures.giveCard(pick('in 333', in333), CARD.runner);

    phone = newPhone(1);
    runnerPhone = newPhone(2);
    await linkPhone(competitor, phone);
    await linkPhone(runner, runnerPhone);

    station = await StationClient.connect(stationServer.path);
  }, 30000);

  afterAll(async () => {
    station?.close();
    await db.phoneKey.deleteMany({
      where: {
        OR: [
          { id: { in: phoneKeyIds } },
          { personId: { in: [competitor?.id, runner?.id] }, source: 'tester' },
        ],
      },
    });
    stationServer?.destroyConnections();
    await fixtures?.cleanup();
    await app.close();
  }, 30000);

  it('finds the competitor a linked phone belongs to and records its use', async () => {
    const res = await station.request('PersonInfo', {
      cardId: phone.key.phoneId,
      espId: ESP.station,
      isCompetitor: true,
      phone: proof(phone, ESP.station),
    });

    expect(res.type).toBe('PersonInfoResp');
    expect(res.data).toMatchObject({ id: competitor.id });
    expect(res.data.possibleGroups).toEqual([
      expect.objectContaining({ groupId: '333-r1-g1' }),
    ]);
    const row = await db.phoneKey.findUniqueOrThrow({
      where: { cardId: phone.key.phoneId },
    });
    expect(row.lastUsedAt).not.toBeNull();
  });

  it('reads a phone id sent as a JSON number to its last digit', async () => {
    const tag = 9000;
    const data = JSON.stringify({
      cardId: 'PHONE_ID',
      espId: ESP.station,
      isCompetitor: true,
      phone: proof(phone, ESP.station),
    }).replace('"PHONE_ID"', phone.key.phoneId);
    station.sendRaw(`{"type":"PersonInfo","tag":${tag},"data":${data}}`);

    const res = await station.waitFor((m) => m.tag === tag);
    expect(res.type).toBe('PersonInfoResp');
    expect(res.data).toMatchObject({ id: competitor.id });
  });

  it('refuses a phone id sent without a proof', async () => {
    const res = await station.request('PersonInfo', {
      cardId: phone.key.phoneId,
      espId: ESP.station,
      isCompetitor: true,
    });

    expect(res).toEqual(errorWith('phoneTapFailed', 401));
  });

  it('refuses a proof the phone signed for another station', async () => {
    const res = await station.request('PersonInfo', {
      cardId: phone.key.phoneId,
      espId: ESP.station,
      isCompetitor: true,
      phone: proof(phone, ESP.other),
    });

    expect(res).toEqual(errorWith('phoneTapFailed', 401));
  });

  it('refuses a proof sent a second time', async () => {
    const replayed = proof(phone, ESP.station);
    const tap = {
      cardId: phone.key.phoneId,
      espId: ESP.station,
      isCompetitor: true,
      phone: replayed,
    };

    expect((await station.request('PersonInfo', tap)).type).toBe(
      'PersonInfoResp',
    );
    expect(await station.request('PersonInfo', tap)).toEqual(
      errorWith('phoneTapFailed', 401),
    );
  });

  it("says a phone isn't linked when its signature is valid but nobody has it", async () => {
    const stranger = newPhone(3);

    const res = await station.request('PersonInfo', {
      cardId: stranger.key.phoneId,
      espId: ESP.station,
      isCompetitor: true,
      phone: proof(stranger, ESP.station),
    });

    expect(res).toEqual(errorWith('phoneNotLinked', 404));
  });

  it('still takes a card tap with no proof', async () => {
    const res = await station.request('PersonInfo', {
      cardId: CARD.competitor.toString(),
      espId: ESP.station,
      isCompetitor: true,
    });

    expect(res.type).toBe('PersonInfoResp');
    expect(res.data).toMatchObject({ id: competitor.id });
  });

  it('marks attendance with a phone tap', async () => {
    const res = await station.request('CreateAttendance', {
      cardId: runnerPhone.key.phoneId,
      espId: ESP.attendance,
      phone: proof(runnerPhone, ESP.attendance),
    });

    expect(res.type).toBe('CreateAttendanceResp');
    const activity = found(
      await db.staffActivity.findUnique({
        where: {
          personId_groupId_role: {
            personId: runner.id,
            groupId: '333-r1-g1',
            role: StaffRole.RUNNER,
          },
        },
      }),
      'staff activity',
    );
    expect(activity.status).toBe(StaffActivityStatus.PRESENT);
  });

  it('refuses attendance for a phone id without a proof', async () => {
    const res = await station.request('CreateAttendance', {
      cardId: runnerPhone.key.phoneId,
      espId: ESP.attendance,
    });

    expect(res).toEqual(errorWith('phoneTapFailed', 401));
  });

  it("confirms a resolved incident with the judge's phone, not the competitor's", async () => {
    const result = await db.result.upsert({
      where: {
        personId_roundId: { personId: competitor.id, roundId: '333-r1' },
      },
      update: {},
      create: { personId: competitor.id, roundId: '333-r1', eventId: '333' },
    });
    const sessionId = randomUUID();
    const incident = await db.attempt.create({
      data: {
        resultId: result.id,
        attemptNumber: 99,
        value: 1234,
        penalty: 2,
        status: AttemptStatus.RESOLVED,
        type: AttemptType.STANDARD_ATTEMPT,
        sessionId,
        deviceId: stationId,
      },
    });

    const confirmWith = (judgePhone: Phone) =>
      station.request('EnterAttempt', {
        value: 1234,
        valueMs: 12345,
        penalty: 0,
        inspectionTime: 8000,
        solvedAt: new Date().toISOString(),
        espId: ESP.station,
        competitorId: CARD.competitor.toString(),
        judgeId: judgePhone.key.phoneId,
        isDelegate: false,
        sessionId,
      });

    expect(await confirmWith(phone)).toEqual(
      errorWith('judgeIsCompetitor', 400),
    );
    expect(
      await db.attempt.findUniqueOrThrow({ where: { id: incident.id } }),
    ).toMatchObject({ judgeId: null });

    const res = await confirmWith(runnerPhone);
    expect(res).toMatchObject({
      type: 'EnterAttemptResp',
      data: {
        message: getTranslation('attemptEnteredAfterIncident', defaultLocale),
        error: false,
      },
    });
    const confirmed = await db.attempt.findUniqueOrThrow({
      where: { id: incident.id },
    });
    expect(confirmed.judgeId).toBe(runner.id);
  });

  describe('station tester', () => {
    const previousEnv = process.env.NODE_ENV;
    beforeAll(() => {
      process.env.NODE_ENV = 'development';
    });
    afterAll(() => {
      process.env.NODE_ENV = previousEnv;
    });

    it('links a phone it plays to a person, which then taps like a linked phone', async () => {
      const played = newPhone(4);
      const { body } = await request(app.getHttpServer())
        .post('/station-tester/phone')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          personId: competitor.id,
          publicKey: played.compressed.toString('hex'),
        })
        .expect(200);
      expect(body).toEqual({ cardId: played.key.phoneId });

      const res = await station.request('PersonInfo', {
        cardId: played.key.phoneId,
        espId: ESP.station,
        isCompetitor: true,
        phone: proof(played, ESP.station),
      });
      expect(res.type).toBe('PersonInfoResp');
      expect(res.data).toMatchObject({ id: competitor.id });
    });

    it('refuses a key that is not a point on the curve', async () => {
      await request(app.getHttpServer())
        .post('/station-tester/phone')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          personId: competitor.id,
          publicKey: '02' + '00'.repeat(31) + '01',
        })
        .expect(400);
    });
  });
});
