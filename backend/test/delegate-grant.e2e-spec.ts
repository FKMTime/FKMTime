import { INestApplication } from '@nestjs/common';
import { Socket } from 'socket.io-client';
import { AppGateway } from 'src/app.gateway';
import { DbService } from 'src/db/db.service';
import * as request from 'supertest';

import {
  AttemptStatus,
  AttemptType,
  Device,
  Person,
  Role,
  Room,
  StaffRole,
} from '../src/generated/prisma/client';
import { found } from '../src/test-utils/found';
import { createTestApp } from './helpers/app.helper';
import {
  createTestPersons,
  deleteTestPersons,
  stubExternalApis,
} from './helpers/competition-day.helper';
import {
  createUserWithRoles,
  deleteSetupUsers,
} from './helpers/setup-roles.helper';
import {
  connectSocketIo,
  isSocketInRoom,
  joinRoom,
  listenOnRandomPort,
  waitForEvent,
  waitForRoomMembership,
} from './helpers/socketio.helper';
import { StationFixtures } from './helpers/station-fixtures.helper';

/**
 * SPEC-013: a delegate gives a user delegate access for one group. It works
 * while the group runs, covers the competitors who solve in it, allows only
 * what the delegate ticked, and ends with the group.
 */
const PREFIX = 'e2e-delegate-grant';
const GROUP = '333-r1-g2';
const NEXT_GROUP = '333-r1-g3';
const ROUND = '333-r1';
const REGISTRANT_IDS = [9711, 9712, 9713, 9714];
const USER_SUFFIX = 'delegate-grant';

describe('Delegate access for one group (e2e)', () => {
  let app: INestApplication;
  let db: DbService;
  let adminToken: string;
  let fixtures: StationFixtures;
  let stub: ReturnType<typeof stubExternalApis>;
  let delegate: { id: string; token: string };
  let helper: { id: string; token: string };
  let otherDelegate: { id: string; token: string };
  let room: Room;
  let otherRoom: Room;
  let station: Device;
  let otherStation: Device;
  /** Assigned to GROUP */
  let assigned: Person;
  /** Assigned elsewhere, solves in GROUP's room anyway */
  let walkIn: Person;
  /** Solves in another room */
  let outsider: Person;
  /** Assigned to GROUP, their station recorded nothing */
  let absent: Person;
  let grantId: string;
  let roomsBefore: { id: string; currentGroupIds: string[] }[];

  const server = () => app.getHttpServer();
  const auth = (token: string) => ({ Authorization: `Bearer ${token}` });

  const setRoomGroups = (groupIds: string[]) =>
    request(server())
      .put('/competition/rooms')
      .set(auth(adminToken))
      .send({
        rooms: [
          { id: room.id, currentGroupIds: groupIds },
          { id: otherRoom.id, currentGroupIds: [] },
        ],
      })
      .expect(200);

  const incident = async (
    person: Person,
    device: Device,
    attemptNumber = 1,
    status: AttemptStatus = AttemptStatus.UNRESOLVED,
  ) => {
    const result = await db.result.upsert({
      where: { personId_roundId: { personId: person.id, roundId: ROUND } },
      update: {},
      create: { personId: person.id, roundId: ROUND, eventId: '333' },
    });
    return db.attempt.create({
      data: {
        resultId: result.id,
        attemptNumber,
        value: 1234,
        penalty: 0,
        status,
        type: AttemptType.STANDARD_ATTEMPT,
        deviceId: device.id,
        solvedAt: new Date(),
        editLogs: {
          create: {
            editedAt: new Date(),
            comment: 'Entered on a station',
            value: 1234,
            penalty: 0,
            status,
            type: AttemptType.STANDARD_ATTEMPT,
            attemptNumber,
          },
        },
      },
    });
  };

  const resolve = (token: string, attempt: { id: string }, extra = {}) =>
    request(server())
      .put(`/attempt/${attempt.id}`)
      .set(auth(token))
      .send({
        attemptNumber: 1,
        status: AttemptStatus.RESOLVED,
        type: AttemptType.STANDARD_ATTEMPT,
        penalty: 2,
        value: 1234,
        doNotRequireCards: true,
        ...extra,
      });

  beforeAll(async () => {
    ({ app, db, adminToken } = await createTestApp());
    stub = stubExternalApis();
    fixtures = new StationFixtures(db, PREFIX);
    await fixtures.purgeLeftovers([]);
    await fixtures.disableResultSubmission();
    await db.delegateGrant.deleteMany({ where: { groupId: GROUP } });

    await deleteSetupUsers(db, USER_SUFFIX);
    const user = (name: string, roles: Role[]) =>
      createUserWithRoles(app, db, `${name}-${USER_SUFFIX}`, roles);
    delegate = await user('delegate', [Role.DELEGATE]);
    helper = await user('helper', [Role.STAFF]);
    otherDelegate = await user('other-delegate', [Role.DELEGATE]);

    // Only this spec's rooms run anything while it runs
    roomsBefore = await db.room.findMany({
      select: { id: true, currentGroupIds: true },
    });
    await db.room.updateMany({ data: { currentGroupIds: [] } });
    room = await fixtures.createRoom('main', []);
    otherRoom = await fixtures.createRoom('side', []);
    station = await fixtures.createDevice('station', 997101, room.id);
    otherStation = await fixtures.createDevice(
      'side-station',
      997102,
      otherRoom.id,
    );

    [assigned, walkIn, outsider, absent] = await createTestPersons(
      db,
      'Grant',
      REGISTRANT_IDS,
    );
    await db.staffActivity.createMany({
      data: [
        {
          personId: assigned.id,
          groupId: GROUP,
          role: StaffRole.COMPETITOR,
          isAssigned: true,
        },
        {
          personId: absent.id,
          groupId: GROUP,
          role: StaffRole.COMPETITOR,
          isAssigned: true,
        },
        {
          personId: walkIn.id,
          groupId: '333-r1-g1',
          role: StaffRole.COMPETITOR,
          isAssigned: true,
        },
      ],
    });
  }, 30000);

  afterAll(async () => {
    try {
      stub.restore();
      await db.delegateGrant.deleteMany({ where: { groupId: GROUP } });
      await deleteTestPersons(db, { registrantIds: REGISTRANT_IDS });
      await fixtures.cleanup();
      await deleteSetupUsers(db, USER_SUFFIX);
      for (const before of roomsBefore) {
        await db.room.update({
          where: { id: before.id },
          data: { currentGroupIds: before.currentGroupIds },
        });
      }
    } finally {
      await app.close();
    }
  }, 30000);

  it('refuses giving access to a delegate', async () => {
    await request(server())
      .post('/delegate-grant')
      .set(auth(delegate.token))
      .send({ userId: otherDelegate.id, groupId: GROUP, permissions: [] })
      .expect(400);
  });

  it('lets only delegates give access', async () => {
    await request(server())
      .post('/delegate-grant')
      .set(auth(helper.token))
      .send({ userId: helper.id, groupId: GROUP, permissions: [] })
      .expect(403);
  });

  it('gives access before the group starts; it waits', async () => {
    const res = await request(server())
      .post('/delegate-grant')
      .set(auth(delegate.token))
      .send({
        userId: helper.id,
        groupId: GROUP,
        permissions: ['GIVE_EXTRA', 'ADD_ATTEMPT', 'REORDER_ATTEMPTS'],
      })
      .expect(201);
    grantId = res.body.id;
    expect(res.body.activatedAt).toBeNull();

    const mine = await request(server())
      .get('/delegate-grant/mine')
      .set(auth(helper.token))
      .expect(200);
    expect(mine.body).toEqual([
      expect.objectContaining({
        id: grantId,
        groupId: GROUP,
        active: false,
        personIds: [],
      }),
    ]);

    const waiting = await incident(assigned, station);
    const refused = await resolve(helper.token, waiting).expect(403);
    expect(refused.body.message).toMatch(/starts when the group starts/);
    await db.attempt.delete({ where: { id: waiting.id } });
  });

  describe('while the group runs', () => {
    let assignedIncident: { id: string; resultId: string };
    let walkInIncident: { id: string; resultId: string };
    let outsiderIncident: { id: string; resultId: string };

    beforeAll(async () => {
      await setRoomGroups([GROUP]);
      assignedIncident = await incident(assigned, station);
      walkInIncident = await incident(walkIn, station);
      outsiderIncident = await incident(outsider, otherStation);
    });

    it('starts the access', async () => {
      const mine = await request(server())
        .get('/delegate-grant/mine')
        .set(auth(helper.token))
        .expect(200);
      expect(mine.body[0].active).toBe(true);
    });

    it('lists the competitors the access covers', async () => {
      const mine = await request(server())
        .get('/delegate-grant/mine')
        .set(auth(helper.token))
        .expect(200);
      const personIds: string[] = mine.body[0].personIds;
      expect(personIds).toEqual(
        expect.arrayContaining([assigned.id, walkIn.id, absent.id]),
      );
      expect(personIds).not.toContain(outsider.id);
    });

    it('lists the incidents of competitors who solve in the group', async () => {
      const res = await request(server())
        .get('/incident/unresolved')
        .set(auth(helper.token))
        .expect(200);
      const ids = res.body.map((a: { id: string }) => a.id);
      expect(ids).toEqual(
        expect.arrayContaining([assignedIncident.id, walkInIncident.id]),
      );
      expect(ids).not.toContain(outsiderIncident.id);

      const count = await request(server())
        .get('/incident/unresolved/count')
        .set(auth(helper.token))
        .expect(200);
      expect(count.body.count).toBe(ids.length);
    });

    it('resolves an incident of a competitor assigned to another group', async () => {
      await resolve(helper.token, walkInIncident).expect(200);
      const attempt = found(
        await db.attempt.findUnique({ where: { id: walkInIncident.id } }),
        'attempt',
      );
      expect(attempt.status).toBe(AttemptStatus.RESOLVED);

      const actions = await request(server())
        .get(`/delegate-grant/${grantId}/actions`)
        .set(auth(delegate.token))
        .expect(200);
      expect(actions.body[0]).toMatchObject({
        kind: 'RESOLVE_INCIDENT',
        attemptId: walkInIncident.id,
        resultId: walkInIncident.resultId,
        summary: 'Resolved attempt 1: 12.34 → 14.34 (+2)',
      });
    });

    it('edits an attempt that is not an incident, without a tick for it', async () => {
      const saved = await incident(walkIn, station, 4, AttemptStatus.STANDARD);
      const change = { attemptNumber: 4, status: AttemptStatus.STANDARD };
      await resolve(helper.token, saved, change).expect(200);
      expect(
        await db.attempt.findUniqueOrThrow({ where: { id: saved.id } }),
      ).toMatchObject({ penalty: 2, status: AttemptStatus.STANDARD });
      expect(
        await db.delegateGrantAction.findFirstOrThrow({
          where: { grantId, attemptId: saved.id },
        }),
      ).toMatchObject({
        kind: 'EDIT_ATTEMPT',
        summary: 'Edited attempt 4: 12.34 → 14.34 (+2)',
      });
      await db.attempt.delete({ where: { id: saved.id } });
    });

    it('lists a change to an incident that does not resolve it as an edit', async () => {
      const open = await incident(walkIn, station, 4);
      await resolve(helper.token, open, {
        attemptNumber: 4,
        status: AttemptStatus.UNRESOLVED,
      }).expect(200);
      expect(
        await db.delegateGrantAction.findFirstOrThrow({
          where: { grantId, attemptId: open.id },
        }),
      ).toMatchObject({
        kind: 'EDIT_ATTEMPT',
        summary: 'Edited attempt 4: 12.34 → 14.34 (+2)',
      });
      await db.attempt.delete({ where: { id: open.id } });
    });

    it('refuses editing outside the group and the round', async () => {
      const elsewhere = await incident(
        outsider,
        otherStation,
        2,
        AttemptStatus.STANDARD,
      );
      const otherRound = await db.result.create({
        data: { personId: assigned.id, roundId: '333-r2', eventId: '333' },
      });
      const later = await db.attempt.create({
        data: {
          resultId: otherRound.id,
          attemptNumber: 2,
          value: 1234,
          penalty: 0,
          status: AttemptStatus.STANDARD,
          type: AttemptType.STANDARD_ATTEMPT,
          deviceId: station.id,
          solvedAt: new Date(),
        },
      });
      for (const { id } of [elsewhere, later]) {
        const res = await resolve(
          helper.token,
          { id },
          { attemptNumber: 2, status: AttemptStatus.STANDARD },
        ).expect(403);
        expect(res.body.message).toMatch(/doesn't cover this competitor/);
        expect(
          await db.attempt.findUniqueOrThrow({ where: { id } }),
        ).toMatchObject({ value: 1234, penalty: 0 });
      }
      await db.attempt.delete({ where: { id: elsewhere.id } });
      await db.result.delete({ where: { id: otherRound.id } });
    });

    it('gives an extra on an incident', async () => {
      await resolve(helper.token, assignedIncident, {
        status: AttemptStatus.EXTRA_GIVEN,
        penalty: 0,
      }).expect(200);
    });

    it('refuses an incident in another room', async () => {
      const res = await resolve(helper.token, outsiderIncident).expect(403);
      expect(res.body.message).toMatch(/doesn't cover this competitor/);
    });

    it('refuses what the delegate did not tick', async () => {
      const other = await incident(assigned, station, 2);
      const res = await request(server())
        .delete(`/attempt/${other.id}`)
        .set(auth(helper.token))
        .expect(403);
      expect(res.body.message).toMatch(/doesn't include deleting attempts/);

      await request(server())
        .post('/attempt/dnf')
        .set(auth(helper.token))
        .send({ attemptIds: [], remainingInResultId: other.resultId })
        .expect(403);

      await request(server())
        .post('/attempt/give-extras-for-all')
        .set(auth(helper.token))
        .send({
          resultId: other.resultId,
          attemptIds: [other.id],
          useFreshSet: false,
          removeFromLive: false,
        })
        .expect(403);
    });

    it('adds an attempt for an assigned competitor', async () => {
      await request(server())
        .post('/attempt')
        .set(auth(helper.token))
        .send({
          attemptNumber: 3,
          value: 1500,
          penalty: 0,
          roundId: ROUND,
          competitorId: assigned.id,
          status: AttemptStatus.STANDARD,
          type: AttemptType.STANDARD_ATTEMPT,
        })
        .expect(201);
    });

    it('adds the first attempt for an assigned competitor with no result', async () => {
      await request(server())
        .post('/attempt')
        .set(auth(helper.token))
        .send({
          attemptNumber: 1,
          value: 1600,
          penalty: 0,
          roundId: ROUND,
          competitorId: absent.id,
          status: AttemptStatus.STANDARD,
          type: AttemptType.STANDARD_ATTEMPT,
        })
        .expect(201);
      const result = found(
        await db.result.findFirst({
          where: { personId: absent.id, roundId: ROUND },
          include: { attempts: true },
        }),
        'result',
      );
      expect(result.attempts).toHaveLength(1);
    });

    it('refuses adding an attempt for a competitor outside the group', async () => {
      const res = await request(server())
        .post('/attempt')
        .set(auth(helper.token))
        .send({
          attemptNumber: 2,
          value: 1600,
          penalty: 0,
          roundId: ROUND,
          competitorId: outsider.id,
          status: AttemptStatus.STANDARD,
          type: AttemptType.STANDARD_ATTEMPT,
        })
        .expect(403);
      expect(res.body.message).toMatch(/doesn't cover this competitor/);
    });

    it('reads a covered result, but not past incidents', async () => {
      await request(server())
        .get(`/result/${walkInIncident.resultId}`)
        .set(auth(helper.token))
        .expect(200);
      await request(server())
        .get(`/result/${outsiderIncident.resultId}`)
        .set(auth(helper.token))
        .expect(403);
      const attempt = await request(server())
        .get(`/attempt/${walkInIncident.id}`)
        .set(auth(helper.token))
        .expect(200);
      expect(attempt.body.previousIncidents).toEqual([]);

      for (const path of [
        '/incident/resolved',
        '/incident/noteworthy',
        '/incident/warnings',
        '/incident/manual',
        `/incident/person/${walkIn.id}`,
        `/incident/round/${ROUND}`,
      ]) {
        await request(server()).get(path).set(auth(helper.token)).expect(403);
      }
    });

    it('never allows removing a result', async () => {
      await request(server())
        .post(`/result/${walkInIncident.resultId}/remove`)
        .set(auth(helper.token))
        .send({ reason: 'e2e' })
        .expect(403);
      await request(server())
        .post('/attempt/scorecard')
        .set(auth(helper.token))
        .send({})
        .expect(403);
    });

    it('allows a ticked bulk action', async () => {
      await request(server())
        .post('/delegate-grant')
        .set(auth(delegate.token))
        .send({ userId: helper.id, groupId: GROUP, permissions: ['DNF_ALL'] })
        .expect(201);
      // A result without an open incident, which a ruling waits for
      const target = await incident(walkIn, station, 2, AttemptStatus.STANDARD);
      await request(server())
        .post('/attempt/dnf')
        .set(auth(helper.token))
        .send({ attemptIds: [target.id] })
        .expect(200);
      // Changing the permissions kept the one grant
      expect(
        await db.delegateGrant.count({
          where: { userId: helper.id, endedAt: null },
        }),
      ).toBe(1);
    });

    it('undoes a ruling in its own round', async () => {
      const res = await request(server())
        .post('/attempt/restore-dnf')
        .set(auth(helper.token))
        .send({ resultId: walkInIncident.resultId })
        .expect(200);
      expect(res.body).toEqual({ restored: 1, removed: 0, broughtBack: 0 });
    });

    it('leaves a ruling that removed later rounds to delegates', async () => {
      const nextRound = await db.result.create({
        data: { personId: walkIn.id, roundId: '333-r2', eventId: '333' },
      });
      const ruled = await db.attempt.findFirstOrThrow({
        where: { resultId: walkInIncident.resultId, attemptNumber: 2 },
      });
      await request(server())
        .post('/attempt/dnf')
        .set(auth(delegate.token))
        .send({ attemptIds: [ruled.id], removeLaterRounds: true })
        .expect(200);
      const restore = (token: string) =>
        request(server())
          .post('/attempt/restore-dnf')
          .set(auth(token))
          .send({ resultId: walkInIncident.resultId });

      const refused = await restore(helper.token).expect(403);
      expect(refused.body.message).toBe(
        'Only delegates can bring back results in later rounds',
      );
      expect(
        await db.attempt.findUniqueOrThrow({ where: { id: ruled.id } }),
      ).toMatchObject({ penalty: -1 });
      expect(
        await db.result.findUniqueOrThrow({ where: { id: nextRound.id } }),
      ).toMatchObject({ removedByRulingOfId: walkInIncident.resultId });

      const restored = await restore(delegate.token).expect(200);
      expect(restored.body).toMatchObject({ restored: 1, broughtBack: 1 });
    });
  });

  describe('when the group ends', () => {
    let later: { id: string };

    beforeAll(async () => {
      await setRoomGroups([NEXT_GROUP]);
      later = await incident(assigned, station, 5);
    });

    it('ends the access', async () => {
      const res = await resolve(helper.token, later).expect(403);
      expect(res.body.message).toMatch(/has ended/);
      const grant = found(
        await db.delegateGrant.findUnique({ where: { id: grantId } }),
        'delegate grant',
      );
      expect(grant.endedAt).not.toBeNull();
      await request(server())
        .get('/incident/unresolved')
        .set(auth(helper.token))
        .expect(403);
    });

    it('does not come back when the group starts again', async () => {
      await setRoomGroups([GROUP]);
      const res = await resolve(helper.token, later).expect(403);
      expect(res.body.message).toMatch(/has ended/);
    });

    it('covers incidents raised in the group before access was given', async () => {
      const before = await incident(walkIn, station, 8);
      await request(server())
        .post('/delegate-grant')
        .set(auth(delegate.token))
        .send({ userId: helper.id, groupId: GROUP, permissions: [] })
        .expect(201);
      const res = await request(server())
        .get('/incident/unresolved')
        .set(auth(helper.token))
        .expect(200);
      expect(res.body.map((a: { id: string }) => a.id)).toContain(before.id);
      await db.attempt.delete({ where: { id: before.id } });
    });

    it('includes editing, but no extras, when nothing was ticked', async () => {
      const given = await request(server())
        .post('/delegate-grant')
        .set(auth(delegate.token))
        .send({ userId: helper.id, groupId: GROUP, permissions: [] })
        .expect(201);
      expect(given.body.permissions).toEqual([]);
      const saved = await incident(walkIn, station, 8, AttemptStatus.STANDARD);
      // Keeps its number: 3x3x3 goes up to attempt 5
      const change = {
        attemptNumber: 8,
        value: 1100,
        penalty: 0,
        status: AttemptStatus.STANDARD,
      };
      const refused = await resolve(helper.token, saved, {
        ...change,
        status: AttemptStatus.EXTRA_GIVEN,
      }).expect(403);
      expect(refused.body.message).toMatch(/doesn't include giving extras/);
      await resolve(helper.token, saved, change).expect(200);
      expect(
        await db.attempt.findUniqueOrThrow({ where: { id: saved.id } }),
      ).toMatchObject({ value: 1100, status: AttemptStatus.STANDARD });
      await db.attempt.delete({ where: { id: saved.id } });
    });

    const giveAccess = (permissions: string[]) =>
      request(server())
        .post('/delegate-grant')
        .set(auth(delegate.token))
        .send({ userId: helper.id, groupId: GROUP, permissions })
        .expect(201);

    it('corrects attempts without "Reorder attempts", but does not rearrange them', async () => {
      await giveAccess(['GIVE_EXTRA']);
      const saved = await incident(walkIn, station, 8, AttemptStatus.STANDARD);
      const replaced = await incident(walkIn, station, 9);
      const stored = { status: AttemptStatus.EXTRA_GIVEN, replacedBy: 1 };
      await db.attempt.update({ where: { id: replaced.id }, data: stored });
      const same = { attemptNumber: 9, ...stored };

      for (const [attempt, change] of [
        [saved, { attemptNumber: 5, status: AttemptStatus.STANDARD }],
        [replaced, { ...same, replacedBy: 2 }],
        [replaced, { ...same, status: AttemptStatus.STANDARD, replacedBy: 0 }],
        // Resolved from a page opened before the extra was given
        [replaced, { ...same, status: AttemptStatus.RESOLVED, replacedBy: 0 }],
      ] as const) {
        const res = await resolve(helper.token, attempt, change).expect(403);
        expect(res.body.message).toMatch(/doesn't include reordering attempts/);
      }
      expect(
        await db.attempt.findUniqueOrThrow({ where: { id: replaced.id } }),
      ).toMatchObject({ ...stored, penalty: 0 });

      await resolve(helper.token, replaced, same).expect(200);
      expect(
        await db.attempt.findUniqueOrThrow({ where: { id: replaced.id } }),
      ).toMatchObject({ ...stored, penalty: 2 });
      await db.attempt.deleteMany({
        where: { id: { in: [saved.id, replaced.id] } },
      });
    });

    it('corrects the number while resolving without "Reorder attempts"', async () => {
      await giveAccess([]);
      const open = await incident(walkIn, station, 8);
      await resolve(helper.token, open, { attemptNumber: 5 }).expect(200);
      expect(
        await db.attempt.findUniqueOrThrow({ where: { id: open.id } }),
      ).toMatchObject({ attemptNumber: 5, status: AttemptStatus.RESOLVED });
      expect(
        await db.delegateGrantAction.findFirstOrThrow({
          where: { attemptId: open.id },
        }),
      ).toMatchObject({
        kind: 'RESOLVE_INCIDENT',
        summary: 'Resolved attempt 8 → attempt 5: 12.34 → 14.34 (+2)',
      });
      await db.attempt.delete({ where: { id: open.id } });
    });

    it('needs "Give an extra" to make a replaced attempt wait again', async () => {
      await giveAccess(['REORDER_ATTEMPTS']);
      const replaced = await incident(walkIn, station, 8);
      const stored = { status: AttemptStatus.EXTRA_GIVEN, replacedBy: 1 };
      await db.attempt.update({ where: { id: replaced.id }, data: stored });
      const res = await resolve(helper.token, replaced, {
        attemptNumber: 8,
        status: AttemptStatus.EXTRA_GIVEN,
        replacedBy: 0,
      }).expect(403);
      expect(res.body.message).toMatch(/doesn't include giving extras/);
      expect(
        await db.attempt.findUniqueOrThrow({ where: { id: replaced.id } }),
      ).toMatchObject(stored);
      await db.attempt.delete({ where: { id: replaced.id } });
    });

    it('needs "Delete an attempt" to void one', async () => {
      await giveAccess(['REORDER_ATTEMPTS']);
      const saved = await incident(walkIn, station, 8, AttemptStatus.STANDARD);
      for (const status of [AttemptStatus.VOIDED, AttemptStatus.SCRAMBLED]) {
        const res = await resolve(helper.token, saved, {
          attemptNumber: 8,
          status,
        }).expect(403);
        expect(res.body.message).toMatch(/doesn't include deleting attempts/);
      }
      await db.attempt.delete({ where: { id: saved.id } });
    });

    it('ends a new access early when a delegate says so', async () => {
      const given = await request(server())
        .post('/delegate-grant')
        .set(auth(delegate.token))
        .send({ userId: helper.id, groupId: GROUP, permissions: [] })
        .expect(201);
      await resolve(helper.token, later, { attemptNumber: 5 }).expect(200);

      await request(server())
        .post(`/delegate-grant/${given.body.id}/end`)
        .set(auth(delegate.token))
        .expect(200);
      const another = await incident(assigned, station, 6);
      await resolve(helper.token, another, { attemptNumber: 6 }).expect(403);
      await resolve(helper.token, later, {
        attemptNumber: 5,
        status: AttemptStatus.RESOLVED,
        penalty: 0,
      }).expect(403);
    });

    it('never changed the user roles', async () => {
      const user = found(
        await db.user.findUnique({ where: { id: helper.id } }),
        'user',
      );
      expect(user.roles).toEqual([Role.STAFF]);
    });
  });

  describe('socket.io', () => {
    let gateway: AppGateway;
    let url: string;
    const sockets: Socket[] = [];
    const connect = async (token: string) => {
      const socket = await connectSocketIo(url, token);
      sockets.push(socket);
      return socket;
    };

    beforeAll(async () => {
      gateway = app.get(AppGateway);
      url = await listenOnRandomPort(app);
      await setRoomGroups([GROUP]);
    });

    afterAll(() => sockets.forEach((socket) => socket.close()));

    it('tells the user and delegates when access is given, and shows what the user does', async () => {
      const helperSocket = await connect(helper.token);
      await joinRoom(
        gateway,
        helperSocket,
        'joinDelegateAccess',
        `user-${helper.id}`,
      );
      const delegateSocket = await connect(delegate.token);
      await joinRoom(
        gateway,
        delegateSocket,
        'joinDelegateGrants',
        'delegate-grants',
      );

      const changed = waitForEvent(helperSocket, 'delegateGrantChanged');
      const grantsChanged = waitForEvent(
        delegateSocket,
        'delegateGrantsChanged',
      );
      const given = await request(server())
        .post('/delegate-grant')
        .set(auth(delegate.token))
        .send({ userId: helper.id, groupId: GROUP, permissions: [] })
        .expect(201);
      await changed;
      await grantsChanged;

      // With access the user joins the incidents room
      await joinRoom(gateway, helperSocket, 'joinIncidents', 'incidents');

      const action = waitForEvent(delegateSocket, 'delegateGrantAction');
      const open = await incident(assigned, station, 7);
      await resolve(helper.token, open, { attemptNumber: 7 }).expect(200);
      expect(await action).toMatchObject({ grantId: given.body.id });

      // ...and leaves it when the access ends, staying connected
      const cleared = waitForEvent(helperSocket, 'stationIncidents');
      const ended = waitForEvent(helperSocket, 'delegateGrantChanged');
      await request(server())
        .post(`/delegate-grant/${given.body.id}/end`)
        .set(auth(delegate.token))
        .expect(200);
      expect(await cleared).toEqual([]);
      await ended;
      expect(await isSocketInRoom(gateway, 'incidents', helperSocket)).toBe(
        false,
      );
      expect(helperSocket.connected).toBe(true);
    });

    it('takes the user out of the incidents room when the group stops, not a delegate', async () => {
      await request(server())
        .post('/delegate-grant')
        .set(auth(delegate.token))
        .send({ userId: helper.id, groupId: GROUP, permissions: [] })
        .expect(201);
      const helperSocket = await connect(helper.token);
      const delegateSocket = await connect(delegate.token);
      await joinRoom(gateway, helperSocket, 'joinIncidents', 'incidents');
      await joinRoom(gateway, delegateSocket, 'joinIncidents', 'incidents');

      await setRoomGroups([NEXT_GROUP]);

      await waitForRoomMembership(gateway, 'incidents', helperSocket, false);
      expect(await isSocketInRoom(gateway, 'incidents', delegateSocket)).toBe(
        true,
      );
    });
  });
});
