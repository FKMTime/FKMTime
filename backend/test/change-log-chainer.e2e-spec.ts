import { INestApplication } from '@nestjs/common';
import { randomUUID } from 'crypto';
import {
  chainAll,
  firstBrokenLink,
  logChanges,
  resendSnapshot,
  startStream,
} from 'src/change-log/changeLog';
import {
  CHAIN_POLL_MS,
  ChangeLogService,
} from 'src/change-log/changeLog.service';
import { serializeRoom } from 'src/change-log/serialize';
import { DbService, runInTransaction } from 'src/db/db.service';

import { found } from '../src/test-utils/found';
import { createTestApp } from './helpers/app.helper';
import { chainedLog } from './helpers/change-log.helper';

const ROOM_NAME = 'e2e-chainer room';
/** A station's transaction gives up after this */
const STATION_TRANSACTION = { maxWait: 5_000, timeout: 7_500 };
const LARGE_SNAPSHOT_ROOMS = 4_000;

const waitFor = async (
  condition: () => Promise<boolean> | boolean,
  timeoutMs = 20_000,
) => {
  const until = Date.now() + timeoutMs;
  while (!(await condition())) {
    if (Date.now() > until) throw new Error('Timed out waiting');
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
};

const gate = () => {
  let open = () => {};
  const opened = new Promise<void>((resolve) => {
    open = resolve;
  });
  return { open, opened };
};

describe('Change log chainer (e2e)', () => {
  let app: INestApplication;
  let db: DbService;
  let resultId: string;

  const entriesOf = async (entity: string, entityId: string) =>
    (await chainedLog(db)).findMany({
      where: { entity, entityId },
      orderBy: { seq: 'asc' },
    });

  const allEntries = async () =>
    (await chainedLog(db)).findMany({ orderBy: { seq: 'asc' } });

  const attemptValues = (data: unknown) =>
    (
      data as { attempts: Array<{ number: number; value: number }> }
    ).attempts.map((attempt) => [attempt.number, attempt.value]);

  /** Sets an attempt's value and logs its result, in one transaction */
  const setAttempt = (
    attemptNumber: number,
    value: number,
    hold?: { logged: () => void; until: Promise<void> },
  ) =>
    runInTransaction(
      db,
      async ({ db: tx }) => {
        await tx.attempt.updateMany({
          where: { resultId, attemptNumber },
          data: { value },
        });
        await logChanges(tx, { result: [resultId] });
        hold?.logged();
        await hold?.until;
      },
      STATION_TRANSACTION,
    );

  const addRoom = (name: string) =>
    db.room.create({
      data: {
        name: `${ROOM_NAME} ${name}`,
        color: '#123456',
        currentGroupIds: [],
      },
    });

  beforeAll(async () => {
    ({ app, db } = await createTestApp());
    const person = await db.person.findFirstOrThrow({
      orderBy: { registrantId: 'desc' },
    });
    await db.result.deleteMany({
      where: { personId: person.id, roundId: '333-r1' },
    });
    resultId = (
      await db.result.create({
        data: {
          personId: person.id,
          eventId: '333',
          roundId: '333-r1',
          attempts: {
            create: [
              { attemptNumber: 1, value: 1000 },
              { attemptNumber: 2, value: 2000 },
            ],
          },
        },
      })
    ).id;
  });

  afterAll(async () => {
    await db.result.delete({ where: { id: resultId } });
    await db.room.deleteMany({ where: { name: { startsWith: ROOM_NAME } } });
    await app.close();
  });

  it('gives a later write to a record a higher seq, with what the earlier one committed', async () => {
    const holdFirst = gate();
    const firstLogged = gate();
    const first = setAttempt(1, 1100, {
      logged: firstLogged.open,
      until: holdFirst.opened,
    });
    // The first holds its result's row lock (logChanges takes it) until it
    // commits
    await firstLogged.opened;
    let secondDone = false;
    const second = setAttempt(2, 2200).then(() => {
      secondDone = true;
    });
    // The second changed another attempt, but waits in logChanges for the
    // first to commit before it reads the result
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(secondDone).toBe(false);
    holdFirst.open();
    await Promise.all([first, second]);

    const entries = (await entriesOf('result', resultId)).slice(-2);
    expect(entries).toHaveLength(2);
    expect(entries[0].seq < entries[1].seq).toBe(true);
    expect(attemptValues(entries[0].data)).toEqual([
      [1, 1100],
      [2, 2000],
    ]);
    // So the later entry, written after the first committed and so with a
    // higher pending id, holds both changes
    expect(attemptValues(entries[1].data)).toEqual([
      [1, 1100],
      [2, 2200],
    ]);
    expect(firstBrokenLink(await allEntries())).toBeNull();
  });

  it('keeps a write made while a snapshot reads its record after the snapshot entry', async () => {
    const room = await addRoom('during snapshot');
    await runInTransaction(db, ({ db: tx }) =>
      logChanges(tx, { room: [room.id] }),
    );
    let wrote = false;
    await startStream(db, {
      afterRead: async (entity) => {
        if (entity !== 'room' || wrote) return;
        wrote = true;
        // The snapshot has read the room under its old name; this renames it
        // and the chainer chains the rename before the snapshot's entry
        await runInTransaction(db, async ({ db: tx }) => {
          await tx.room.update({
            where: { id: room.id },
            data: { name: `${ROOM_NAME} renamed` },
          });
          await logChanges(tx, { room: [room.id] });
        });
        await chainAll(db);
      },
    });
    expect(wrote).toBe(true);

    const entries = await entriesOf('room', room.id);
    const names = entries.map((entry) => (entry.data as { name: string }).name);
    expect(names.slice(-3)).toEqual([
      `${ROOM_NAME} renamed`,
      `${ROOM_NAME} during snapshot`,
      `${ROOM_NAME} renamed`,
    ]);

    // The state the log implies is the database's, for every room
    const latest = new Map<string, unknown>();
    for (const entry of await allEntries()) {
      if (entry.entity === 'room') latest.set(entry.entityId, entry.data);
    }
    for (const current of await db.room.findMany()) {
      expect(latest.get(current.id)).toEqual(serializeRoom(current));
    }
    expect(firstBrokenLink(await allEntries())).toBeNull();
  });

  it('commits a station write at once while a large snapshot runs', async () => {
    await db.room.createMany({
      data: Array.from({ length: LARGE_SNAPSHOT_ROOMS }, (_, i) => ({
        name: `${ROOM_NAME} bulk ${i}`,
        color: '#654321',
        currentGroupIds: [],
      })),
    });
    let snapshotDone = false;
    const reading = gate();
    const snapshotStart = Date.now();
    const snapshot = startStream(db, {
      afterRead: async () => {
        reading.open();
        // Stands in for a slower machine; the chunk's transaction stays open
        await new Promise((resolve) => setTimeout(resolve, 100));
      },
    }).then(() => {
      snapshotDone = true;
    });
    await reading.opened;

    const durations: number[] = [];
    for (let i = 0; i < 5; i++) {
      const start = Date.now();
      await setAttempt(1, 3000 + i);
      durations.push(Date.now() - start);
    }
    const writesDoneWhileSnapshotRan = !snapshotDone;
    await snapshot;
    const snapshotMs = Date.now() - snapshotStart;
    console.info(
      `snapshot of ${LARGE_SNAPSHOT_ROOMS}+ rows: ${snapshotMs} ms; ` +
        `station writes meanwhile: ${durations.join(', ')} ms`,
    );

    expect(writesDoneWhileSnapshotRan).toBe(true);
    expect(Math.max(...durations)).toBeLessThan(1_000);
    const last = found(
      (await entriesOf('result', resultId)).at(-1),
      'last result entry',
    );
    expect(attemptValues(last.data)[0]).toEqual([1, 3004]);
    expect(firstBrokenLink(await allEntries())).toBeNull();
  }, 120_000);

  const currentStream = async () =>
    (await db.cloudUplink.findUniqueOrThrow({ where: { id: 1 } })).streamId;

  it('writes one snapshot at a time', async () => {
    const reading = gate();
    const release = gate();
    const streamId = await currentStream();
    const first = resendSnapshot(db, randomUUID(), streamId, {
      afterRead: async () => {
        reading.open();
        await release.opened;
      },
    });
    await reading.opened;
    const second = resendSnapshot(db, randomUUID(), streamId);
    // Time for the second to chain its begin, were it not waiting
    await new Promise((resolve) => setTimeout(resolve, 300));
    release.open();
    await Promise.all([first, second]);

    const markers = (await allEntries())
      .filter((entry) => entry.entity === 'snapshot')
      .map((entry) => entry.entityId);
    expect((await second).outcome).toBe('written');
    expect(markers.slice(-4)).toEqual(['begin', 'end', 'begin', 'end']);
  });

  it('skips a resend for a stream replaced while it waited', async () => {
    const queued = gate();
    const release = gate();
    const before = await currentStream();
    // An import's new stream is next in the queue, but not written yet
    const imported = startStream(db, {
      beforeBegin: async () => {
        queued.open();
        await release.opened;
      },
    });
    await queued.opened;
    // The resend is asked for while its stream is still the current one
    const resendId = randomUUID();
    const resend = resendSnapshot(db, resendId, before);
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(await currentStream()).toBe(before);
    release.open();
    const after = await imported;

    expect(await resend).toEqual({ seq: null, outcome: 'replaced' });
    expect(after).not.toBe(before);
    expect(await currentStream()).toBe(after);
    await chainAll(db);
    expect(
      await db.changeLogEntry.count({
        where: { data: { path: ['resendId'], equals: resendId } },
      }),
    ).toBe(0);
    const markers = (await allEntries())
      .filter((entry) => entry.entity === 'snapshot')
      .map((entry) => entry.entityId);
    expect(markers.slice(-2)).toEqual(['begin', 'end']);
  });

  it('keeps the stream when a new one fails before its begin is chained', async () => {
    const service = app.get(ChangeLogService);
    await service.onApplicationShutdown();
    const release = gate();
    let holder: Promise<unknown> = Promise.resolve();
    try {
      await chainAll(db);
      const before = await currentStream();
      const holding = gate();
      // Holds the stream's row: chaining the new stream's begin, which moves
      // the stream, waits for it with the begin written but not committed
      holder = db.$transaction(
        async (tx) => {
          await tx.$queryRaw`SELECT 1 FROM cloud_uplink WHERE id = 1 FOR UPDATE`;
          holding.open();
          await release.opened;
        },
        { timeout: 20_000 },
      );
      await holding.opened;
      const failed = startStream(db).then(
        () => null,
        (e: unknown) => e,
      );
      const waiting = async () =>
        (
          await db.$queryRaw<{ pid: number }[]>`
            SELECT pid FROM pg_stat_activity
            WHERE datname = current_database() AND wait_event_type = 'Lock'`
        ).map((row) => row.pid);
      await waitFor(async () => (await waiting()).length === 1);
      // The server's connection drops while it waits
      const [pid] = await waiting();
      await db.$queryRaw`SELECT pg_terminate_backend(${pid}::int)`;
      expect(await failed).toBeInstanceOf(Error);
      release.open();
      await holder;

      await chainAll(db);
      expect(await currentStream()).toBe(before);
    } finally {
      release.open();
      await holder.catch(() => undefined);
      service.onApplicationBootstrap();
    }
  });

  it('chains a write in the background', async () => {
    const room = await addRoom('background');
    await runInTransaction(db, ({ db: tx }) =>
      logChanges(tx, { room: [room.id] }),
    );
    // Read without chainAll: only the service's chainer can chain it
    await waitFor(
      async () =>
        (await db.changeLogEntry.count({
          where: { entity: 'room', entityId: room.id },
        })) === 1,
      CHAIN_POLL_MS * 10,
    );
  });

  it('chains entries left pending by a restart', async () => {
    const service = app.get(ChangeLogService);
    await service.onApplicationShutdown();
    await chainAll(db);
    const before = await db.changeLogEntry.count();
    const room = await addRoom('pending');
    await runInTransaction(db, ({ db: tx }) =>
      logChanges(tx, { room: [room.id] }),
    );
    await new Promise((resolve) => setTimeout(resolve, 500));
    expect(await db.changeLogPending.count()).toBe(1);
    expect(await db.changeLogEntry.count()).toBe(before);

    const restarted = new ChangeLogService(db);
    restarted.onApplicationBootstrap();
    await restarted.started;
    await waitFor(async () => (await db.changeLogPending.count()) === 0);
    await restarted.onApplicationShutdown();
    service.onApplicationBootstrap();

    expect(
      await db.changeLogEntry.count({
        where: { entity: 'room', entityId: room.id },
      }),
    ).toBe(1);
    expect(firstBrokenLink(await allEntries())).toBeNull();
  });
});
