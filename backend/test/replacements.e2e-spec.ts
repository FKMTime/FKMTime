import { INestApplication } from '@nestjs/common';
import { DbService } from 'src/db/db.service';
import * as request from 'supertest';
import { Competition as Wcif } from 'wcif-helpers';

import {
  Person,
  Role,
  Room,
  StaffActivityStatus,
  StaffRole,
} from '../src/generated/prisma/client';
import { createTestApp } from './helpers/app.helper';
import {
  createTestPersons,
  deleteTestPersons,
} from './helpers/competition-day.helper';
import {
  createUserWithRoles,
  deleteSetupUsers,
  TestUser,
} from './helpers/setup-roles.helper';

// The seeded schedule puts even groups in Side Hall and odd ones in Main Hall
const SUFFIX = 'replacements';
const REGISTRANT_IDS = [9501, 9502, 9503, 9504, 9505, 9506];
const ROUND_ID = '333-r1';
const GROUP_ID = `${ROUND_ID}-g2`;
const OTHER_ROOM_GROUP_ID = `${ROUND_ID}-g1`;

interface Listed {
  person: { id: string; name: string };
  personalBest: { type: string; value: number } | null;
}

describe('Finding a replacement (e2e, SPEC-024)', () => {
  let app: INestApplication;
  let db: DbService;
  let adminToken: string;
  let sideLead: TestUser;
  let staff: TestUser;
  let rooms: Room[];
  let laterGroupId: string;
  let missing: Person;
  let solving: Person;
  let done: Person;
  let busy: Person;
  let scrambledBefore: Person;
  let free: Person;

  beforeAll(async () => {
    ({ app, db, adminToken } = await createTestApp());
    const competition = await db.competition.findFirstOrThrow();
    const wcif = competition.wcif as unknown as Wcif;
    const groups = wcif.schedule.venues
      .flatMap((venue) => venue.rooms)
      .flatMap((room) => room.activities)
      .flatMap((round) => round.childActivities)
      .sort((a, b) => Date.parse(a.startTime) - Date.parse(b.startTime));
    laterGroupId = groups[groups.length - 1].activityCode;
    const start = new Date(
      groups.find((group) => group.activityCode === GROUP_ID)?.startTime ?? 0,
    );

    rooms = await db.room.findMany();
    const run = (name: string, groupId: string) =>
      db.room.updateMany({
        where: { name },
        data: { currentGroupIds: [groupId], startedGroupIds: [groupId] },
      });
    await run('Side Hall', GROUP_ID);
    await run('Main Hall', OTHER_ROOM_GROUP_ID);

    sideLead = await createUserWithRoles(app, db, `side-${SUFFIX}`, [
      Role.STAGE_LEADER,
    ]);
    const sideRoom = await db.room.findFirstOrThrow({
      where: { name: 'Side Hall' },
    });
    await db.stageLeadRoom.create({
      data: { userId: sideLead.id, roomId: sideRoom.id },
    });
    staff = await createUserWithRoles(app, db, `staff-${SUFFIX}`, [Role.STAFF]);

    [missing, solving, done, busy, scrambledBefore, free] =
      await createTestPersons(db, 'Replacements', REGISTRANT_IDS, {
        cardId: null,
      });
    const assign = (personId: string, groupId: string, role: StaffRole) =>
      db.staffActivity.create({
        data: { personId, groupId, role, isAssigned: true },
      });
    await assign(missing.id, GROUP_ID, StaffRole.SCRAMBLER);
    await assign(solving.id, GROUP_ID, StaffRole.COMPETITOR);
    await assign(done.id, GROUP_ID, StaffRole.COMPETITOR);
    await assign(busy.id, OTHER_ROOM_GROUP_ID, StaffRole.JUDGE);
    const enter = (personId: string, attempts: number) =>
      db.result.create({
        data: {
          personId,
          eventId: '333',
          roundId: ROUND_ID,
          attempts: {
            create: Array.from({ length: attempts }, (_, i) => ({
              attemptNumber: i + 1,
              value: 1000,
              penalty: 0,
              solvedAt: start,
              scramblerId: scrambledBefore.id,
            })),
          },
        },
      });
    await enter(solving.id, 2);
    await enter(done.id, 5);
  }, 30000);

  afterAll(async () => {
    try {
      for (const { id, currentGroupIds, startedGroupIds } of rooms) {
        await db.room.update({
          where: { id },
          data: { currentGroupIds, startedGroupIds },
        });
      }
      await deleteTestPersons(db, { registrantIds: REGISTRANT_IDS });
      await deleteSetupUsers(db, SUFFIX);
    } finally {
      await app.close();
    }
  }, 30000);

  const as = (token: string) => ({ Authorization: `Bearer ${token}` });
  const replacements = (
    groupId = GROUP_ID,
    role: string = StaffRole.SCRAMBLER,
    token = sideLead.token,
  ) =>
    request(app.getHttpServer())
      .get(`/attendance/group/${groupId}/replacements`)
      .query({ role })
      .set(as(token));
  const post = (path: string, body: object = {}) =>
    request(app.getHttpServer())
      .post(`/attendance/${path}`)
      .set(as(adminToken))
      .send(body);
  const rowOf = (person: Person, groupId: string) =>
    db.staffActivity.findFirst({
      where: { personId: person.id, groupId, role: StaffRole.SCRAMBLER },
    });

  it('lists who is free in the running group, by section', async () => {
    const { body } = await replacements().expect(200);
    const experienced: Listed[] = [...body.recommended, ...body.experienced];
    const others: Listed[] = body.others;
    const ids = (list: Listed[]) => list.map((r) => r.person.id);

    expect(body.recommended.length).toBeLessThanOrEqual(3);
    expect(ids(experienced)).toContain(scrambledBefore.id);
    expect(ids(others)).toEqual(expect.arrayContaining([done.id, free.id]));
    const everyone = ids([...experienced, ...others]);
    // Assigned here, still competing here, judging in the other room
    for (const person of [missing, solving, busy]) {
      expect(everyone).not.toContain(person.id);
    }
    expect(others.find((r) => r.person.id === done.id)?.personalBest).toEqual({
      type: 'average',
      value: 1000,
    });
  });

  it('keeps card ids and gender on the server', async () => {
    const { body } = await replacements().expect(200);
    expect(Object.keys(body.others[0].person).sort()).toEqual([
      'avatarUrl',
      'id',
      'name',
      'registrantId',
    ]);
  });

  it('refuses other roles, unknown groups and other rooms', async () => {
    await replacements(GROUP_ID, StaffRole.RUNNER).expect(400);
    await replacements(GROUP_ID, '').expect(400);
    await replacements('333-r9-g9', StaffRole.JUDGE, adminToken).expect(404);
    await replacements(OTHER_ROOM_GROUP_ID).expect(403);
    await replacements(GROUP_ID, StaffRole.JUDGE, staff.token).expect(403);
    await request(app.getHttpServer())
      .get(`/attendance/group/${GROUP_ID}/replacements?role=JUDGE`)
      .expect(401);
  });

  it('marks a replacement in the running group present', async () => {
    const absent = await rowOf(missing, GROUP_ID);
    await post(`replaced/${absent?.id}`, {
      wasPresent: false,
      replacedById: free.id,
    }).expect(201);
    expect(await rowOf(free, GROUP_ID)).toMatchObject({
      status: StaffActivityStatus.PRESENT,
      isAssigned: false,
    });
    const { body } = await replacements().expect(200);
    expect(
      Object.values(body as Record<string, Listed[]>)
        .flat()
        .map((r) => r.person.id),
    ).not.toContain(free.id);
  });

  describe('for a group still ahead', () => {
    let absentId: string;

    beforeAll(async () => {
      const absent = await db.staffActivity.create({
        data: {
          personId: missing.id,
          groupId: laterGroupId,
          role: StaffRole.SCRAMBLER,
          isAssigned: true,
          noShow: true,
        },
      });
      absentId = absent.id;
    });

    const cover = () =>
      post(`replaced/${absentId}`, {
        wasPresent: false,
        replacedById: free.id,
        expected: true,
      }).expect(201);

    it('expects the replacement, and lets go of the cover when they are removed', async () => {
      await cover();
      const expected = await rowOf(free, laterGroupId);
      expect(expected).toMatchObject({
        status: StaffActivityStatus.ABSENT,
        isAssigned: false,
      });
      expect(await rowOf(missing, laterGroupId)).toMatchObject({
        replacedById: free.id,
      });

      await post(`absent/${expected?.id}`).expect(201);
      expect(await rowOf(free, laterGroupId)).toBeNull();
      expect(await rowOf(missing, laterGroupId)).toMatchObject({
        status: StaffActivityStatus.ABSENT,
        replacedById: null,
      });
    });

    it('adds someone as expected when nobody needs cover', async () => {
      const { body } = await post(`unassigned/${laterGroupId}`, {
        personId: done.id,
        role: StaffRole.SCRAMBLER,
        expected: true,
      }).expect(201);
      expect(body).toMatchObject({
        status: StaffActivityStatus.ABSENT,
        isAssigned: false,
      });
    });
  });
});
