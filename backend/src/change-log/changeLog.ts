import { createHash, randomUUID } from 'crypto';
import { Competition as Wcif } from 'wcif-helpers';

import { INCLUDING_REMOVED } from '../db/db.service';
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

/**
 * Taken by every transaction that writes entries, held until it commits, so
 * entries are numbered in the order their transactions commit
 */
const lockLog = (db: Db) =>
  db.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('fkmtime-change-log'))`;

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

/** Reads each record as it now stands; null for one that is gone */
const readRecords = async (
  db: Db,
  entity: ChangeLogEntity,
  ids: string[] | 'all',
): Promise<Array<[string, Data]>> => {
  const where = ids === 'all' ? {} : { id: { in: ids } };
  switch (entity) {
    case 'competition': {
      const competitions = await db.competition.findMany({
        where: ids === 'all' ? {} : { wcaId: { in: ids } },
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
      return (await db.room.findMany({ where })).map((room) => [
        room.id,
        serializeRoom(room),
      ]);
    case 'device':
      return (
        await db.device.findMany({
          where,
          select: { id: true, ...deviceSelect },
        })
      ).map((device) => [device.id, serializeDevice(device)]);
    case 'person':
      return (await db.person.findMany({ where, include: personInclude })).map(
        (person) => [person.id, serializePerson(person)],
      );
    case 'staffActivity':
      return (await db.staffActivity.findMany({ where })).map((activity) => [
        activity.id,
        serializeStaffActivity(activity),
      ]);
    case 'result': {
      const results = await db.result.findMany({
        where: { ...where, ...INCLUDING_REMOVED },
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
          where,
          include: noteworthyIncidentInclude,
        })
      ).map((incident) => [incident.id, serializeNoteworthyIncident(incident)]);
    case 'warning':
      return (await db.warning.findMany({ where })).map((warning) => [
        warning.id,
        serializeWarning(warning),
      ]);
    case 'manualIncident':
      return (await db.manualIncident.findMany({ where })).map((incident) => [
        incident.id,
        serializeManualIncident(incident),
      ]);
  }
};

const byId = ([a]: [string, Data], [b]: [string, Data]) =>
  a < b ? -1 : a > b ? 1 : 0;

/**
 * Appends entries to the log, numbered and chained after the last one.
 * Call with the log's lock held.
 */
const appendEntries = async (
  db: Db,
  entries: Array<{ entity: string; id: string; data: Data }>,
): Promise<bigint[]> => {
  if (entries.length === 0) return [];
  const seqs = (
    await db.$queryRaw<{ seq: bigint }[]>`
      SELECT nextval(pg_get_serial_sequence('change_log_entry', 'seq')) AS seq
      FROM generate_series(1, ${entries.length}::int)`
  )
    .map((row) => BigInt(row.seq))
    .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  const last = await db.changeLogEntry.findFirst({
    orderBy: { seq: 'desc' },
    select: { chain: true },
  });
  let chain = last?.chain ?? FIRST_PREVIOUS_CHAIN;
  const at = new Date();
  const rows = entries.map((entry, i) => {
    chain = chainOf(chain, {
      seq: Number(seqs[i]),
      format: CHANGE_LOG_FORMAT,
      at: at.toISOString(),
      entity: entry.entity,
      id: entry.id,
      data: entry.data,
    });
    return {
      seq: seqs[i],
      format: CHANGE_LOG_FORMAT,
      at,
      entity: entry.entity,
      entityId: entry.id,
      data:
        entry.data === null
          ? Prisma.DbNull
          : (entry.data as Prisma.InputJsonValue),
      chain,
    };
  });
  await db.changeLogEntry.createMany({ data: rows });
  return seqs;
};

/**
 * Appends a snapshot of every record, between a `begin` entry (carrying the
 * resend request it answers, if any) and an `end` entry. Returns the seq of
 * `begin`. Call with the log's lock held.
 */
const writeSnapshot = async (
  db: Db,
  resendId: string | null,
): Promise<bigint> => {
  const records: Array<{ entity: string; id: string; data: Data }> = [
    { entity: 'snapshot', id: 'begin', data: { resendId } },
  ];
  for (const entity of CHANGE_LOG_ENTITIES) {
    for (const [id, data] of (await readRecords(db, entity, 'all')).sort(
      byId,
    )) {
      records.push({ entity, id, data });
    }
  }
  records.push({ entity: 'snapshot', id: 'end', data: null });
  const [begin] = await appendEntries(db, records);
  return begin;
};

/**
 * Starts a new stream: a new stream id, sent from a snapshot of every
 * record. Nothing before the snapshot is sent on it.
 */
export const startStream = async (db: Db): Promise<string> => {
  await lockLog(db);
  const begin = await writeSnapshot(db, null);
  const streamId = randomUUID();
  const stream = {
    streamId,
    ackedSeq: begin - 1n,
    lastSentAt: null,
    lastAckAt: null,
    lastError: null,
  };
  await db.cloudUplink.upsert({
    where: { id: 1 },
    create: { id: 1, ...stream },
    update: stream,
  });
  return streamId;
};

/**
 * Answers a resend request on the current stream: writes a snapshot and
 * sends from it, keeping the stream id. Returns the seq of its `begin`. A
 * request already answered gets the seq of its snapshot, and nothing changes.
 */
export const resendSnapshot = async (
  db: Db,
  resendId: string,
): Promise<bigint> => {
  await lockLog(db);
  if (!(await db.cloudUplink.findUnique({ where: { id: 1 } }))) {
    throw new Error('No change log stream to resend on');
  }
  const answered = await db.changeLogEntry.findFirst({
    where: {
      entity: 'snapshot',
      entityId: 'begin',
      data: { path: ['resendId'], equals: resendId },
    },
    select: { seq: true },
  });
  if (answered) return answered.seq;
  const begin = await writeSnapshot(db, resendId);
  await db.cloudUplink.update({
    where: { id: 1 },
    data: { ackedSeq: begin - 1n, lastError: null },
  });
  return begin;
};

/** Starts the log's first stream, unless it has one */
export const ensureStream = async (db: Db): Promise<void> => {
  await lockLog(db);
  if (!(await db.cloudUplink.findUnique({ where: { id: 1 } }))) {
    await startStream(db);
  }
};

/**
 * Writes an entry for each record in `changes` as it now stands, or with
 * null data once it is gone. Call it in the transaction that made the
 * changes, after them: it waits for every other transaction writing entries
 * to commit, then reads the records. Entries written before the first
 * stream starts are covered by its snapshot.
 */
export const logChanges = async (db: Db, changes: Changes): Promise<void> => {
  const requested = CHANGE_LOG_ENTITIES.flatMap((entity) => {
    const ids = [...new Set(changes[entity] ?? [])].sort();
    return ids.length > 0 ? [{ entity, ids }] : [];
  });
  if (requested.length === 0) return;
  await lockLog(db);
  const entries: Array<{ entity: string; id: string; data: Data }> = [];
  for (const { entity, ids } of requested) {
    const found = new Map(await readRecords(db, entity, ids));
    for (const id of ids) {
      entries.push({ entity, id, data: found.get(id) ?? null });
    }
  }
  await appendEntries(db, entries);
};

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
