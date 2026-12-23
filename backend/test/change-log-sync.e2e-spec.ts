import { INestApplication } from '@nestjs/common';
import { DbService } from 'src/db/db.service';
import * as request from 'supertest';

import {
  Competition,
  Person,
  Prisma,
  QuickAction,
  Room,
  StaffActivity,
  StaffRole,
  UnofficialEvent,
  User,
} from '../src/generated/prisma/client';
import { found } from '../src/test-utils/found';
import { createTestApp } from './helpers/app.helper';
import { chainedLog } from './helpers/change-log.helper';
import { getGeneratedCompetition } from './helpers/dummy-wca.helper';
import { listenOnLoopback } from './helpers/loopback.helper';

const RENAMED_ROOM = 'e2e-change-log-sync renamed room';
const RENAMED_PERSON = 'e2e-change-log-sync renamed person';
// A group the WCIF has no assignment to
const STALE_GROUP = '333-r1-g99';

interface WcifPerson {
  registrantId: number;
  name: string;
  registration?: { status: string };
  assignments: unknown[];
}
interface Wcif {
  id: string;
  name: string;
  persons: WcifPerson[];
  schedule: { venues: { rooms: { name: string }[] }[] };
}

interface Snapshot {
  competitions: Competition[];
  users: User[];
  quickActions: QuickAction[];
  persons: Person[];
  staffActivities: StaffActivity[];
  rooms: Room[];
  unofficialEvents: UnofficialEvent[];
}

/**
 * Import replaces the whole competition, its persons and most users, so this
 * spec snapshots that state first and puts it back afterwards, as the import
 * and sync spec does.
 */
describe('Change log of import and sync (e2e)', () => {
  let app: INestApplication;
  let db: DbService;
  let adminToken: string;
  let snapshot: Snapshot;
  let wcif: Wcif;
  let wcaId: string;

  const server = () => app.getHttpServer();
  const acceptedPersons = () =>
    wcif.persons.filter(
      (p) => p.registrantId && p.registration?.status === 'accepted',
    );
  const lastSeq = async () =>
    (
      await (
        await chainedLog(db)
      ).findFirst({
        orderBy: { seq: 'desc' },
        select: { seq: true },
      })
    )?.seq ?? 0n;
  const entriesAfter = async (seq: bigint) =>
    (await chainedLog(db)).findMany({
      where: { seq: { gt: seq } },
      orderBy: { seq: 'asc' },
    });

  const restoreSnapshot = async () => {
    await db.competition.deleteMany();
    await db.person.deleteMany();
    await db.unofficialEvent.deleteMany();
    await db.room.deleteMany({
      where: { id: { notIn: snapshot.rooms.map((r) => r.id) } },
    });
    for (const room of snapshot.rooms) {
      await db.room.update({
        where: { id: room.id },
        data: { name: room.name },
      });
    }
    await db.user.deleteMany({
      where: { id: { notIn: snapshot.users.map((u) => u.id) } },
    });
    const existingUserIds = (
      await db.user.findMany({ select: { id: true } })
    ).map((u) => u.id);
    await db.user.createMany({
      data: snapshot.users.filter((u) => !existingUserIds.includes(u.id)),
    });
    for (const user of snapshot.users) {
      await db.user.update({
        where: { id: user.id },
        data: { roles: user.roles, wcaAccessToken: user.wcaAccessToken },
      });
    }
    await db.quickAction.createMany({
      data: snapshot.quickActions,
      skipDuplicates: true,
    });
    await db.person.createMany({ data: snapshot.persons });
    await db.staffActivity.createMany({ data: snapshot.staffActivities });
    await db.unofficialEvent.createMany({
      data: snapshot.unofficialEvents.map((e) => ({
        ...e,
        wcif: e.wcif as Prisma.InputJsonValue,
      })),
    });
    await db.competition.createMany({
      data: snapshot.competitions.map((c) => ({
        ...c,
        wcif: c.wcif as Prisma.InputJsonValue,
      })),
    });
  };

  beforeAll(async () => {
    ({ app, db, adminToken } = await createTestApp());
    await listenOnLoopback(app);
    snapshot = {
      competitions: await db.competition.findMany(),
      users: await db.user.findMany(),
      quickActions: await db.quickAction.findMany(),
      persons: await db.person.findMany(),
      staffActivities: await db.staffActivity.findMany(),
      rooms: await db.room.findMany(),
      unofficialEvents: await db.unofficialEvent.findMany(),
    };
    wcaId = (await getGeneratedCompetition()).id;
    const response = await fetch(
      `${process.env.WCA_ORIGIN}/api/v0/competitions/${wcaId}/wcif/version/2`,
    );
    wcif = await response.json();
  }, 30000);

  afterAll(async () => {
    await restoreSnapshot();
    await app.close();
  }, 30000);

  it('starts a new stream from a snapshot of the imported competition', async () => {
    await db.competition.deleteMany();
    await db.person.deleteMany();
    const streamBefore = await db.cloudUplink.findUnique({ where: { id: 1 } });

    await request(server())
      .post(`/competition/import/${wcaId}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);

    const uplink = await db.cloudUplink.findUniqueOrThrow({ where: { id: 1 } });
    expect(uplink.streamId).not.toBe(streamBefore?.streamId);
    const stream = await entriesAfter(uplink.ackedSeq);
    expect(stream[0]).toMatchObject({
      entity: 'snapshot',
      entityId: 'begin',
      data: { resendId: null },
    });
    expect(stream[stream.length - 1]).toMatchObject({
      entity: 'snapshot',
      entityId: 'end',
    });
    expect(
      stream.find((e) => e.entity === 'competition' && e.entityId === wcaId)
        ?.data,
    ).toMatchObject({ wcaId, name: wcif.name });
    expect(stream.filter((e) => e.entity === 'person')).toHaveLength(
      acceptedPersons().length,
    );
    const roomNames = stream
      .filter((e) => e.entity === 'room')
      .map((e) => (e.data as { name: string }).name);
    wcif.schedule.venues
      .flatMap((v) => v.rooms)
      .forEach((room) => expect(roomNames).toContain(room.name));
  });

  it('logs what a sync changes, in the transaction that changes it', async () => {
    const [renamedSample, unassignedSample] = acceptedPersons().filter(
      (p) => p.assignments.length > 0,
    );
    const renamed = await db.person.update({
      where: { registrantId: found(renamedSample, 'person').registrantId },
      data: { name: RENAMED_PERSON },
    });
    const unassigned = await db.person.findUniqueOrThrow({
      where: {
        registrantId: found(unassignedSample, 'person').registrantId,
      },
    });
    await db.staffActivity.deleteMany({ where: { personId: unassigned.id } });
    // Assigned in FKMTime but not in the WCIF, and nobody showed up: dropped
    const stale = await db.staffActivity.create({
      data: {
        personId: renamed.id,
        groupId: STALE_GROUP,
        role: StaffRole.COMPETITOR,
        isAssigned: true,
      },
    });
    // Every room of that name, since the import above adds its rooms again
    const roomName = wcif.schedule.venues[0].rooms[0].name;
    await db.room.updateMany({
      where: { name: roomName },
      data: { name: RENAMED_ROOM },
    });
    const before = await lastSeq();

    await request(server())
      .post(`/competition/sync/${wcaId}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);

    const entries = await entriesAfter(before);
    const entry = (entity: string, id: string) =>
      entries.filter((e) => e.entity === entity && e.entityId === id);

    const recreatedRoom = await db.room.findFirstOrThrow({
      where: { name: roomName },
    });
    expect(entry('room', recreatedRoom.id)[0]?.data).toMatchObject({
      name: roomName,
    });

    const renamedEntries = entry('person', renamed.id);
    expect(renamedEntries.length).toBeGreaterThan(0);
    expect(renamedEntries[renamedEntries.length - 1].data).toMatchObject({
      name: renamedSample.name,
    });

    // The stale assignment was deleted: a null entry, and its person again
    expect(entry('staffActivity', stale.id)).toEqual([
      expect.objectContaining({ data: null }),
    ]);

    const recreated = await db.staffActivity.findMany({
      where: { personId: unassigned.id },
    });
    expect(recreated).toHaveLength(unassignedSample.assignments.length);
    for (const activity of recreated) {
      expect(entry('staffActivity', activity.id)[0]?.data).toMatchObject({
        personId: unassigned.id,
        groupId: activity.groupId,
        isAssigned: true,
      });
    }
    expect(entry('person', unassigned.id)).toHaveLength(1);

    expect(entry('competition', wcaId)[0]?.data).toMatchObject({
      wcaId,
      name: wcif.name,
      wcifFetchedAt: expect.any(String),
    });

    // A person the sync left alone gets no entry
    const untouched = await db.person.findFirstOrThrow({
      where: { id: { notIn: [renamed.id, unassigned.id] } },
    });
    expect(entry('person', untouched.id)).toEqual([]);
  });
});
