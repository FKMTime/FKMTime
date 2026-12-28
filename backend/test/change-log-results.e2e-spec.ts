import { INestApplication } from '@nestjs/common';
import { DNS_VALUE } from 'src/constants';
import { DbService } from 'src/db/db.service';
import * as request from 'supertest';

import { found } from '../src/test-utils/found';
import { createTestApp } from './helpers/app.helper';
import { chainedLog } from './helpers/change-log.helper';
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

const ROUND = '333-r1';
const GROUP = `${ROUND}-g1`;
// Invented hardware id and RFID card numbers, unique to this spec
const ESP_ID = 786001;
const COMPETITOR_CARD = 7860001;
const JUDGE_CARD = 7860002;

interface ResultData {
  roundId: string;
  attempts: { id: string; number: number; value: number; penalty: number }[];
}

describe('Change log of results (e2e)', () => {
  let app: INestApplication;
  let db: DbService;
  let adminToken: string;
  let fixtures: StationFixtures;
  let stationServer: Awaited<ReturnType<typeof startStationSocketServer>>;
  let station: StationClient;
  let competitorId: string;
  let judgeId: string;
  const incidentIds: string[] = [];

  /** The last seq written so far, to read only what an action logs */
  const lastSeq = async () =>
    (
      await (
        await chainedLog(db)
      ).findFirst({
        orderBy: { seq: 'desc' },
        select: { seq: true },
      })
    )?.seq ?? 0n;

  const entriesSince = async (seq: bigint, entity: string, entityId: string) =>
    (await chainedLog(db)).findMany({
      where: { seq: { gt: seq }, entity, entityId },
      orderBy: { seq: 'asc' },
    });

  const enterSolve = (value: number, sessionId: string) =>
    station.request('EnterAttempt', {
      value,
      valueMs: value * 10,
      penalty: 0,
      inspectionTime: 8000,
      solvedAt: new Date().toISOString(),
      espId: ESP_ID,
      judgeId: JUDGE_CARD,
      competitorId: COMPETITOR_CARD,
      isDelegate: false,
      sessionId,
    });

  beforeAll(async () => {
    ({ app, db, adminToken } = await createTestApp());
    stationServer = await startStationSocketServer(app);
    fixtures = new StationFixtures(db, 'e2e-change-log-results');
    await fixtures.purgeLeftovers([COMPETITOR_CARD, JUDGE_CARD]);
    await fixtures.disableResultSubmission();

    const competition = found(
      await db.competition.findFirst(),
      'seeded competition',
    );
    const wcif = competition.wcif as unknown as WcifLike;
    const pick = seededPersonPicker(wcif);
    // Someone with no result in the round yet, so the station creates it
    const withResult = new Set(
      (
        await db.result.findMany({
          where: { roundId: ROUND, removedAt: undefined },
          select: { person: { select: { registrantId: true } } },
        })
      ).map((result) => result.person.registrantId),
    );
    const room = await fixtures.createRoom('room', [GROUP]);
    await fixtures.createDevice('station', ESP_ID, room.id);
    competitorId = (
      await fixtures.giveCard(
        pick(
          'in 333 with no result yet',
          (p: WcifPerson) =>
            p.registration.eventIds.includes('333') &&
            !withResult.has(p.registrantId),
        ),
        COMPETITOR_CARD,
      )
    ).id;
    judgeId = (
      await fixtures.giveCard(
        pick('judging', () => true),
        JUDGE_CARD,
      )
    ).id;
    station = await StationClient.connect(stationServer.path);
  }, 60000);

  afterAll(async () => {
    station?.close();
    stationServer?.destroyConnections();
    await db.noteworthyIncident.deleteMany({
      where: { id: { in: incidentIds } },
    });
    await fixtures?.cleanup();
    await app.close();
  }, 60000);

  it("logs a station's solve: the new result with its attempt, and who was there", async () => {
    const before = await lastSeq();

    const reply = await enterSolve(1234, 'e2e-change-log-results-1');

    expect(reply.data.status).toBe(200);
    const result = await db.result.findUniqueOrThrow({
      where: { personId_roundId: { personId: competitorId, roundId: ROUND } },
    });
    const logged = await entriesSince(before, 'result', result.id);
    expect(logged).toHaveLength(1);
    const data = logged[0].data as unknown as ResultData;
    expect(data.roundId).toBe(ROUND);
    expect(data.attempts.map((a) => [a.number, a.value])).toEqual([[1, 1234]]);

    const activities = await db.staffActivity.findMany({
      where: {
        groupId: GROUP,
        OR: [
          { personId: competitorId, role: 'COMPETITOR' },
          { personId: judgeId, role: 'JUDGE' },
        ],
      },
    });
    expect(activities).toHaveLength(2);
    for (const activity of activities) {
      const entries = await entriesSince(before, 'staffActivity', activity.id);
      expect(entries).toHaveLength(1);
      expect(entries[0].data).toMatchObject({
        personId: activity.personId,
        groupId: GROUP,
        status: 'present',
      });
    }
  });

  it('logs nothing for a resend of a solve it already has', async () => {
    const before = await lastSeq();

    const reply = await enterSolve(1234, 'e2e-change-log-results-1');

    expect(reply.data.status).toBe(409);
    const result = await db.result.findUniqueOrThrow({
      where: { personId_roundId: { personId: competitorId, roundId: ROUND } },
    });
    expect(await entriesSince(before, 'result', result.id)).toEqual([]);
  });

  it('logs the DNS attempts a delegate fills in', async () => {
    const result = await db.result.findUniqueOrThrow({
      where: { personId_roundId: { personId: competitorId, roundId: ROUND } },
    });
    const before = await lastSeq();

    await request(app.getHttpServer())
      .post(`/result/${result.id}/assign-dns`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({})
      .expect(200);

    const logged = await entriesSince(before, 'result', result.id);
    expect(logged).toHaveLength(1);
    const data = logged[0].data as unknown as ResultData;
    const saved = await db.attempt.findMany({
      where: { resultId: result.id },
      orderBy: { attemptNumber: 'asc' },
    });
    expect(saved.length).toBeGreaterThan(1);
    expect(data.attempts).toHaveLength(saved.length);
    for (const { id, attemptNumber, value } of saved) {
      expect(data.attempts).toContainEqual(
        expect.objectContaining({
          id,
          number: attemptNumber,
          value,
          penalty: attemptNumber === 1 ? 0 : DNS_VALUE,
        }),
      );
    }
  });

  it('logs a deleted result as gone, with what the deletion changed', async () => {
    const result = await db.result.findUniqueOrThrow({
      where: { personId_roundId: { personId: competitorId, roundId: ROUND } },
      include: { attempts: { orderBy: { attemptNumber: 'asc' } } },
    });
    const admin = await db.user.findFirstOrThrow({
      where: { username: 'admin' },
    });
    const incident = await db.noteworthyIncident.create({
      data: {
        title: 'e2e-change-log-results incident',
        attemptId: found(result.attempts[0], 'first attempt').id,
        createdById: admin.id,
      },
    });
    incidentIds.push(incident.id);
    const activity = await db.staffActivity.findFirstOrThrow({
      where: { personId: competitorId, groupId: GROUP, role: 'COMPETITOR' },
    });
    const before = await lastSeq();

    await request(app.getHttpServer())
      .delete(`/result/${result.id}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(204);

    const deleted = await entriesSince(before, 'result', result.id);
    expect(deleted).toHaveLength(1);
    expect(deleted[0].data).toBeNull();

    const incidentEntries = await entriesSince(
      before,
      'noteworthyIncident',
      incident.id,
    );
    expect(incidentEntries).toHaveLength(1);
    expect(incidentEntries[0].data).toMatchObject({
      attemptId: null,
      resultId: null,
    });

    // Absent if they were assigned to the group, gone if they walked in
    const kept = await db.staffActivity.findUnique({
      where: { id: activity.id },
    });
    const activityEntries = await entriesSince(
      before,
      'staffActivity',
      activity.id,
    );
    expect(activityEntries).toHaveLength(1);
    if (kept) {
      expect(activityEntries[0].data).toMatchObject({ status: 'absent' });
    } else {
      expect(activityEntries[0].data).toBeNull();
    }
  });
});
