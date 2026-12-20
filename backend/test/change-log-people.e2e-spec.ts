import { INestApplication } from '@nestjs/common';
import { DbService } from 'src/db/db.service';
import * as request from 'supertest';

import { DeviceType, Role, StaffRole } from '../src/generated/prisma/client';
import { createTestApp } from './helpers/app.helper';
import { chainedLog } from './helpers/change-log.helper';

const PREFIX = 'e2e-change-log-people-';
const GROUP_ID = '333-r1-g1';

describe('Change log of people, attendance and users (e2e)', () => {
  let app: INestApplication;
  let db: DbService;
  let adminToken: string;
  let roomId: string;

  const server = () => app.getHttpServer();
  const asAdmin = (req: request.Test) =>
    req.set('Authorization', `Bearer ${adminToken}`);

  /** The entries logged for one record since `after`, oldest first */
  const logged = async (entity: string, entityId: string, after: bigint) =>
    (await chainedLog(db)).findMany({
      where: { entity, entityId, seq: { gt: after } },
      orderBy: { seq: 'asc' },
    });

  const lastSeq = async () =>
    (
      await (
        await chainedLog(db)
      ).findFirst({
        orderBy: { seq: 'desc' },
        select: { seq: true },
      })
    )?.seq ?? 0n;

  const addPerson = async (name: string): Promise<string> =>
    (
      await asAdmin(request(server()).post('/person'))
        .send({ name: `${PREFIX}${name}`, gender: 'o', canCompete: false })
        .expect(201)
    ).body.id;

  const cleanUp = async () => {
    await db.device.deleteMany({ where: { name: { startsWith: PREFIX } } });
    await db.person.deleteMany({ where: { name: { startsWith: PREFIX } } });
    await db.user.deleteMany({ where: { username: { startsWith: PREFIX } } });
    await db.room.deleteMany({ where: { name: { startsWith: PREFIX } } });
  };

  beforeAll(async () => {
    ({ app, db, adminToken } = await createTestApp());
    await cleanUp();
    roomId = (
      await db.room.create({
        data: { name: `${PREFIX}room`, color: '#4a7c59', currentGroupIds: [] },
      })
    ).id;
  }, 30000);

  afterAll(async () => {
    await cleanUp();
    await app.close();
  }, 30000);

  it('logs a person added and checked in, but not a card change alone', async () => {
    const since = await lastSeq();
    const personId = await addPerson('Ada Example');
    await asAdmin(request(server()).post(`/person/check-in/${personId}`))
      .send({ cardId: '7700101' })
      .expect(200);
    const afterCheckIn = await lastSeq();
    await asAdmin(request(server()).put(`/person/${personId}`))
      .send({ cardId: '7700102' })
      .expect(200);

    const entries = await logged('person', personId, since);
    expect(entries.map((entry) => entry.data)).toEqual([
      expect.objectContaining({
        name: `${PREFIX}Ada Example`,
        checkedInAt: null,
        groups: [],
      }),
      expect.objectContaining({
        name: `${PREFIX}Ada Example`,
        checkedInAt: expect.any(String),
      }),
    ]);
    // Card ids are never in the log
    expect(await logged('person', personId, afterCheckIn)).toEqual([]);
    expect(JSON.stringify(entries.map((entry) => entry.data))).not.toContain(
      '7700101',
    );
  });

  it('logs attendance taken by hand, and null once a walk-in is taken back', async () => {
    const judgeId = await addPerson('Judge Example');
    const replacementId = await addPerson('Replacement Example');
    const since = await lastSeq();

    const walkIn = await asAdmin(
      request(server()).post(`/attendance/unassigned/${GROUP_ID}`),
    )
      .send({ personId: judgeId, role: StaffRole.JUDGE })
      .expect(201);
    const activityId: string = walkIn.body.id;

    await asAdmin(request(server()).post(`/attendance/replaced/${activityId}`))
      .send({ wasPresent: true, replacedById: replacementId })
      .expect(201);
    const replacement = await db.staffActivity.findUniqueOrThrow({
      where: {
        personId_groupId_role: {
          personId: replacementId,
          groupId: GROUP_ID,
          role: StaffRole.JUDGE,
        },
      },
    });

    // A walk-in marked absent is taken back altogether
    await asAdmin(
      request(server()).post(`/attendance/absent/${activityId}`),
    ).expect(201);

    expect(
      (await logged('staffActivity', activityId, since)).map(
        (entry) => entry.data,
      ),
    ).toEqual([
      expect.objectContaining({
        personId: judgeId,
        groupId: GROUP_ID,
        role: 'judge',
        isAssigned: false,
        status: 'present',
      }),
      expect.objectContaining({
        status: 'replaced',
        replacedById: replacementId,
      }),
      null,
    ]);
    expect(
      (await logged('staffActivity', replacement.id, since)).map(
        (entry) => entry.data,
      ),
    ).toEqual([
      expect.objectContaining({
        personId: replacementId,
        groupId: GROUP_ID,
        status: 'present',
      }),
    ]);
    // A walk-in is no assignment, so the person's groups are unchanged
    expect(await logged('person', judgeId, since)).toEqual([]);
  });

  it('logs the results and devices a deleted user is cleared from', async () => {
    const personId = await addPerson('Competitor Example');
    const user = await db.user.create({
      data: {
        username: `${PREFIX}organizer`,
        fullName: 'Organizer Example',
        roles: [Role.STAFF],
      },
    });
    const device = await db.device.create({
      data: {
        name: `${PREFIX}station`,
        type: DeviceType.STATION,
        roomId,
        customGroupId: GROUP_ID,
        customRoundSetAt: new Date(),
        customRoundSetById: user.id,
      },
    });
    const result = await db.result.create({
      data: {
        personId,
        eventId: '333',
        roundId: '333-r1',
        isDoubleChecked: true,
        doubleCheckedAt: new Date(),
        doubleCheckedById: user.id,
      },
    });
    const since = await lastSeq();

    await asAdmin(request(server()).delete(`/user/${user.id}`)).expect(204);

    expect(
      (await logged('device', device.id, since)).map((entry) => entry.data),
    ).toEqual([
      expect.objectContaining({
        name: `${PREFIX}station`,
        customGroupId: GROUP_ID,
        customGroupSetById: null,
      }),
    ]);
    expect(
      (await logged('result', result.id, since)).map((entry) => entry.data),
    ).toEqual([
      expect.objectContaining({
        personId,
        doubleChecked: true,
        doubleCheckedById: null,
      }),
    ]);
  });
});
