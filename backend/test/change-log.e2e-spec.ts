import { INestApplication } from '@nestjs/common';
import {
  CHANGE_LOG_ENTITIES,
  ensureStream,
  entryJson,
  firstBrokenLink,
  logChanges,
  resendSnapshot,
  startStream,
} from 'src/change-log/changeLog';
import { ChangeLogService } from 'src/change-log/changeLog.service';
import { DbService, runInTransaction } from 'src/db/db.service';

import { changeLogErrors } from '../src/test-utils/change-log-schema';
import { found } from '../src/test-utils/found';
import { createTestApp } from './helpers/app.helper';

const ROOM_NAME = 'e2e-change-log room';
// Invented RFID card number, unique to this spec
const CARD = '7840001';
// Unique per run, as answered requests are remembered in the log
const RESEND_ID = `e2e-resend-${Date.now()}`;

describe('Change log (e2e)', () => {
  let app: INestApplication;
  let db: DbService;

  const entries = () => db.changeLogEntry.findMany({ orderBy: { seq: 'asc' } });

  const newStream = () =>
    runInTransaction(db, ({ db: tx }) => startStream(tx), { timeout: 60_000 });

  let personId: string;
  let previousCard: string | null;

  beforeAll(async () => {
    ({ app, db } = await createTestApp());
    const person = await db.person.findFirstOrThrow({
      orderBy: { registrantId: 'asc' },
    });
    personId = person.id;
    previousCard = person.cardId;
    await db.person.update({ where: { id: personId }, data: { cardId: CARD } });
    await db.result.create({
      data: {
        personId,
        eventId: '333',
        roundId: '333-r1',
        attempts: {
          create: [
            { attemptNumber: 1, value: 1234 },
            { attemptNumber: 2, value: -1 },
          ],
        },
      },
    });
  });

  afterAll(async () => {
    await db.result.deleteMany({ where: { personId, roundId: '333-r1' } });
    await db.person.update({
      where: { id: personId },
      data: { cardId: previousCard },
    });
    await db.room.deleteMany({ where: { name: { startsWith: ROOM_NAME } } });
    await app.close();
  });

  it('writes a snapshot of every record between begin and end', async () => {
    const streamId = await newStream();

    const uplink = await db.cloudUplink.findUniqueOrThrow({ where: { id: 1 } });
    expect(uplink.streamId).toBe(streamId);
    const stream = await db.changeLogEntry.findMany({
      where: { seq: { gt: uplink.ackedSeq } },
      orderBy: { seq: 'asc' },
    });
    const first = found(stream[0], 'begin entry');
    expect(first.seq).toBe(uplink.ackedSeq + 1n);
    const last = found(stream[stream.length - 1], 'end entry');
    expect([first.entity, first.entityId, first.data]).toEqual([
      'snapshot',
      'begin',
      { resendId: null },
    ]);
    expect([last.entity, last.entityId, last.data]).toEqual([
      'snapshot',
      'end',
      null,
    ]);

    const records = stream.slice(1, -1);
    const order = records.map((row) =>
      CHANGE_LOG_ENTITIES.indexOf(row.entity as never),
    );
    expect(order).toEqual([...order].sort((a, b) => a - b));
    expect(order).not.toContain(-1);

    const counts = {
      competition: await db.competition.count(),
      room: await db.room.count(),
      person: await db.person.count(),
      result: await db.result.count({ where: { removedAt: undefined } }),
      staffActivity: await db.staffActivity.count(),
    };
    for (const [entity, count] of Object.entries(counts)) {
      expect(records.filter((row) => row.entity === entity)).toHaveLength(
        count,
      );
    }
    expect(counts.person).toBeGreaterThan(0);
    expect(counts.result).toBeGreaterThan(0);

    for (const row of stream) {
      const errors = changeLogErrors('entry.schema.json', entryJson(row));
      expect({ seq: row.seq, errors }).toEqual({ seq: row.seq, errors: [] });
    }
  });

  it('leaves card numbers out of the snapshot', async () => {
    expect(
      (await db.person.findUniqueOrThrow({ where: { id: personId } })).cardId,
    ).toBe(CARD);
    const text = JSON.stringify((await entries()).map((row) => row.data));
    expect(text).not.toContain(CARD);
    expect(text).not.toContain('cardId');
  });

  it('chains every entry to the one before', async () => {
    expect(firstBrokenLink(await entries())).toBeNull();
  });

  it('logs a record as it now stands, and null once it is gone', async () => {
    const room = await db.room.create({
      data: { name: `${ROOM_NAME} 1`, color: '#123456', currentGroupIds: [] },
    });
    await runInTransaction(db, async ({ db: tx }) => {
      await tx.room.update({
        where: { id: room.id },
        data: { name: `${ROOM_NAME} 2` },
      });
      await logChanges(tx, { room: [room.id] });
    });
    await runInTransaction(db, async ({ db: tx }) => {
      await tx.room.delete({ where: { id: room.id } });
      await logChanges(tx, { room: [room.id, room.id] });
    });

    const logged = await db.changeLogEntry.findMany({
      where: { entity: 'room', entityId: room.id },
      orderBy: { seq: 'asc' },
    });
    expect(logged.map((row) => row.data)).toEqual([
      expect.objectContaining({ name: `${ROOM_NAME} 2` }),
      null,
    ]);
    for (const row of logged) {
      expect(changeLogErrors('entry.schema.json', entryJson(row))).toEqual([]);
    }
    expect(firstBrokenLink(await entries())).toBeNull();
  });

  it('numbers entries in the order their transactions commit', async () => {
    const [a, b] = await Promise.all(
      [1, 2].map((n) =>
        db.room.create({
          data: {
            name: `${ROOM_NAME} c${n}`,
            color: '#654321',
            currentGroupIds: [],
          },
        }),
      ),
    );
    let releaseFirst = () => {};
    const firstHolds = new Promise<void>((resolve) => {
      releaseFirst = resolve;
    });
    let firstLogged = () => {};
    const firstHasLock = new Promise<void>((resolve) => {
      firstLogged = resolve;
    });

    const first = runInTransaction(db, async ({ db: tx }) => {
      await logChanges(tx, { room: [a.id] });
      firstLogged();
      await firstHolds;
    });
    await firstHasLock;
    const second = runInTransaction(db, ({ db: tx }) =>
      logChanges(tx, { room: [b.id] }),
    );
    // The second waits for the first's lock until the first commits
    await new Promise((resolve) => setTimeout(resolve, 300));
    releaseFirst();
    await Promise.all([first, second]);

    const [entryA, entryB] = await Promise.all(
      [a.id, b.id].map((id) =>
        db.changeLogEntry.findFirstOrThrow({
          where: { entity: 'room', entityId: id },
        }),
      ),
    );
    expect(entryA.seq < entryB.seq).toBe(true);
    expect(firstBrokenLink(await entries())).toBeNull();
  });

  it('keeps the stream it has on the next boot', async () => {
    const uplink = await db.cloudUplink.findUniqueOrThrow({ where: { id: 1 } });
    const count = await db.changeLogEntry.count();
    await runInTransaction(db, ({ db: tx }) => ensureStream(tx));
    expect(await db.changeLogEntry.count()).toBe(count);
    expect(
      (await db.cloudUplink.findUniqueOrThrow({ where: { id: 1 } })).streamId,
    ).toBe(uplink.streamId);
  });

  it('answers a resend with a snapshot on the same stream', async () => {
    const before = await db.cloudUplink.findUniqueOrThrow({ where: { id: 1 } });
    const begin = await runInTransaction(
      db,
      ({ db: tx }) => resendSnapshot(tx, RESEND_ID),
      { timeout: 60_000 },
    );
    const after = await db.cloudUplink.findUniqueOrThrow({ where: { id: 1 } });
    expect(after.streamId).toBe(before.streamId);
    expect(after.ackedSeq).toBe(begin - 1n);
    const entry = await db.changeLogEntry.findUniqueOrThrow({
      where: { seq: begin },
    });
    expect([entry.entityId, entry.data]).toEqual([
      'begin',
      { resendId: RESEND_ID },
    ]);

    const count = await db.changeLogEntry.count();
    const again = await runInTransaction(db, ({ db: tx }) =>
      resendSnapshot(tx, RESEND_ID),
    );
    expect(again).toBe(begin);
    expect(await db.changeLogEntry.count()).toBe(count);
    expect(firstBrokenLink(await entries())).toBeNull();
  });

  it('logs a change before the first stream without starting one', async () => {
    await db.cloudUplink.deleteMany();
    const beginsBefore = await db.changeLogEntry.count({
      where: { entity: 'snapshot' },
    });
    const room = await db.room.create({
      data: {
        name: `${ROOM_NAME} first`,
        color: '#abcdef',
        currentGroupIds: [],
      },
    });
    await runInTransaction(db, ({ db: tx }) =>
      logChanges(tx, { room: [room.id] }),
    );
    expect(
      await db.changeLogEntry.count({
        where: { entity: 'room', entityId: room.id },
      }),
    ).toBe(1);
    expect(
      await db.changeLogEntry.count({ where: { entity: 'snapshot' } }),
    ).toBe(beginsBefore);
    expect(await db.cloudUplink.findUnique({ where: { id: 1 } })).toBeNull();
    expect(firstBrokenLink(await entries())).toBeNull();
  });

  it('starts the stream on boot, after any earlier entries', async () => {
    await db.cloudUplink.deleteMany();
    const last = await db.changeLogEntry.aggregate({ _max: { seq: true } });
    const service = new ChangeLogService(db);
    service.onApplicationBootstrap();
    await service.started;
    service.onApplicationShutdown();

    const uplink = await db.cloudUplink.findUniqueOrThrow({ where: { id: 1 } });
    const begin = await db.changeLogEntry.findUniqueOrThrow({
      where: { seq: uplink.ackedSeq + 1n },
    });
    expect(begin.entityId).toBe('begin');
    expect(begin.seq > (last._max.seq ?? 0n)).toBe(true);
    expect(firstBrokenLink(await entries())).toBeNull();
  });
});
