import { INestApplication } from '@nestjs/common';
import { DbService } from 'src/db/db.service';
import * as request from 'supertest';

import {
  AttemptStatus,
  Competition,
  Role,
  Room,
} from '../src/generated/prisma/client';
import { found } from '../src/test-utils/found';
import { createTestApp } from './helpers/app.helper';
import { listenOnLoopback } from './helpers/loopback.helper';
import {
  createUserWithRoles,
  deleteSetupUsers,
  TestUser,
} from './helpers/setup-roles.helper';

const SUFFIX = 'competition-setup';
const FAKE_ID = '00000000-0000-4000-8000-000000000000';

interface WcifActivity {
  id: number;
  activityCode: string;
  startTime: string;
  endTime: string;
  childActivities?: WcifActivity[];
}
interface WcifLike {
  persons: {
    registrantId: number;
    assignments: { activityId: number; assignmentCode: string }[];
  }[];
  schedule: {
    startDate: string;
    venues: { rooms: { activities: WcifActivity[] }[] }[];
  };
}

/** Registrant ids assigned to compete in a group, read straight from the WCIF */
const competitorsOfGroup = (wcif: WcifLike, groupId: string) => {
  const ids = new Set<number>();
  const visit = (a: WcifActivity) => {
    if (a.activityCode === groupId) ids.add(a.id);
    a.childActivities?.forEach(visit);
  };
  wcif.schedule.venues.forEach((v) =>
    v.rooms.forEach((r) => r.activities.forEach(visit)),
  );
  return wcif.persons
    .filter((p) =>
      p.assignments.some(
        (a) => a.assignmentCode === 'competitor' && ids.has(a.activityId),
      ),
    )
    .map((p) => p.registrantId);
};

/**
 * "YYYY-MM-DD" of a day of the competition, counting from 1; the seed moves
 * the competition to the day it runs, so dates come from the seeded WCIF
 */
const competitionDay = (wcif: WcifLike, day: number) => {
  const date = new Date(`${wcif.schedule.startDate}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + day - 1);
  return date.toISOString().slice(0, 10);
};

const findActivity = (wcif: WcifLike, activityCode: string) =>
  found(
    wcif.schedule.venues
      .flatMap((v) => v.rooms)
      .flatMap((r) => r.activities)
      .find((a) => a.activityCode === activityCode),
    `activity ${activityCode}`,
  );

const minutesAfter = (time: string, minutes: number) =>
  new Date(new Date(time).getTime() + minutes * 60_000);

describe('Competition setup (e2e)', () => {
  let app: INestApplication;
  let db: DbService;
  let organizer: TestUser;
  let competition: Competition;
  let mainHall: Room;
  let sideHall: Room;

  const server = () => app.getHttpServer();
  const asOrganizer = (req: request.Test) =>
    req.set('Authorization', `Bearer ${organizer.token}`);
  const setGroups = (room: Room, currentGroupIds: string[]) =>
    db.room.update({ where: { id: room.id }, data: { currentGroupIds } });

  beforeAll(async () => {
    ({ app, db } = await createTestApp());
    await listenOnLoopback(app);
    await deleteSetupUsers(db, SUFFIX);
    organizer = await createUserWithRoles(app, db, `organizer-${SUFFIX}`, [
      Role.ORGANIZER,
    ]);
    competition = found(await db.competition.findFirst(), 'competition');
    mainHall = found(
      await db.room.findFirst({ where: { name: 'Main Hall' } }),
      'Main Hall',
    );
    sideHall = found(
      await db.room.findFirst({ where: { name: 'Side Hall' } }),
      'Side Hall',
    );
  }, 30000);

  afterAll(async () => {
    await db.competition.update({
      where: { id: competition.id },
      data: {
        scoretakingToken: competition.scoretakingToken,
        scoretakingTokenUpdatedAt: competition.scoretakingTokenUpdatedAt,
        cubingContestsToken: competition.cubingContestsToken,
        sendingResultsFrequency: competition.sendingResultsFrequency,
        shouldChangeGroupsAutomatically:
          competition.shouldChangeGroupsAutomatically,
        useFkmTimeDevices: competition.useFkmTimeDevices,
        shouldUpdateDevices: competition.shouldUpdateDevices,
        wifiSsid: competition.wifiSsid,
        wifiPassword: competition.wifiPassword,
        mdns: competition.mdns,
        wsUrl: competition.wsUrl,
        defaultLocale: competition.defaultLocale,
        secureRfid: competition.secureRfid,
        soundEnabled: competition.soundEnabled,
      },
    });
    await setGroups(mainHall, mainHall.currentGroupIds);
    await setGroups(sideHall, sideHall.currentGroupIds);
    await deleteSetupUsers(db, SUFFIX);
    await app.close();
  }, 30000);

  describe('public endpoints', () => {
    it('GET /competition/login-info exposes only what the login page needs', async () => {
      const res = await request(server())
        .get('/competition/login-info')
        .expect(200);

      expect(res.body).toEqual({
        id: competition.id,
        name: competition.name,
        wcaId: competition.wcaId,
        countryIso2: competition.countryIso2,
        useFkmTimeDevices: competition.useFkmTimeDevices,
      });
    });

    it('GET /competition/public returns the WCIF but no secrets', async () => {
      const res = await request(server())
        .get('/competition/public')
        .expect(200);

      expect(res.body).toEqual({
        id: competition.id,
        name: competition.name,
        wcaId: competition.wcaId,
        countryIso2: competition.countryIso2,
        useFkmTimeDevices: competition.useFkmTimeDevices,
        soundEnabled: competition.soundEnabled,
        wcif: expect.objectContaining({ id: competition.wcaId }),
      });
    });

    it('GET /competition/public/rooms lists all rooms', async () => {
      const res = await request(server())
        .get('/competition/public/rooms')
        .expect(200);

      expect(res.body.map((r: Room) => r.name).sort()).toEqual([
        'Main Hall',
        'Side Hall',
      ]);
    });

    it('GET /competition returns the same info for a logged-in user', async () => {
      const res = await asOrganizer(
        request(server()).get('/competition'),
      ).expect(200);

      expect(res.body).toMatchObject({
        id: competition.id,
        wcaId: competition.wcaId,
      });
      expect(res.body).not.toHaveProperty('scoretakingToken');
    });
  });

  describe('GET /competition/rounds', () => {
    it('lists every round of the WCIF with format, limits and next-round rules', async () => {
      const res = await asOrganizer(
        request(server()).get('/competition/rounds'),
      ).expect(200);

      const wcif = competition.wcif as unknown as {
        events: { id: string; rounds: { id: string }[] }[];
      };
      expect(res.body.map((r: { id: string }) => r.id)).toEqual(
        wcif.events.flatMap((e) => e.rounds.map((r) => r.id)),
      );
      const r2 = found(
        wcif.events.find((e) => e.id === '333'),
        'event 333',
      ).rounds.find((r) => r.id === '333-r2') as {
        participationRuleset?: unknown;
      };
      expect(res.body[0]).toEqual({
        id: '333-r1',
        number: '1',
        name: '3x3x3 Cube - Round 1',
        eventId: '333',
        format: 'a',
        timeLimit: { centiseconds: 60000, cumulativeRoundIds: [] },
        cutoff: null,
        linkedRounds: null,
        nextRoundParticipationRuleset: r2.participationRuleset,
      });
      const sixes = res.body.find((r: { id: string }) => r.id === '666-r1');
      expect(sixes).toMatchObject({
        name: '6x6x6 Cube - Round 1',
        format: 'm',
        cutoff: { numberOfAttempts: 1 },
      });
      expect(sixes.nextRoundParticipationRuleset).toBeUndefined();
    });
  });

  describe('competition settings', () => {
    it('GET /competition/settings returns the full record with HIL state', async () => {
      const res = await asOrganizer(
        request(server()).get('/competition/settings'),
      ).expect(200);

      expect(res.body).toMatchObject({
        id: competition.id,
        scoretakingToken: competition.scoretakingToken,
        wifiSsid: competition.wifiSsid,
        fkmToken: competition.fkmToken,
        hilTesting: false,
      });
    });

    it('PUT /competition/settings/:id updates settings and stamps a new scoretaking token', async () => {
      const before = found(await db.competition.findFirst(), 'competition');

      const res = await asOrganizer(
        request(server()).put(`/competition/settings/${competition.id}`),
      )
        .send({
          scoretakingToken: 'e2e-new-scoretaking-token',
          cubingContestsToken: 'e2e-contests-token',
          sendingResultsFrequency: 'NEVER',
          shouldChangeGroupsAutomatically: true,
          useFkmTimeDevices: false,
        })
        .expect(200);

      expect(res.body).toMatchObject({
        id: competition.id,
        scoretakingToken: 'e2e-new-scoretaking-token',
        sendingResultsFrequency: 'NEVER',
      });
      const after = found(await db.competition.findFirst(), 'competition');
      expect(after).toMatchObject({
        scoretakingToken: 'e2e-new-scoretaking-token',
        cubingContestsToken: 'e2e-contests-token',
        sendingResultsFrequency: 'NEVER',
        shouldChangeGroupsAutomatically: true,
        useFkmTimeDevices: false,
      });
      expect(
        found(after.scoretakingTokenUpdatedAt, 'new token timestamp').getTime(),
      ).toBeGreaterThan(
        found(
          before.scoretakingTokenUpdatedAt,
          'old token timestamp',
        ).getTime(),
      );
    });

    it('removes the CubingContests token when it is sent empty', async () => {
      await asOrganizer(
        request(server()).put(`/competition/settings/${competition.id}`),
      )
        .send({
          scoretakingToken: 'e2e-new-scoretaking-token',
          cubingContestsToken: '',
          sendingResultsFrequency: 'NEVER',
          shouldChangeGroupsAutomatically: true,
          useFkmTimeDevices: false,
        })
        .expect(200);

      const after = found(await db.competition.findFirst(), 'competition');
      expect(after.cubingContestsToken).toBe('');
    });

    it('keeps the token timestamp when the token does not change', async () => {
      const before = found(await db.competition.findFirst(), 'competition');

      await asOrganizer(
        request(server()).put(`/competition/settings/${competition.id}`),
      )
        .send({
          scoretakingToken: 'e2e-new-scoretaking-token',
          sendingResultsFrequency: 'AFTER_SOLVE',
          shouldChangeGroupsAutomatically: false,
          useFkmTimeDevices: true,
        })
        .expect(200);

      const after = found(await db.competition.findFirst(), 'competition');
      expect(after.scoretakingTokenUpdatedAt).toEqual(
        before.scoretakingTokenUpdatedAt,
      );
      expect(after.sendingResultsFrequency).toBe('AFTER_SOLVE');
    });

    it('saves the results frequency without a scoretaking token', async () => {
      // Integrated Live Results hides the token field, so it comes empty
      await asOrganizer(
        request(server()).put(`/competition/settings/${competition.id}`),
      )
        .send({
          scoretakingToken: '',
          sendingResultsFrequency: 'NEVER',
          shouldChangeGroupsAutomatically: false,
          useFkmTimeDevices: true,
        })
        .expect(200);

      const after = found(await db.competition.findFirst(), 'competition');
      expect(after.sendingResultsFrequency).toBe('NEVER');
      expect(after.scoretakingToken).toBe('');
    });

    it.each([
      [
        'an unknown results frequency',
        {
          scoretakingToken: 'x',
          sendingResultsFrequency: 'HOURLY',
          shouldChangeGroupsAutomatically: false,
          useFkmTimeDevices: true,
        },
      ],
      [
        'a missing boolean flag',
        { scoretakingToken: 'x', sendingResultsFrequency: 'NEVER' },
      ],
    ])('PUT /competition/settings/:id rejects %s', async (_, body) => {
      await asOrganizer(
        request(server()).put(`/competition/settings/${competition.id}`),
      )
        .send(body)
        .expect(400);
    });

    it('GET /competition/settings/:id/devices returns the device setup fields only', async () => {
      const res = await asOrganizer(
        request(server()).get(
          `/competition/settings/${competition.id}/devices`,
        ),
      ).expect(200);

      expect(res.body).toEqual({
        id: competition.id,
        wifiSsid: competition.wifiSsid,
        wifiPassword: competition.wifiPassword,
        mdns: competition.mdns,
        wsUrl: competition.wsUrl,
      });
    });

    it('PUT /competition/settings/:id/devices updates device settings', async () => {
      const res = await asOrganizer(
        request(server()).put(
          `/competition/settings/${competition.id}/devices`,
        ),
      )
        .send({
          shouldUpdateDevices: false,
          wifiSsid: 'e2e-ssid',
          wifiPassword: 'e2e-wifi-password',
          mdns: false,
          wsUrl: 'ws://192.0.2.10:5000',
          defaultLocale: 'pl',
          hilTesting: false,
          secureRfid: true,
          soundEnabled: false,
        })
        .expect(200);

      expect(res.body).toEqual({ message: 'Devices settings updated' });
      expect(await db.competition.findFirst()).toMatchObject({
        shouldUpdateDevices: false,
        wifiSsid: 'e2e-ssid',
        wifiPassword: 'e2e-wifi-password',
        mdns: false,
        wsUrl: 'ws://192.0.2.10:5000',
        defaultLocale: 'pl',
        secureRfid: true,
        soundEnabled: false,
      });
      const settings = await asOrganizer(
        request(server()).get('/competition/settings'),
      ).expect(200);
      expect(settings.body.hilTesting).toBe(false);
    });

    it('PUT /competition/settings/:id/devices rejects missing flags', async () => {
      await asOrganizer(
        request(server()).put(
          `/competition/settings/${competition.id}/devices`,
        ),
      )
        .send({ wifiSsid: 'only-ssid' })
        .expect(400);
    });

    it('GET /competition/available-locales lists the bundled translations', async () => {
      const res = await asOrganizer(
        request(server()).get('/competition/available-locales'),
      ).expect(200);

      expect(res.body).toEqual(
        expect.arrayContaining([
          { locale: 'en', localeName: 'en' },
          { locale: 'pl', localeName: 'pl' },
        ]),
      );
    });
  });

  describe('PUT /competition/rooms', () => {
    it('sets the current groups of each room', async () => {
      const res = await asOrganizer(request(server()).put('/competition/rooms'))
        .send({
          rooms: [
            { id: mainHall.id, currentGroupIds: ['333-r1-g1', '222-r1-g1'] },
            { id: sideHall.id, currentGroupIds: ['333-r1-g2'] },
          ],
        })
        .expect(200);

      expect(res.body).toEqual({ message: 'Rooms updated' });
      const rooms = await db.room.findMany({
        where: { id: { in: [mainHall.id, sideHall.id] } },
      });
      expect(
        Object.fromEntries(rooms.map((r) => [r.name, r.currentGroupIds])),
      ).toEqual({
        'Main Hall': ['333-r1-g1', '222-r1-g1'],
        'Side Hall': ['333-r1-g2'],
      });
    });

    it('rejects two groups of the same event in one room and changes nothing', async () => {
      const res = await asOrganizer(request(server()).put('/competition/rooms'))
        .send({
          rooms: [
            { id: sideHall.id, currentGroupIds: ['minx-r1-g2'] },
            { id: mainHall.id, currentGroupIds: ['333-r1-g1', '333-r1-g3'] },
          ],
        })
        .expect(400);

      expect(res.body.message).toBe(
        'There are 2 or more groups in the room from the same event',
      );
      const room2 = found(
        await db.room.findUnique({ where: { id: sideHall.id } }),
        'Side Hall',
      );
      expect(room2.currentGroupIds).toEqual(['333-r1-g2']);
    });

    it('rejects a body without rooms', async () => {
      await asOrganizer(request(server()).put('/competition/rooms'))
        .send({})
        .expect(400);
    });
  });

  describe('next and previous groups', () => {
    const next = (room: Room) =>
      asOrganizer(
        request(server()).get(`/competition/rooms/${room.id}/next-groups`),
      ).expect(200);
    const previous = (room: Room) =>
      asOrganizer(
        request(server()).get(`/competition/rooms/${room.id}/previous-groups`),
      ).expect(200);

    // The Main Hall runs the odd groups: 333-r1 g1, g3, g5, g7, then 222-r1
    // g1, g3, g5, ... and minx-r1 g1, g3 last on day 1; pyram-r1 opens day 2
    it.each([
      [['333-r1-g1'], ['333-r1-g3'], []],
      [['333-r1-g7'], ['222-r1-g1'], ['333-r1-g5']],
      [['222-r1-g1'], ['222-r1-g3'], ['333-r1-g7']],
      [['minx-r1-g3'], [], ['minx-r1-g1']],
      [['pyram-r1-g1'], ['pyram-r1-g3'], []],
      [['333-r1-g1', '222-r1-g1'], ['333-r1-g3', '222-r1-g3'], ['333-r1-g7']],
    ])(
      'Main Hall at %j: next %j, previous %j',
      async (current, expectedNext, expectedPrevious) => {
        await setGroups(mainHall, current);

        expect((await next(mainHall)).body).toEqual(expectedNext);
        expect((await previous(mainHall)).body).toEqual(expectedPrevious);
      },
    );

    it('starts an empty room at the first group of a competition day', async () => {
      await setGroups(mainHall, []);

      // Which day it is depends on when the test stack came up
      expect([['333-r1-g1'], ['pyram-r1-g1']]).toContainEqual(
        (await next(mainHall)).body,
      );
      expect((await previous(mainHall)).body).toEqual([]);
    });

    it('follows the schedule of the room it is asked about', async () => {
      await setGroups(sideHall, ['333-r1-g6']);

      expect((await next(sideHall)).body).toEqual(['222-r1-g2']);
      expect((await previous(sideHall)).body).toEqual(['333-r1-g4']);
    });

    it('steps from the groups it is given instead of the saved ones', async () => {
      await setGroups(mainHall, ['333-r1-g1']);
      const from = (path: string, groupIds: string) =>
        asOrganizer(
          request(server()).get(
            `/competition/rooms/${mainHall.id}/${path}?groupIds=${groupIds}`,
          ),
        ).expect(200);

      expect((await from('previous-groups', '333-r1-g3')).body).toEqual([
        '333-r1-g1',
      ]);
      expect((await from('next-groups', '333-r1-g3')).body).toEqual([
        '333-r1-g5',
      ]);
      expect((await from('previous-groups', '')).body).toEqual([]);
      expect((await from('next-groups', 'unknown-r1-g1')).body).toEqual([]);
    });

    it.each(['next-groups', 'previous-groups'])(
      'GET rooms/:id/%s returns 404 for an unknown room',
      async (path) => {
        await asOrganizer(
          request(server()).get(`/competition/rooms/${FAKE_ID}/${path}`),
        ).expect(404);
      },
    );
  });

  describe('GET /competition/activities', () => {
    const activities = (query: string) =>
      asOrganizer(request(server()).get(`/competition/activities?${query}`));
    const wcif = () => competition.wcif as unknown as WcifLike;
    const day = (n: number) => competitionDay(wcif(), n);

    let resultId: string;

    afterAll(async () => {
      if (resultId) {
        await db.result.delete({ where: { id: resultId } });
      }
    });

    it('returns the activities of a room for a day, sorted by start time', async () => {
      const res = await activities(`venueId=1&roomId=1&date=${day(1)}`).expect(
        200,
      );

      expect(
        res.body.map((a: { activityCode: string }) => a.activityCode),
      ).toEqual([
        'other-checkin',
        '333-r1',
        '222-r1',
        '444-r1',
        '666-r1',
        '333bf-r1',
        'other-lunch',
        '333oh-r1',
        'clock-r1',
        'minx-r1',
      ]);
      res.body.forEach((a: object) =>
        expect(a).toMatchObject({ realStartTime: null, realEndTime: null }),
      );
    });

    it('returns the second day separately', async () => {
      const res = await activities(`venueId=1&roomId=1&date=${day(2)}`).expect(
        200,
      );

      expect(
        res.body.map((a: { activityCode: string }) => a.activityCode),
      ).toEqual([
        'pyram-r1',
        'skewb-r1',
        'sq1-r1',
        '444bf-r1',
        '333-r2',
        '222-r2',
        '444-r2',
        'other-lunch',
        '333oh-r2',
        'pyram-r2',
        '333-r3',
        'other-awards',
      ]);
    });

    it('returns an empty list for an unknown room', async () => {
      const res = await activities(
        `venueId=1&roomId=999&date=${day(1)}`,
      ).expect(200);

      expect(res.body).toEqual([]);
    });

    it('reports the real start and end time from device attempts', async () => {
      const person = found(
        await db.person.findFirst({ where: { registrantId: 6 } }),
        'person 6',
      );
      await db.result.deleteMany({
        where: { personId: person.id, roundId: '222-r1' },
      });
      const result = await db.result.create({
        data: { personId: person.id, eventId: '222', roundId: '222-r1' },
      });
      resultId = result.id;
      const { startTime, endTime } = findActivity(wcif(), '222-r1');
      const firstSolve = minutesAfter(startTime, 2);
      const lastSolve = minutesAfter(endTime, -5);
      await db.attempt.createMany({
        data: [
          {
            resultId,
            attemptNumber: 1,
            value: 500,
            sessionId: 'e2e-setup-session-1',
            solvedAt: firstSolve,
          },
          {
            resultId,
            attemptNumber: 2,
            value: 600,
            sessionId: 'e2e-setup-session-2',
            solvedAt: lastSolve,
          },
          // Manually entered attempts (no session) are ignored
          {
            resultId,
            attemptNumber: 3,
            value: 700,
            solvedAt: minutesAfter(endTime, -1),
          },
        ],
      });

      const res = await activities(`venueId=1&roomId=1&date=${day(1)}`).expect(
        200,
      );

      const twos = res.body.find(
        (a: { activityCode: string }) => a.activityCode === '222-r1',
      );
      expect(new Date(twos.realStartTime)).toEqual(firstSolve);
      expect(new Date(twos.realEndTime)).toEqual(lastSolve);
    });

    it('returns nothing for a date outside the competition', async () => {
      const res = await activities(`venueId=1&roomId=1&date=${day(8)}`).expect(
        200,
      );

      expect(res.body).toEqual([]);
    });
  });

  describe('GET /competition/rooms/progress', () => {
    let resultId: string;

    afterAll(async () => {
      if (resultId) {
        await db.result.delete({ where: { id: resultId } });
      }
    });

    it('reports entered vs expected attempts for the current groups', async () => {
      await setGroups(mainHall, ['333-r1-g1']);
      await setGroups(sideHall, []);
      const competitorIds = competitorsOfGroup(
        competition.wcif as unknown as WcifLike,
        '333-r1-g1',
      );
      expect(competitorIds.length).toBeGreaterThan(0);

      const before = await asOrganizer(
        request(server()).get('/competition/rooms/progress'),
      ).expect(200);

      expect(before.body).toEqual(
        expect.arrayContaining([
          {
            roomId: mainHall.id,
            groups: [
              {
                groupId: '333-r1-g1',
                roundId: '333-r1',
                competitors: competitorIds.length,
                finished: 0,
                entered: 0,
                expected: competitorIds.length * 5,
                expectedIsFinal: true,
                firstAttemptAt: null,
                wait: expect.objectContaining({
                  state: 'notStarted',
                  solving: 0,
                  incidents: 0,
                  extras: 0,
                  movesOnAt: null,
                }),
              },
            ],
          },
          { roomId: sideHall.id, groups: [] },
        ]),
      );

      const person = found(
        await db.person.findFirst({
          where: { registrantId: competitorIds[0] },
        }),
        'competitor',
      );
      await db.result.deleteMany({
        where: { personId: person.id, roundId: '333-r1' },
      });
      const result = await db.result.create({
        data: { personId: person.id, eventId: '333', roundId: '333-r1' },
      });
      resultId = result.id;
      await db.attempt.createMany({
        data: [
          { resultId, attemptNumber: 1, value: 1000 },
          { resultId, attemptNumber: 2, value: 1100 },
          // A scrambled-only attempt does not count as entered
          {
            resultId,
            attemptNumber: 3,
            value: 0,
            status: AttemptStatus.SCRAMBLED,
          },
        ],
      });

      const after = await asOrganizer(
        request(server()).get('/competition/rooms/progress'),
      ).expect(200);

      const mainHallProgress = after.body.find(
        (r: { roomId: string }) => r.roomId === mainHall.id,
      );
      expect(mainHallProgress.groups[0]).toMatchObject({
        entered: 2,
        // Two of five attempts in: not finished yet
        finished: 0,
      });
      // Started, with a scramble in hand: the group waits for them and the rest
      expect(mainHallProgress.groups[0].wait).toMatchObject({
        state: 'inProgress',
        solving: 1,
      });
      expect(mainHallProgress.groups[0].wait.notStarted).toHaveLength(
        competitorIds.length - 1,
      );
    });
  });

  describe('GET /competition/statistics', () => {
    it('returns the statistics sections', async () => {
      const res = await asOrganizer(
        request(server()).get('/competition/statistics'),
      ).expect(200);

      expect(res.body).toEqual(
        expect.objectContaining({
          allAttempts: expect.any(Number),
          attemptsEnteredManually: expect.any(Number),
          scorecardsCount: expect.any(Number),
          byEventStats: expect.any(Array),
          byRoundStats: expect.any(Array),
          judgeRanking: expect.any(Array),
          scramblerRanking: expect.any(Array),
          attemptsByDevice: expect.any(Array),
        }),
      );
    });
  });
});
