import type { ChangeAck } from '../cloud-contract/types';
import { canonicalJson, EntryJson } from './changeLog';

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
/** After an answer that needs a person or a new release */
export const BLOCKED_RETRY_MS = 60 * 60 * 1000;
const REQUEST_TIMEOUT_MS = 30_000;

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
  /** The chain of the entry at `seq`; null if there is none */
  chainAt(seq: bigint): Promise<string | null>;
  /** Moves the stream's acknowledged seq, unless the stream has changed */
  acknowledge(streamId: string, ack: bigint, at: Date): Promise<void>;
  setError(error: string | null): Promise<void>;
  /** Starts a new stream from a snapshot */
  startStream(): Promise<void>;
  /** Writes a snapshot answering a resend request */
  resend(resendId: string): Promise<void>;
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
  },
  entryTexts: string[],
): string =>
  `${JSON.stringify({ ...header, generation: 1 }).slice(0, -1)},"entries":[${entryTexts.join(',')}]}`;

/**
 * The batch after `ackedSeq`: up to `maxEntries` entries and `maxBytes`,
 * always at least one entry when there is any; an empty batch when there is
 * none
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
  const header = (toSeq: number, toChain: string | null) => ({
    competitionId,
    streamId: stream.streamId,
    fromSeq,
    toSeq,
    toChain,
  });
  const texts: string[] = [];
  let toSeq = Number(stream.ackedSeq);
  let toChain = toSeq === 0 ? null : chainAtAcked;
  let body = batchBody(header(toSeq, toChain), texts);
  for (const row of rows.slice(0, maxEntries)) {
    const text = canonicalJson(row.entry);
    const next = batchBody(header(row.entry.seq, row.chain), [...texts, text]);
    if (texts.length > 0 && Buffer.byteLength(next) > maxBytes) break;
    texts.push(text);
    toSeq = row.entry.seq;
    toChain = row.chain;
    body = next;
  }
  return { body, fromSeq, toSeq, toChain, entries: texts.length };
};

/** 1 s, doubling to 60 s */
export const backoffMs = (failures: number) =>
  Math.min(FIRST_BACKOFF_MS * 2 ** Math.max(failures - 1, 0), MAX_BACKOFF_MS);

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
  GENERATION_UNSUPPORTED: 'needs a newer FKMTime release',
};

const CREDENTIALS_REFUSED = 'credentials refused or panel revoked';

const isAck = (value: unknown): value is ChangeAck => {
  if (!value || typeof value !== 'object') return false;
  const { ack, ackChain, resend, rejected } = value as Record<string, unknown>;
  return (
    (ack === null || Number.isSafeInteger(ack)) &&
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
  private maxEntries = MAX_BATCH_ENTRIES;
  private lastPostAt: number | null = null;
  private blockedUntil = 0;
  /** undefined until the first write, so a stale error is cleared */
  private lastError: string | null | undefined = undefined;
  private inFlight: AbortController | null = null;

  constructor(private readonly deps: UplinkDeps) {}

  abort() {
    this.inFlight?.abort();
  }

  async step(): Promise<number> {
    const { store, auth, now } = this.deps;
    if (!auth.isConfigured()) {
      this.lastPostAt = null;
      return POLL_MS;
    }
    if (now() < this.blockedUntil) {
      return Math.min(this.blockedUntil - now(), POLL_MS * 60);
    }
    const [stream, competitionId] = await Promise.all([
      store.stream(),
      store.competitionId(),
    ]);
    if (!stream || !competitionId) return POLL_MS;

    const rows = await store.entriesAfter(stream.ackedSeq, this.maxEntries);
    if (
      rows.length === 0 &&
      this.lastPostAt !== null &&
      now() - this.lastPostAt < HEARTBEAT_MS
    ) {
      return Math.min(HEARTBEAT_MS - (now() - this.lastPostAt), POLL_MS);
    }
    const chainAtAcked =
      rows.length === 0 && stream.ackedSeq > 0n
        ? await store.chainAt(stream.ackedSeq)
        : null;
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
      return this.fail(`could not get a token: ${String(e)}`, null);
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
      return this.fail(`could not reach the cloud: ${String(e)}`, null);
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
      return this.fail('an entry is too large for the cloud', null);
    }
    if (response.status === 429 || response.status >= 500) {
      return this.fail(
        `the cloud answered ${response.status}`,
        retryAfterMs(response.headers.get('retry-after'), now()),
      );
    }
    if (
      response.status === 403 ||
      response.status === 409 ||
      response.status === 422
    ) {
      const code = errorCode(text);
      if (response.status === 422 && code === 'FORMAT_UNSUPPORTED') {
        return this.block('needs a newer cloud or FKMTime release');
      }
      if (response.status !== 422 || code === 'GENERATION_UNSUPPORTED') {
        return this.block(
          (code && BLOCKED_MESSAGES[code]) ??
            `the cloud refused the data (${code ?? response.status})`,
        );
      }
    }
    if (response.status !== 200) {
      return this.fail(`the cloud answered ${response.status}`, null);
    }

    const answer = parseJson(text);
    if (!isAck(answer)) {
      return this.fail("the cloud gave an answer it can't read", null);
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
    this.failures = 0;
    this.retriedAuth = false;
    this.maxEntries = MAX_BATCH_ENTRIES;

    if (answer.rejected?.length) {
      this.rejected += answer.rejected.length;
      this.deps.log?.(
        `The cloud rejected entries ${answer.rejected.join(', ')}`,
      );
    }

    if (answer.ack !== null) {
      const ack = BigInt(answer.ack);
      // The cloud holds history this log doesn't: the database was
      // restored or replaced
      const diverged =
        answer.ack > batch.toSeq ||
        (typeof answer.ackChain === 'string' &&
          (ack === 0n ? null : await store.chainAt(ack)) !== answer.ackChain);
      if (diverged) {
        this.deps.log?.(
          `The cloud's chain at ${answer.ack} differs from this log's; starting a new stream`,
        );
        await store.startStream();
        await this.setError(null);
        return 0;
      }
      await store.acknowledge(stream.streamId, ack, new Date(now()));
    }
    if (answer.resend) {
      await store.resend(answer.resend.id);
    }
    await this.setError(null);
    return 0;
  }

  /** Retries after a backoff, or after `retryAfter` */
  private async fail(error: string, retryAfter: number | null) {
    this.failures++;
    await this.setError(error);
    return retryAfter ?? backoffMs(this.failures);
  }

  /** Stops until an hour has passed */
  private async block(error: string) {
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
