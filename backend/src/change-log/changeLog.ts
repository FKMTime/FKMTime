import { Logger } from '@nestjs/common';
import { createHash, randomUUID } from 'crypto';
import { Competition as Wcif } from 'wcif-helpers';

import { DbService, INCLUDING_REMOVED } from '../db/db.service';
import { Prisma } from '../generated/prisma/client';
import { SlotRound } from './resultSlots';
import {
  competitionSelect,
  deviceSelect,
  noteworthyIncidentInclude,
  personInclude,
  resultInclude,
  serializeCompetition,
  serializeDevice,
  serializeManualIncident,
  serializeNoteworthyIncident,
  serializePerson,
  serializeResult,
  serializeRoom,
  serializeStaffActivity,
  serializeWarning,
} from './serialize';

export const CHANGE_LOG_FORMAT = 1;

const logger = new Logger('ChangeLog');

/** The previous chain of a stream's first entry */
export const FIRST_PREVIOUS_CHAIN = '0'.repeat(64);

/** In the order a snapshot lists them */
export const CHANGE_LOG_ENTITIES = [
  'competition',
  'room',
  'device',
  'person',
  'staffActivity',
  'result',
  'noteworthyIncident',
  'warning',
  'manualIncident',
] as const;

export type ChangeLogEntity = (typeof CHANGE_LOG_ENTITIES)[number];

/**
 * Records a write changed or deleted, by entity: the venue's ids, and the WCA
 * competition id for the competition
 */
export type Changes = Partial<Record<ChangeLogEntity, Iterable<string>>>;

type Db = Prisma.TransactionClient;
type Data = object | null;

/** At most this many pending entries are chained in one transaction */
export const CHAIN_BATCH = 500;
/** A snapshot reads and writes this many records per transaction */
export const SNAPSHOT_CHUNK = 500;
const CHAIN_TIMEOUT_MS = 30_000;
const SNAPSHOT_CHUNK_TIMEOUT_MS = 60_000;

export interface EntryJson {
  seq: number;
  format: number;
  at: string;
  entity: string;
  id: string;
  data: unknown;
}

/**
 * JSON with every object's keys in sorted order and no whitespace, so the
 * same entry always gives the same text, also when read back from the table
 */
export const canonicalJson = (value: unknown): string => {
  if (value === null || typeof value !== 'object') {
    return JSON.stringify(value) ?? 'null';
  }
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  const fields = Object.entries(value)
    .filter(([, child]) => child !== undefined)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([key, child]) => `${JSON.stringify(key)}:${canonicalJson(child)}`);
  return `{${fields.join(',')}}`;
};

const sha256 = (text: string) =>
  createHash('sha256').update(text, 'utf8').digest('hex');

/**
 * An entry's chain: the SHA-256 of `<previous chain>:<seq>:<SHA-256 of the
 * entry's canonical JSON>`, all hex in lower case
 */
export const chainOf = (previousChain: string, entry: EntryJson) =>
  sha256(`${previousChain}:${entry.seq}:${sha256(canonicalJson(entry))}`);

type EntryRow = {
  seq: bigint;
  format: number;
  at: Date;
  entity: string;
  entityId: string;
  data: Prisma.JsonValue;
  chain: string;
};

/** An entry as the uplink sends it, built from its row */
export const entryJson = (row: Omit<EntryRow, 'chain'>): EntryJson => ({
  seq: Number(row.seq),
  format: row.format,
  at: row.at.toISOString(),
  entity: row.entity,
  id: row.entityId,
  data: row.data,
});

const jsonData = (data: Prisma.JsonValue | Data) =>
  data === null ? Prisma.DbNull : (data as Prisma.InputJsonValue);

let wcifCache: { version: string; rounds: Map<string, SlotRound> } | null =
  null;

/**
 * Each round's format and cutoff, parsed again only when the competition row
 * changed (its xmin), as StoredWcifService does
 */
const roundsOfCompetition = async (db: Db): Promise<Map<string, SlotRound>> => {
  const [row] = await db.$queryRaw<{ id: string; version: string }[]>`
    SELECT id, xmin::text AS version FROM competition LIMIT 1`;
  if (!row) return new Map();
  const version = `${row.id}:${row.version}`;
  if (wcifCache?.version === version) return wcifCache.rounds;
  const competition = await db.competition.findUnique({
    where: { id: row.id },
    select: { wcif: true },
  });
  const wcif = competition?.wcif as unknown as Wcif | null;
  const rounds = new Map<string, SlotRound>();
  for (const event of wcif?.events ?? []) {
    for (const round of event.rounds ?? []) {
      rounds.set(round.id, {
        format: round.format,
        cutoff: round.cutoff ?? null,
      });
    }
  }
  wcifCache = { version, rounds };
  return rounds;
};

/** Some records by id, or a page of all of them in id order */
type Selection = string[] | { after: string | null; take: number };

type Matching = { in?: string[]; gt?: string };

const selectingIds = (
  selection: Selection,
): { where: { id?: Matching }; orderBy?: { id: 'asc' }; take?: number } =>
  Array.isArray(selection)
    ? { where: { id: { in: selection } } }
    : {
        where: selection.after === null ? {} : { id: { gt: selection.after } },
        orderBy: { id: 'asc' },
        take: selection.take,
      };

/** The competition's log id is its WCA id */
const selectingWcaIds = (
  selection: Selection,
): {
  where: { wcaId?: Matching };
  orderBy?: { wcaId: 'asc' };
  take?: number;
} => {
  const { where, ...page } = selectingIds(selection);
  return {
    where: where.id ? { wcaId: where.id } : {},
    ...(page.orderBy ? { orderBy: { wcaId: 'asc' } } : {}),
    take: page.take,
  };
};

/** Reads each record as it now stands; null for one that is gone */
const readRecords = async (
  db: Db,
  entity: ChangeLogEntity,
  selection: Selection,
): Promise<Array<[string, Data]>> => {
  const page = selectingIds(selection);
  switch (entity) {
    case 'competition': {
      const competitions = await db.competition.findMany({
        ...selectingWcaIds(selection),
        select: competitionSelect,
      });
      const unofficialEvents = await db.unofficialEvent.findMany({
        select: { eventId: true, wcif: true },
        orderBy: { eventId: 'asc' },
      });
      return competitions.map((competition) => [
        competition.wcaId,
        serializeCompetition(competition, unofficialEvents),
      ]);
    }
    case 'room':
      return (await db.room.findMany(page)).map((room) => [
        room.id,
        serializeRoom(room),
      ]);
    case 'device':
      return (
        await db.device.findMany({
          ...page,
          select: { id: true, ...deviceSelect },
        })
      ).map((device) => [device.id, serializeDevice(device)]);
    case 'person':
      return (
        await db.person.findMany({ ...page, include: personInclude })
      ).map((person) => [person.id, serializePerson(person)]);
    case 'staffActivity':
      return (await db.staffActivity.findMany(page)).map((activity) => [
        activity.id,
        serializeStaffActivity(activity),
      ]);
    case 'result': {
      const results = await db.result.findMany({
        ...page,
        where: { ...page.where, ...INCLUDING_REMOVED },
        include: resultInclude,
      });
      const rounds = results.length > 0 ? await roundsOfCompetition(db) : null;
      return results.map((result) => [
        result.id,
        serializeResult(result, rounds?.get(result.roundId) ?? null),
      ]);
    }
    case 'noteworthyIncident':
      return (
        await db.noteworthyIncident.findMany({
          ...page,
          include: noteworthyIncidentInclude,
        })
      ).map((incident) => [incident.id, serializeNoteworthyIncident(incident)]);
    case 'warning':
      return (await db.warning.findMany(page)).map((warning) => [
        warning.id,
        serializeWarning(warning),
      ]);
    case 'manualIncident':
      return (await db.manualIncident.findMany(page)).map((incident) => [
        incident.id,
        serializeManualIncident(incident),
      ]);
  }
};

/** Each entity's table and the column its log id is in */
const RECORD_ROWS: Record<ChangeLogEntity, [table: string, key: string]> = {
  competition: ['competition', 'wca_id'],
  room: ['room', 'id'],
  device: ['device', 'id'],
  person: ['person', 'id'],
  staffActivity: ['staff_activity', 'id'],
  result: ['result', 'id'],
  noteworthyIncident: ['noteworthy_incident', 'id'],
  warning: ['warning', 'id'],
  manualIncident: ['manual_incident', 'id'],
};

/**
 * Locks the records' own rows until the transaction ends. A second write
 * logging the same record waits here until the first commits, then reads
 * what it committed, also when the two changed different parts of it (two
 * attempts of one result). So of two entries for one record, the one written
 * later holds the later state.
 */
const lockRecords = async (db: Db, entity: ChangeLogEntity, ids: string[]) => {
  const [table, key] = RECORD_ROWS[entity].map((name) =>
    Prisma.raw(`"${name}"`),
  );
  await db.$queryRaw`
    SELECT 1 FROM ${table} WHERE ${key} = ANY(${ids}::text[])
    ORDER BY ${key} FOR NO KEY UPDATE`;
};

/**
 * Writes an entry for each record in `changes` as it now stands, or with
 * null data once it is gone. Call it in the transaction that made the
 * changes, after them. The entries wait in change_log_pending until the
 * chainer numbers and chains them; nothing here waits for the log.
 */
export const logChanges = async (db: Db, changes: Changes): Promise<void> => {
  const requested = CHANGE_LOG_ENTITIES.flatMap((entity) => {
    const ids = [...new Set(changes[entity] ?? [])].sort();
    return ids.length > 0 ? [{ entity, ids }] : [];
  });
  if (requested.length === 0) return;
  const entries: Array<{ entity: string; id: string; data: Data }> = [];
  for (const { entity, ids } of requested) {
    await lockRecords(db, entity, ids);
    const found = new Map(await readRecords(db, entity, ids));
    for (const id of ids) {
      entries.push({ entity, id, data: found.get(id) ?? null });
    }
  }
  const [{ xid }] = await db.$queryRaw<{ xid: string }[]>`
    SELECT pg_current_xact_id()::text AS xid`;
  await db.changeLogPending.createMany({
    data: entries.map((entry) => ({
      entity: entry.entity,
      entityId: entry.id,
      data: jsonData(entry.data),
      xid: BigInt(xid),
    })),
  });
};

/**
 * Whether a transaction's changes are visible in a database snapshot, given
 * as pg_current_snapshot's text `xmin:xmax:xip,…`
 */
export const visibleIn = (xid: bigint, snapshot: string): boolean => {
  const [xmin, xmax, running = ''] = snapshot.split(':');
  if (xid < BigInt(xmin)) return true;
  if (xid >= BigInt(xmax)) return false;
  return !running
    .split(',')
    .filter(Boolean)
    .some((other) => BigInt(other) === xid);
};

export interface PendingEntry {
  entity: string;
  entityId: string;
  data: Prisma.JsonValue;
  at: Date;
  xid: bigint | null;
  readAt: string | null;
  streamId: string | null;
}

export type PlannedEntry = Omit<PendingEntry, 'readAt'>;

/** The newest written state of a record already in the log */
export type Written = Pick<PendingEntry, 'data' | 'at'> & { xid: bigint };

const recordKey = (entity: string, entityId: string) =>
  `${entity}\u0000${entityId}`;

/**
 * The entries to chain for pending ones, in order. A snapshot entry read
 * before the newest write to its record committed holds an older state than
 * that write's entry, which may be chained before it: the write's entry
 * then follows it again, so the last entry of a record is always its newest
 * state. `written` holds, by record, the newest write already chained; it is
 * updated as entries are planned.
 */
export const planEntries = (
  pending: PendingEntry[],
  written: Map<string, Written>,
): PlannedEntry[] => {
  const planned: PlannedEntry[] = [];
  for (const { readAt, ...entry } of pending) {
    planned.push(entry);
    const key = recordKey(entry.entity, entry.entityId);
    if (entry.xid !== null) {
      written.set(key, { data: entry.data, at: entry.at, xid: entry.xid });
      continue;
    }
    const newest = readAt === null ? undefined : written.get(key);
    if (newest && !visibleIn(newest.xid, readAt as string)) {
      planned.push({ ...entry, ...newest, streamId: null });
    }
  }
  return planned;
};

export const CHAINER_LOCK = Prisma.sql`SELECT pg_advisory_xact_lock(hashtext('fkmtime-change-log-chainer'))`;

/** A snapshot's `begin`, written and chained in one transaction */
type Begin = {
  data: { resendId: string | null };
  streamId: string | null;
};

/**
 * Numbers and chains up to `limit` pending entries, oldest first, in its own
 * transaction. One chainer runs at a time, under a lock no writer takes.
 * Returns how many pending entries it took.
 *
 * With `begin`, it writes that snapshot `begin` and chains it with every
 * entry pending before it, so a `begin` never waits in change_log_pending
 * for a later chainer to move the stream to it.
 *
 * It only sees committed entries, and may chain an entry before an older
 * one still being written. Never for one record: a later write's entry is
 * written after the earlier write committed (lockRecords), so it has a
 * higher id and is never seen without the earlier one.
 */
export const chainPending = (
  db: DbService,
  limit = CHAIN_BATCH,
  begin?: Begin,
): Promise<number> =>
  db.$transaction(
    async (tx) => {
      await tx.$executeRaw(CHAINER_LOCK);
      if (begin) {
        await tx.changeLogPending.create({
          data: { entity: 'snapshot', entityId: 'begin', ...begin },
        });
      }
      const pending = await tx.changeLogPending.findMany({
        orderBy: { id: 'asc' },
        take: begin ? undefined : limit,
      });
      if (pending.length === 0) return 0;

      const read = pending.filter((row) => row.readAt !== null);
      const written = new Map<string, Written>();
      if (read.length > 0) {
        const rows = await tx.$queryRaw<
          Array<Written & { entity: string; entityId: string }>
        >`
          SELECT DISTINCT ON (e.entity, e.entity_id)
            e.entity, e.entity_id AS "entityId", e.data, e.at, e.xid
          FROM change_log_entry e
          JOIN unnest(${read.map((row) => row.entity)}::text[],
                      ${read.map((row) => row.entityId)}::text[])
            AS k(entity, entity_id)
            ON e.entity = k.entity AND e.entity_id = k.entity_id
          WHERE e.xid IS NOT NULL
          ORDER BY e.entity, e.entity_id, e.seq DESC`;
        for (const row of rows) {
          written.set(recordKey(row.entity, row.entityId), {
            data: row.data,
            at: row.at,
            xid: BigInt(row.xid),
          });
        }
      }
      const planned = planEntries(pending, written);

      const seqs = (
        await tx.$queryRaw<{ seq: bigint }[]>`
          SELECT nextval(pg_get_serial_sequence('change_log_entry', 'seq')) AS seq
          FROM generate_series(1, ${planned.length}::int)`
      )
        .map((row) => BigInt(row.seq))
        .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
      const last = await tx.changeLogEntry.findFirst({
        orderBy: { seq: 'desc' },
        select: { chain: true },
      });
      let chain = last?.chain ?? FIRST_PREVIOUS_CHAIN;
      const rows = planned.map((entry, i) => {
        const seq = seqs[i];
        chain = chainOf(chain, {
          seq: Number(seq),
          format: CHANGE_LOG_FORMAT,
          at: entry.at.toISOString(),
          entity: entry.entity,
          id: entry.entityId,
          data: entry.data,
        });
        return {
          seq,
          format: CHANGE_LOG_FORMAT,
          at: entry.at,
          entity: entry.entity,
          entityId: entry.entityId,
          data: jsonData(entry.data),
          chain,
          xid: entry.xid,
        };
      });
      await tx.changeLogEntry.createMany({ data: rows });
      await tx.changeLogPending.deleteMany({
        where: { id: { in: pending.map((row) => row.id) } },
      });

      // A snapshot's begin moves the stream to it once it has a seq
      for (const [i, entry] of planned.entries()) {
        if (entry.entity !== 'snapshot' || entry.entityId !== 'begin') {
          continue;
        }
        const ackedSeq = seqs[i] - 1n;
        if (entry.streamId) {
          const stream = {
            streamId: entry.streamId,
            ackedSeq,
            lastSentAt: null,
            lastAckAt: null,
            lastError: null,
          };
          await tx.cloudUplink.upsert({
            where: { id: 1 },
            create: { id: 1, ...stream },
            update: stream,
          });
        } else {
          await tx.cloudUplink.updateMany({
            where: { id: 1 },
            data: { ackedSeq, lastError: null },
          });
        }
      }
      return pending.length;
    },
    { timeout: CHAIN_TIMEOUT_MS },
  );

/** Chains every entry pending now */
export const chainAll = async (db: DbService): Promise<void> => {
  while ((await chainPending(db)) > 0);
};

/** Chains until the pending entry `id` is chained */
const chainThrough = async (db: DbService, id: bigint) => {
  while (await db.changeLogPending.findUnique({ where: { id } })) {
    await chainPending(db);
  }
};

export type ResendOutcome = 'written' | 'answered' | 'replaced';

export interface SnapshotHooks {
  /** Runs once the snapshot is at the front of the queue, before its begin */
  beforeBegin?: () => Promise<void>;
  /** Runs in each chunk's transaction, after it read its records */
  afterRead?: (entity: ChangeLogEntity) => Promise<void>;
}

/**
 * Writes one chunk of a snapshot: up to SNAPSHOT_CHUNK records of `entity`
 * after `after`, read in one database snapshot and logged with it. Returns
 * the last id it read, or null after the last chunk.
 */
const snapshotChunk = (
  db: DbService,
  entity: ChangeLogEntity,
  after: string | null,
  hooks: SnapshotHooks,
): Promise<string | null> =>
  db.$transaction(
    async (tx) => {
      // Repeatable read: every read of the chunk sees this snapshot
      const [{ snapshot }] = await tx.$queryRaw<{ snapshot: string }[]>`
        SELECT pg_current_snapshot()::text AS snapshot`;
      const records = await readRecords(tx, entity, {
        after,
        take: SNAPSHOT_CHUNK,
      });
      await hooks.afterRead?.(entity);
      await tx.changeLogPending.createMany({
        data: records.map(([id, data]) => ({
          entity,
          entityId: id,
          data: jsonData(data),
          readAt: snapshot,
        })),
      });
      return records.length < SNAPSHOT_CHUNK
        ? null
        : (records[records.length - 1][0] ?? null);
    },
    {
      isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead,
      timeout: SNAPSHOT_CHUNK_TIMEOUT_MS,
    },
  );

let snapshots: Promise<unknown> = Promise.resolve();

/**
 * Runs `run` once every snapshot started before it has finished. One
 * snapshot's entries must not land between another's `begin` and `end`, and
 * a snapshot holds no lock that would keep a second one out.
 */
const oneSnapshotAtATime = <T>(run: () => Promise<T>): Promise<T> => {
  const result = snapshots.then(run);
  snapshots = result.catch(() => undefined);
  return result;
};

/**
 * Writes a snapshot of every record, between a `begin` entry (carrying the
 * resend request it answers, if any) and an `end` entry, and chains it.
 *
 * It holds no lock writers take: it reads in chunks, each in its own
 * transaction, while writes go on. Two rules keep the log's last entry of
 * every record its newest state:
 * - `begin` is chained before the first read, so a write the snapshot
 *   doesn't see is chained after `begin`, and the cloud counts its record
 *   as seen by the snapshot;
 * - an entry read before a write that is chained before it is followed
 *   again by that write's entry (planEntries).
 */
const writeSnapshot = async (
  db: DbService,
  begin: { streamId: string | null; resendId: string | null },
  hooks: SnapshotHooks = {},
) => {
  await hooks.beforeBegin?.();
  // The backlog in batches first, so the transaction writing begin is short
  while ((await chainPending(db)) === CHAIN_BATCH);
  await chainPending(db, CHAIN_BATCH, {
    data: { resendId: begin.resendId },
    streamId: begin.streamId,
  });
  for (const entity of CHANGE_LOG_ENTITIES) {
    let after: string | null = null;
    do {
      after = await snapshotChunk(db, entity, after, hooks);
    } while (after !== null);
  }
  const { id: endId } = await db.changeLogPending.create({
    data: { entity: 'snapshot', entityId: 'end', data: Prisma.DbNull },
  });
  await chainThrough(db, endId);
};

const writeStream = async (db: DbService, hooks?: SnapshotHooks) => {
  const streamId = randomUUID();
  await writeSnapshot(db, { streamId, resendId: null }, hooks);
  return streamId;
};

/**
 * Starts a new stream: a new stream id, sent from a snapshot of every
 * record. Nothing before the snapshot is sent on it.
 */
export const startStream = (
  db: DbService,
  hooks?: SnapshotHooks,
): Promise<string> => oneSnapshotAtATime(() => writeStream(db, hooks));

/** The seq of the snapshot `begin` answering a resend request, once chained */
const resendBegin = async (db: DbService, resendId: string) => {
  const [answered] = await db.$queryRaw<{ id: bigint }[]>`
    SELECT id FROM change_log_pending
    WHERE entity = 'snapshot' AND entity_id = 'begin'
      AND data->>'resendId' = ${resendId}
    UNION ALL
    SELECT NULL FROM change_log_entry
    WHERE entity = 'snapshot' AND entity_id = 'begin'
      AND data->>'resendId' = ${resendId}
    LIMIT 1`;
  if (!answered) return null;
  if (answered.id !== null) await chainThrough(db, BigInt(answered.id));
  return (
    await db.changeLogEntry.findFirstOrThrow({
      where: {
        entity: 'snapshot',
        entityId: 'begin',
        data: { path: ['resendId'], equals: resendId },
      },
      select: { seq: true },
    })
  ).seq;
};

/**
 * Answers a resend request on the stream it was asked for: writes a snapshot
 * and sends from it, keeping the stream id. Returns the seq of its `begin`:
 * - `written`: it wrote the snapshot;
 * - `answered`: the request was already answered, nothing changes;
 * - `replaced`: the stream was replaced while the request waited, so it gets
 *   no snapshot and a null seq; the new stream began with one.
 */
export const resendSnapshot = (
  db: DbService,
  resendId: string,
  streamId: string,
  hooks?: SnapshotHooks,
): Promise<{ seq: bigint | null; outcome: ResendOutcome }> =>
  oneSnapshotAtATime(async () => {
    const stream = await db.cloudUplink.findUnique({ where: { id: 1 } });
    if (!stream) throw new Error('No change log stream to resend on');
    if (stream.streamId !== streamId) {
      logger.log(`Skipped resend ${resendId}: its stream was replaced`);
      return { seq: null, outcome: 'replaced' };
    }
    const answered = await resendBegin(db, resendId);
    if (answered !== null) return { seq: answered, outcome: 'answered' };
    await writeSnapshot(db, { streamId: null, resendId }, hooks);
    const seq = await resendBegin(db, resendId);
    if (seq === null) throw new Error('The resend snapshot was not written');
    return { seq, outcome: 'written' };
  });

/**
 * Starts the log's first stream, unless it has one. Also starts a new one
 * when the last snapshot never finished (the server stopped while writing
 * it), so the cloud gets a whole one.
 */
export const ensureStream = (db: DbService): Promise<void> =>
  oneSnapshotAtATime(async () => {
    await chainAll(db);
    const stream = await db.cloudUplink.findUnique({ where: { id: 1 } });
    const lastMarker = await db.changeLogEntry.findFirst({
      where: { entity: 'snapshot' },
      orderBy: { seq: 'desc' },
      select: { entityId: true },
    });
    if (stream && lastMarker?.entityId !== 'begin') return;
    await writeStream(db);
  });

/**
 * Whether each entry's chain follows from the one before, from the first
 * entry or from `previousChain`. Returns the seq of the first that doesn't,
 * or null when all do.
 */
export const firstBrokenLink = (
  rows: EntryRow[],
  previousChain = FIRST_PREVIOUS_CHAIN,
): bigint | null => {
  let chain = previousChain;
  for (const row of rows) {
    chain = chainOf(chain, entryJson(row));
    if (chain !== row.chain) return row.seq;
  }
  return null;
};
