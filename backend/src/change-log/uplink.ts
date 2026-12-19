import type { ChangeAck } from '../cloud-contract/types';
import {
  canonicalJson,
  EntryJson,
  FIRST_PREVIOUS_CHAIN,
  ResendOutcome,
} from './changeLog';

/** At most this many entries per batch */
export const MAX_BATCH_ENTRIES = 500;
/** A batch's body stays under this, unless it holds one larger entry */
export const MAX_BATCH_BYTES = 1_000_000;
/** With nothing to send, an empty batch goes out this often */
export const HEARTBEAT_MS = 30_000;
/** How often the log is checked for entries to send */
export const POLL_MS = 1_000;
export const FIRST_BACKOFF_MS = 1_000;
export const MAX_BACKOFF_MS = 60_000;
/** While the cloud keeps refusing the same changes */
export const MAX_REFUSED_BACKOFF_MS = 15 * 60 * 1000;
/** After an answer that needs a person or a new release */
export const BLOCKED_RETRY_MS = 60 * 60 * 1000;
const REQUEST_TIMEOUT_MS = 30_000;
/** At most one snapshot for a resend request this often */
export const RESEND_GAP_MS = 5 * 60 * 1000;

export const CHANGES_PATH = '/api/venue/v1/changes';

export interface UplinkStream {
  streamId: string;
  ackedSeq: bigint;
}

export interface UplinkRow {
  entry: EntryJson;
  chain: string;
}

/** What the uplink reads and writes in the venue's database */
export interface UplinkStore {
  stream(): Promise<UplinkStream | null>;
  competitionId(): Promise<string | null>;
  /** Entries after `seq`, in order */
  entriesAfter(seq: bigint, take: number): Promise<UplinkRow[]>;
  /** The chain of the last entry at or before `seq`; null if there is none */
  chainAt(seq: bigint): Promise<string | null>;
  /** The seq before the current stream's first snapshot */
  streamStart(): Promise<bigint>;
  /** Moves the stream's acknowledged seq, unless the stream has changed */
  acknowledge(streamId: string, ack: bigint, at: Date): Promise<void>;
  setError(error: string | null): Promise<void>;
  /** Starts a new stream from a snapshot */
  startStream(): Promise<void>;
  /**
   * Writes a snapshot answering a resend request for `streamId`, unless the
   * request was already answered or the stream has been replaced
   */
  resend(resendId: string, streamId: string): Promise<ResendOutcome>;
}

export interface UplinkAuth {
  isConfigured(): boolean;
  origin(): string;
  getToken(): Promise<string>;
  invalidateToken(): void;
}

export interface UplinkDeps {
  store: UplinkStore;
  auth: UplinkAuth;
  fetch: typeof fetch;
  now: () => number;
  log?: (message: string) => void;
}

export interface BuiltBatch {
  body: string;
  fromChain: string;
  fromSeq: number;
  toSeq: number;
  toChain: string | null;
  entries: number;
}

/**
 * A batch's body. Each entry is the canonical JSON its chain was computed
 * over, byte for byte.
 */
export const batchBody = (
  header: {
    competitionId: string;
    streamId: string;
    fromSeq: number;
    toSeq: number;
    toChain: string | null;
    fromChain: string;
  },
  entryTexts: string[],
): string =>
  `${JSON.stringify({ ...header, generation: 1 }).slice(0, -1)},"entries":[${entryTexts.join(',')}]}`;

/**
 * The batch after `ackedSeq`: up to `maxEntries` entries and `maxBytes`,
 * always at least one entry when there is any; an empty batch when there is
 * none. `chainAtAcked` is the chain of the last entry at or before
 * `ackedSeq`.
 */
export const buildBatch = (
  competitionId: string,
  stream: UplinkStream,
  rows: UplinkRow[],
  chainAtAcked: string | null,
  maxEntries: number,
  maxBytes = MAX_BATCH_BYTES,
): BuiltBatch => {
  const fromSeq = Number(stream.ackedSeq) + 1;
  const fromChain = chainAtAcked ?? FIRST_PREVIOUS_CHAIN;
  const header = (toSeq: number, toChain: string | null) => ({
    competitionId,
    streamId: stream.streamId,
    fromSeq,
    toSeq,
    toChain,
    fromChain,
  });
  const texts: string[] = [];
  let entryBytes = 0;
  let toSeq = Number(stream.ackedSeq);
  let toChain = toSeq === 0 ? null : chainAtAcked;
  for (const row of rows.slice(0, maxEntries)) {
    const text = canonicalJson(row.entry);
    const bytes = Buffer.byteLength(text) + (texts.length > 0 ? 1 : 0);
    const headerBytes = Buffer.byteLength(
      batchBody(header(row.entry.seq, row.chain), []),
    );
    if (texts.length > 0 && headerBytes + entryBytes + bytes > maxBytes) {
      break;
    }
    texts.push(text);
    entryBytes += bytes;
    toSeq = row.entry.seq;
    toChain = row.chain;
  }
  const body = batchBody(header(toSeq, toChain), texts);
  return { body, fromSeq, fromChain, toSeq, toChain, entries: texts.length };
};

/** 1 s, doubling to 60 s */
export const backoffMs = (failures: number) =>
  Math.min(FIRST_BACKOFF_MS * 2 ** Math.max(failures - 1, 0), MAX_BACKOFF_MS);

/**
 * After the cloud refused the batch from the same entry `refusals` times in
 * a row: 1 s, doubling past a minute to 15 minutes. A cloud that refuses the
 * same changes again and again won't take them sooner for being asked more.
 */
export const refusedBackoffMs = (refusals: number) =>
  Math.min(
    FIRST_BACKOFF_MS * 2 ** Math.max(refusals - 1, 0),
    MAX_REFUSED_BACKOFF_MS,
  );

/** Retry-After in ms, as seconds or an HTTP date; null if absent */
export const retryAfterMs = (value: string | null, now: number) => {
  if (!value) return null;
  const ms = /^\d+$/.test(value.trim())
    ? Number(value) * 1000
    : Date.parse(value) - now;
  if (!Number.isFinite(ms)) return null;
  return Math.min(Math.max(ms, 0), BLOCKED_RETRY_MS);
};

const BLOCKED_MESSAGES: Record<string, string> = {
  COMPETITION_MISMATCH: 'this panel is registered for another competition',
  STREAM_REPLACED:
    "another FKMTime instance is sending this competition's data",
  PANEL_REVOKED: 'credentials refused or panel revoked',
  NO_COMPETITION: 'this panel is not linked to a competition',
  NOT_A_VENUE_PANEL: "these credentials are not a venue panel's",
  GENERATION_UNSUPPORTED: 'needs a newer FKMTime release',
};

const CREDENTIALS_REFUSED = 'credentials refused or panel revoked';
const UNREACHABLE = "can't reach the FKMTime cloud";
const CLOUD_PROBLEMS = 'the FKMTime cloud is having problems';
const REFUSED = 'the FKMTime cloud refused the changes';
const CHAINS_DIFFER =
  "the FKMTime cloud's copy differs from this one, even after sending it again";

const isAck = (value: unknown): value is ChangeAck => {
  if (!value || typeof value !== 'object') return false;
  const { ack, ackChain, resend, rejected } = value as Record<string, unknown>;
  return (
    (ack === null || (Number.isSafeInteger(ack) && (ack as number) >= 0)) &&
    (ackChain === undefined ||
      ackChain === null ||
      typeof ackChain === 'string') &&
    (resend === null ||
      (typeof resend === 'object' &&
        typeof (resend as { id?: unknown }).id === 'string')) &&
    (rejected === undefined ||
      (Array.isArray(rejected) && rejected.every(Number.isSafeInteger)))
  );
};

/**
 * Sends the change log to the FKMTime cloud: one batch at a time, from the
 * entry after the last acknowledged one. `step` sends at most one request
 * and returns how long to wait before the next step.
 */
export class Uplink {
  /** Entries the cloud refused since the start */
  rejected = 0;
  private failures = 0;
  private retriedAuth = false;
  /** When a new stream last started because the cloud's chain differed */
  private divergedAt: number | null = null;
  private resentAt: number | null = null;
  private maxEntries = MAX_BATCH_ENTRIES;
  private lastPostAt: number | null = null;
  private blockedUntil = 0;
  /** Blocked because the cloud couldn't read a batch: a retry sends it again */
  private brokenBatch = false;
  /** The stream and first entry of the batch the cloud refused last */
  private refusedBatch: string | null = null;
  /** How many times in a row the cloud refused that batch */
  private refusals = 0;
  /** The stream the last step saw */
  private streamId: string | null = null;
  /** The resend request last skipped as too soon, logged once */
  private skippedResendId: string | null = null;
  /** undefined until the first write, so a stale error is cleared */
  private lastError: string | null | undefined = undefined;
  private inFlight: AbortController | null = null;

  constructor(private readonly deps: UplinkDeps) {}

  abort() {
    this.inFlight?.abort();
  }

  /**
   * Sends on the next step: forgets the backoff, and an hour's stop unless
   * the cloud couldn't read the last batch (the same batch would go again)
   */
  retry() {
    this.failures = 0;
    this.refusals = 0;
    if (!this.brokenBatch) this.blockedUntil = 0;
  }

  /**
   * Whether a retry would send sooner. Not while stopped because the cloud
   * couldn't read the last batch: a retry keeps that stop.
   */
  get canRetry(): boolean {
    return !(this.brokenBatch && this.deps.now() < this.blockedUntil);
  }

  async step(): Promise<number> {
    const { store, auth, now } = this.deps;
    if (!auth.isConfigured()) {
      this.lastPostAt = null;
      return POLL_MS;
    }
    const [stream, competitionId] = await Promise.all([
      store.stream(),
      store.competitionId(),
    ]);
    if (stream && stream.streamId !== this.streamId) {
      // A new stream (an import, or a snapshot after a differing chain)
      // clears the stored error and sends something new: a stop for the
      // old stream doesn't hold for it
      this.streamId = stream.streamId;
      this.lastError = undefined;
      this.blockedUntil = 0;
      this.brokenBatch = false;
    }
    if (now() < this.blockedUntil) {
      return Math.min(this.blockedUntil - now(), POLL_MS * 60);
    }
    if (!stream || !competitionId) return POLL_MS;

    const rows = await store.entriesAfter(stream.ackedSeq, this.maxEntries);
    // A stream started while the entries were read: they may belong to it
    const after = await store.stream();
    if (
      after?.streamId !== stream.streamId ||
      after.ackedSeq !== stream.ackedSeq
    ) {
      return 0;
    }
    if (
      rows.length === 0 &&
      this.lastPostAt !== null &&
      now() - this.lastPostAt < HEARTBEAT_MS
    ) {
      return Math.min(HEARTBEAT_MS - (now() - this.lastPostAt), POLL_MS);
    }
    const chainAtAcked =
      stream.ackedSeq > 0n ? await store.chainAt(stream.ackedSeq) : null;
    const batch = buildBatch(
      competitionId,
      stream,
      rows,
      chainAtAcked,
      this.maxEntries,
    );
    return this.send(stream, batch);
  }

  private async send(stream: UplinkStream, batch: BuiltBatch) {
    const { auth, now } = this.deps;
    let token: string;
    try {
      token = await auth.getToken();
    } catch (e) {
      // The token endpoint refuses the client's credentials with 400 or 401
      if (/status 40[01]\b/.test(String(e))) {
        return this.block(CREDENTIALS_REFUSED);
      }
      return this.fail(
        UNREACHABLE,
        null,
        `could not get a token: ${String(e)}`,
      );
    }

    let response: Response;
    let text: string;
    const controller = new AbortController();
    this.inFlight = controller;
    const timeout = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
    try {
      response = await this.deps.fetch(`${auth.origin()}${CHANGES_PATH}`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: batch.body,
        signal: controller.signal,
      });
      text = await response.text();
    } catch (e) {
      return this.fail(UNREACHABLE, null, String(e));
    } finally {
      clearTimeout(timeout);
      this.inFlight = null;
    }

    if (response.status === 401) {
      if (this.retriedAuth) {
        this.retriedAuth = false;
        return this.fail(CREDENTIALS_REFUSED, null);
      }
      this.retriedAuth = true;
      auth.invalidateToken();
      return 0;
    }
    if (response.status === 413) {
      if (batch.entries > 1) {
        this.maxEntries = Math.max(Math.floor(batch.entries / 2), 1);
        return 0;
      }
      return this.fail('a change is too large for the FKMTime cloud', null);
    }
    if (response.status === 429 || response.status >= 500) {
      const retryAfter = retryAfterMs(
        response.headers.get('retry-after'),
        now(),
      );
      return this.fail(
        CLOUD_PROBLEMS,
        retryAfter === null ? null : Math.max(retryAfter, FIRST_BACKOFF_MS),
        `the cloud answered ${response.status}`,
      );
    }
    if (response.status === 400 && errorCode(text) === 'INVALID_BATCH') {
      // The batch itself is broken: sending it again won't help. A 400
      // without the cloud's code may come from a proxy on the way, and is
      // retried like any other refusal.
      const blocked = await this.block(
        'FKMTime sent changes the cloud could not read',
        `the cloud answered 400: ${text.slice(0, 200)}`,
      );
      this.brokenBatch = true;
      return blocked;
    }
    if (
      response.status === 403 ||
      response.status === 409 ||
      response.status === 422
    ) {
      const code = errorCode(text);
      if (response.status === 422 && code === 'CHAIN_MISMATCH') {
        const { ack } = (parseJson(text) ?? {}) as { ack?: unknown };
        return this.diverged(
          `the cloud refused the chain after ${String(ack)}`,
        );
      }
      // Every batch carries fromChain, so a cloud asking for it reads the
      // batch another way: a new stream would be refused the same way
      if (
        response.status === 422 &&
        (code === 'FORMAT_UNSUPPORTED' || code === 'FROM_CHAIN_REQUIRED')
      ) {
        return this.block(
          'needs a newer cloud or FKMTime release',
          `the cloud answered 422 ${code}`,
        );
      }
      if (response.status !== 422 || code === 'GENERATION_UNSUPPORTED') {
        return this.block(
          (code && BLOCKED_MESSAGES[code]) ?? REFUSED,
          `the cloud answered ${response.status} ${code ?? ''}`.trim(),
        );
      }
    }
    if (response.status !== 200) {
      return this.refuse(
        stream,
        batch,
        REFUSED,
        `the cloud answered ${response.status}: ${text.slice(0, 200)}`,
      );
    }

    const answer = parseJson(text);
    if (!isAck(answer)) {
      return this.fail(
        "the FKMTime cloud sent an answer this version of FKMTime can't read",
        null,
      );
    }
    return this.handleAck(stream, batch, answer);
  }

  private async handleAck(
    stream: UplinkStream,
    batch: BuiltBatch,
    answer: ChangeAck,
  ): Promise<number> {
    const { store, now } = this.deps;
    this.lastPostAt = now();
    this.retriedAuth = false;
    this.brokenBatch = false;
    this.maxEntries = MAX_BATCH_ENTRIES;

    if (answer.rejected?.length) {
      this.rejected += answer.rejected.length;
      this.deps.log?.(
        `The cloud rejected entries ${answer.rejected.join(', ')}`,
      );
    }

    let progressed = false;
    if (answer.ack !== null) {
      const ack = BigInt(answer.ack);
      const chainAgrees =
        typeof answer.ackChain === 'string'
          ? ((await store.chainAt(ack)) ?? FIRST_PREVIOUS_CHAIN) ===
            answer.ackChain
          : null;
      // The cloud holds history this log doesn't (the database was restored
      // or replaced)
      // Nothing before the stream's snapshot is sent on it
      const rewinds = ack < stream.ackedSeq;
      if (
        answer.ack > batch.toSeq ||
        chainAgrees === false ||
        (rewinds && (!chainAgrees || ack < (await store.streamStart())))
      ) {
        return this.diverged(`the cloud's chain at ${answer.ack} differs`);
      }
      if (rewinds) {
        // The cloud has less than this log counts as sent, on the same chain:
        // a resend snapshot moved the stream past entries not sent yet, or
        // the cloud lost some. Send again from the cloud's ack.
        this.deps.log?.(
          `Cloud uplink: the cloud has up to ${answer.ack}, not ${stream.ackedSeq}; sending from there`,
        );
        progressed = true;
      } else {
        progressed = ack > stream.ackedSeq;
      }
      await store.acknowledge(stream.streamId, ack, new Date(now()));
    }
    if (answer.resend) {
      if (this.resentAt !== null && now() - this.resentAt < RESEND_GAP_MS) {
        if (this.skippedResendId !== answer.resend.id) {
          this.skippedResendId = answer.resend.id;
          this.deps.log?.(
            'Cloud uplink: the cloud asked for a resend again too soon',
          );
        }
      } else {
        const outcome = await store.resend(answer.resend.id, stream.streamId);
        if (outcome === 'written') this.resentAt = now();
        // A replaced stream began with its own snapshot
        if (outcome !== 'answered') progressed = true;
      }
    }
    if (batch.entries > 0 && !progressed) {
      return this.refuse(
        stream,
        batch,
        "the FKMTime cloud didn't take the changes",
      );
    }
    this.failures = 0;
    this.refusals = 0;
    this.refusedBatch = null;
    await this.setError(null);
    return 0;
  }

  /**
   * Starts a new stream from a snapshot. When the cloud's chain differed
   * within the last hour already, waits an hour instead, so a cloud that
   * never agrees doesn't get a snapshot on every request.
   */
  private async diverged(why: string) {
    const { now } = this.deps;
    this.failures = 0;
    if (
      this.divergedAt !== null &&
      now() - this.divergedAt < BLOCKED_RETRY_MS
    ) {
      return this.block(CHAINS_DIFFER, `${why} again`);
    }
    this.divergedAt = now();
    this.deps.log?.(`Cloud uplink: ${why}; starting a new stream`);
    await this.deps.store.startStream();
    await this.setError(null);
    return 0;
  }

  /** Retries after a backoff, or after `retryAfter` */
  private async fail(
    error: string,
    retryAfter: number | null,
    detail?: string,
  ) {
    this.failures++;
    if (detail) this.deps.log?.(`Cloud uplink: ${detail}`);
    await this.setError(error);
    return retryAfter ?? backoffMs(this.failures);
  }

  /**
   * Retries after a backoff that keeps growing, past the usual minute, while
   * the cloud refuses the batch from the same entry
   */
  private async refuse(
    stream: UplinkStream,
    batch: BuiltBatch,
    error: string,
    detail?: string,
  ) {
    const refused = `${stream.streamId}:${batch.fromSeq}`;
    this.refusals = refused === this.refusedBatch ? this.refusals + 1 : 1;
    this.refusedBatch = refused;
    return this.fail(error, refusedBackoffMs(this.refusals), detail);
  }

  /** Stops until an hour has passed */
  private async block(error: string, detail?: string) {
    if (detail) this.deps.log?.(`Cloud uplink: ${detail}`);
    this.brokenBatch = false;
    this.blockedUntil = this.deps.now() + BLOCKED_RETRY_MS;
    await this.setError(error);
    return BLOCKED_RETRY_MS;
  }

  private async setError(error: string | null) {
    if (error === this.lastError) return;
    this.lastError = error;
    if (error) this.deps.log?.(`Cloud uplink: ${error}`);
    await this.deps.store.setError(error);
  }
}

const parseJson = (text: string): unknown => {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
};

/** The `code` of the cloud's error body */
const errorCode = (text: string): string | null => {
  const code = (parseJson(text) as { code?: unknown } | null)?.code;
  return typeof code === 'string' ? code : null;
};
