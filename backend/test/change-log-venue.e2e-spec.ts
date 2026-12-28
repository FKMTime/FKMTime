import { INestApplication } from '@nestjs/common';
import { DbService } from 'src/db/db.service';
import * as request from 'supertest';

import {
  DeviceType,
  HardwareVersion,
  Prisma,
} from '../src/generated/prisma/client';
import { found } from '../src/test-utils/found';
import { createTestApp } from './helpers/app.helper';
import { chainedLog } from './helpers/change-log.helper';

const PREFIX = 'e2e-change-log-venue-';

const mirrorRound = {
  id: 'mirror-r1',
  format: 'a',
  timeLimit: { centiseconds: 60000, cumulativeRoundIds: [] },
  cutoff: null,
  advancementCondition: null,
  results: [],
  scrambleSetCount: 1,
  extensions: [],
};

describe('Change log of venue writes (e2e)', () => {
  let app: INestApplication;
  let db: DbService;
  let adminToken: string;
  let competitionId: string;
  let wcaId: string;
  let originalWcif: Prisma.JsonValue;
  let personId: string;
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

  beforeAll(async () => {
    ({ app, db, adminToken } = await createTestApp());
    await db.device.deleteMany({ where: { name: { startsWith: PREFIX } } });
    await db.room.deleteMany({ where: { name: { startsWith: PREFIX } } });
    await db.unofficialEvent.deleteMany({ where: { eventId: 'mirror' } });
    const competition = found(await db.competition.findFirst(), 'competition');
    competitionId = competition.id;
    wcaId = competition.wcaId;
    originalWcif = competition.wcif;
    personId = (await db.person.findFirstOrThrow({ orderBy: { name: 'asc' } }))
      .id;
    roomId = (
      await db.room.create({
        data: { name: `${PREFIX}room`, color: '#2a6f97', currentGroupIds: [] },
      })
    ).id;
  }, 30000);

  afterAll(async () => {
    await db.device.deleteMany({ where: { name: { startsWith: PREFIX } } });
    await db.room.deleteMany({ where: { name: { startsWith: PREFIX } } });
    await db.warning.deleteMany({
      where: { description: { startsWith: PREFIX } },
    });
    await db.manualIncident.deleteMany({
      where: { description: { startsWith: PREFIX } },
    });
    await db.noteworthyIncident.deleteMany({
      where: { title: { startsWith: PREFIX } },
    });
    await db.unofficialEvent.deleteMany({ where: { eventId: 'mirror' } });
    await db.competition.update({
      where: { id: competitionId },
      data: { wcif: originalWcif as Prisma.InputJsonValue },
    });
    await app.close();
  }, 30000);

  it('logs a device as it is after each write, and null once deleted', async () => {
    const since = await lastSeq();
    const created = await asAdmin(request(server()).post('/device'))
      .send({
        name: `${PREFIX}station`,
        espId: 98701,
        signKey: 98702,
        roomId,
        type: DeviceType.STATION,
        hwVersion: HardwareVersion.V4,
      })
      .expect(201);
    const deviceId: string = created.body.id;

    await asAdmin(request(server()).put(`/device/${deviceId}`))
      .send({
        name: `${PREFIX}station renamed`,
        espId: 98701,
        roomId,
        type: DeviceType.STATION,
        hwVersion: HardwareVersion.V4,
      })
      .expect(200);
    // Nothing recorded on it, so it goes rather than being retired
    await asAdmin(request(server()).delete(`/device/${deviceId}`)).expect(204);

    const entries = await logged('device', deviceId, since);
    expect(entries.map((entry) => entry.data)).toEqual([
      expect.objectContaining({ name: `${PREFIX}station`, roomId }),
      expect.objectContaining({ name: `${PREFIX}station renamed`, roomId }),
      null,
    ]);
    // Neither the sign key nor the battery level is in the log
    expect(JSON.stringify(entries.map((entry) => entry.data))).not.toContain(
      'signKey',
    );
  });

  it("logs a room's groups when they change", async () => {
    const since = await lastSeq();
    const group = '333-r1-g1';
    for (const currentGroupIds of [[group], []]) {
      await asAdmin(request(server()).put('/competition/rooms'))
        .send({ rooms: [{ id: roomId, currentGroupIds }] })
        .expect(200);
    }
    const entries = await logged('room', roomId, since);
    expect(entries.map((entry) => entry.data)).toEqual(
      [[group], []].map((currentGroupIds) =>
        expect.objectContaining({
          name: `${PREFIX}room`,
          currentGroupIds,
          startedGroupIds: [group],
        }),
      ),
    );
  });

  it('logs warnings and manual incidents, and null once deleted', async () => {
    const since = await lastSeq();
    const warning = await asAdmin(
      request(server()).post(`/incident/warnings/person/${personId}`),
    )
      .send({ description: `${PREFIX}warning` })
      .expect(201);
    await asAdmin(
      request(server()).delete(`/incident/warnings/${warning.body.id}`),
    ).expect(204);

    expect(
      (await logged('warning', warning.body.id, since)).map(
        (entry) => entry.data,
      ),
    ).toEqual([
      expect.objectContaining({ personId, description: `${PREFIX}warning` }),
      null,
    ]);

    const manual = await asAdmin(request(server()).post('/incident/manual'))
      .send({
        personId,
        roundId: '333-r1',
        description: `${PREFIX}manual`,
      })
      .expect(201);
    expect(
      (await logged('manualIncident', manual.body.id, since)).map(
        (entry) => entry.data,
      ),
    ).toEqual([
      expect.objectContaining({
        personId,
        roundId: '333-r1',
        description: `${PREFIX}manual`,
      }),
    ]);

    const noteworthy = await asAdmin(
      request(server()).post('/incident/noteworthy'),
    )
      .send({ title: `${PREFIX}noteworthy`, description: 'Invented' })
      .expect(201);
    expect(
      (await logged('noteworthyIncident', noteworthy.body.id, since)).map(
        (entry) => entry.data,
      ),
    ).toEqual([
      expect.objectContaining({
        title: `${PREFIX}noteworthy`,
        attemptId: null,
        resultId: null,
      }),
    ]);
  });

  it('logs the competition with its unofficial events as they change', async () => {
    const since = await lastSeq();
    await asAdmin(request(server()).post('/events'))
      .send({ eventId: 'mirror', rounds: [mirrorRound] })
      .expect(201);
    const mirror = found(
      await db.unofficialEvent.findUnique({ where: { eventId: 'mirror' } }),
      'mirror event',
    );
    await asAdmin(request(server()).delete(`/events/${mirror.id}`)).expect(204);

    const entries = await logged('competition', wcaId, since);
    const unofficialEvents = entries.map(
      (entry) =>
        (
          entry.data as {
            unofficialEvents: {
              id: string;
              rounds: Record<string, unknown>[];
            }[];
          }
        ).unofficialEvents,
    );
    const first = found(unofficialEvents[0], 'entry after the create');
    const last = found(
      unofficialEvents[unofficialEvents.length - 1],
      'entry after the delete',
    );
    expect(first.map((event) => event.id)).toEqual(['mirror']);
    // Without the round's results and scramble sets
    expect(first[0].rounds[0]).toEqual(
      expect.objectContaining({ id: 'mirror-r1', format: 'a' }),
    );
    expect(first[0].rounds[0]).not.toHaveProperty('results');
    expect(last).toEqual([]);
  });
});
