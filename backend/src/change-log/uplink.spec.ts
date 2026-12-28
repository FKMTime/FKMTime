import { createHash } from 'crypto';

import { changeLogErrors } from '../test-utils/change-log-schema';
import {
  canonicalJson,
  chainOf,
  EntryJson,
  FIRST_PREVIOUS_CHAIN,
} from './changeLog';
import {
  BLOCKED_RETRY_MS,
  buildBatch,
  MAX_BACKOFF_MS,
  Uplink,
  UplinkRow,
  UplinkStore,
} from './uplink';

const sha256 = (text: string) =>
  createHash('sha256').update(text, 'utf8').digest('hex');

const AT = '2026-03-14T10:42:07.120Z';

const entryAt = (seq: number, data: unknown = { name: `Room ${seq}` }) =>
  ({
    seq,
    format: 1,
    at: AT,
    entity: 'room',
    id: `room-${seq}`,
    data,
  }) as EntryJson;

/** A chained log of `count` room entries */
const chainedRows = (count: number, data?: (seq: number) => unknown) => {
  const rows: UplinkRow[] = [];
  let chain = FIRST_PREVIOUS_CHAIN;
  for (let seq = 1; seq <= count; seq++) {
    const entry = entryAt(seq, data?.(seq));
    chain = chainOf(chain, entry);
    rows.push({ entry, chain });
  }
  return rows;
};

interface Sent {
  body: string;
  batch: {
    fromSeq: number;
    toSeq: number;
    toChain: string | null;
    fromChain: string;
    streamId: string;
    entries: EntryJson[];
  };
  authorization: string;
}

type Answer = { status: number; body?: unknown; headers?: HeadersInit };

/** The uplink against an in-memory log and a scripted cloud */
const setUp = (count = 3) => {
  let now = Date.parse('2026-03-14T11:00:00Z');
  const state = {
    rows: chainedRows(count),
    streamId: 'stream-1',
    ackedSeq: 0n,
    /** The seq before the stream's first snapshot */
    streamStart: 0n,
    error: null as string | null,
    configured: true,
    tokens: 0,
    tokenError: null as Error | null,
    snapshots: [] as Array<string | null>,
    /** The stream each resend was asked for */
    resendStreams: [] as string[],
    /** A new stream started outside the uplink, as an import does */
    startStreamFromImport: async () => {
      await store.startStream();
      state.error = null;
    },
  };
  /** Appends a two-entry snapshot, sent from its first entry */
  const writeSnapshot = () => {
    const last = state.rows.at(-1)?.entry.seq ?? 0;
    state.ackedSeq = BigInt(last);
    state.rows.push(...chainedRows(last + 2).slice(last));
  };
  const store: UplinkStore = {
    stream: async () => ({
      streamId: state.streamId,
      ackedSeq: state.ackedSeq,
    }),
    competitionId: async () => 'ExampleOpen2026',
    entriesAfter: async (seq, take) =>
      state.rows.filter((row) => BigInt(row.entry.seq) > seq).slice(0, take),
    chainAt: async (seq) =>
      state.rows.filter((row) => BigInt(row.entry.seq) <= seq).at(-1)?.chain ??
      null,
    streamStart: async () => state.streamStart,
    acknowledge: async (streamId, ack) => {
      if (streamId === state.streamId) state.ackedSeq = ack;
    },
    setError: async (error) => {
      state.error = error;
    },
    startStream: async () => {
      state.snapshots.push(null);
      state.streamId = `stream-${state.snapshots.length + 1}`;
      writeSnapshot();
      state.streamStart = state.ackedSeq;
    },
    resend: async (id, streamId) => {
      state.resendStreams.push(streamId);
      if (streamId !== state.streamId) return 'replaced';
      if (state.snapshots.includes(id)) return 'answered';
      state.snapshots.push(id);
      writeSnapshot();
      return 'written';
    },
  };
  const sent: Sent[] = [];
  const answers: Array<Answer | ((sent: Sent) => Answer) | Error> = [];
  const ackAll = (s: Sent): Answer => ({
    status: 200,
    body: { ack: s.batch.toSeq, ackChain: s.batch.toChain, resend: null },
  });
  const uplink = new Uplink({
    store,
    auth: {
      isConfigured: () => state.configured,
      origin: () => 'http://cloud.test',
      getToken: async () => {
        if (state.tokenError) throw state.tokenError;
        state.tokens ||= 1;
        return `token-${state.tokens}`;
      },
      invalidateToken: () => {
        state.tokens++;
      },
    },
    fetch: (async (url: string, init: RequestInit) => {
      expect(url).toBe('http://cloud.test/api/venue/v1/changes');
      const body = init.body as string;
      const s: Sent = {
        body,
        batch: JSON.parse(body),
        authorization: (init.headers as Record<string, string>).Authorization,
      };
      sent.push(s);
      const next = answers.shift() ?? ackAll;
      if (next instanceof Error) throw next;
      const answer = typeof next === 'function' ? next(s) : next;
      return new Response(
        answer.body === undefined ? null : JSON.stringify(answer.body),
        { status: answer.status, headers: answer.headers },
      );
    }) as typeof fetch,
    now: () => now,
  });
  return {
    uplink,
    ackAll,
    store,
    state,
    sent,
    answers,
    advance: (ms: number) => {
      now += ms;
    },
  };
};

describe('buildBatch', () => {
  const stream = { streamId: 's', ackedSeq: 0n };

  it('sends each entry as the canonical JSON its chain was computed over', () => {
    const rows = chainedRows(3, (seq) => ({
      startedGroupIds: ['333-r1-g2', '333-r1-g1'],
      name: `Room ${seq}`,
      currentGroupIds: [],
      color: '#123456',
    }));
    const batch = buildBatch('ExampleOpen2026', stream, rows, null, 500);

    const texts = rows.map((row) => canonicalJson(row.entry));
    expect(batch.body).toContain(`"entries":[${texts.join(',')}]}`);
    let chain = FIRST_PREVIOUS_CHAIN;
    for (const [i, text] of texts.entries()) {
      chain = sha256(`${chain}:${i + 1}:${sha256(text)}`);
    }
    expect(JSON.parse(batch.body).toChain).toBe(chain);
    expect(
      changeLogErrors('batch.schema.json', JSON.parse(batch.body)),
    ).toEqual([]);
  });

  it('stops at the entry limit', () => {
    const batch = buildBatch('C', stream, chainedRows(5), null, 2);
    expect([batch.fromSeq, batch.toSeq, batch.entries]).toEqual([1, 2, 2]);
  });

  it('stops before the byte limit, but sends one large entry alone', () => {
    const big = 'x'.repeat(600);
    const rows = chainedRows(3, () => ({ big }));
    const two = buildBatch('C', stream, rows, null, 500, 2_000);
    expect(two.entries).toBe(2);
    expect(Buffer.byteLength(two.body)).toBeLessThanOrEqual(2_000);
    const one = buildBatch('C', stream, rows, null, 500, 100);
    expect(one.entries).toBe(1);
  });

  it('is an empty batch carrying the acknowledged chain with nothing to send', () => {
    const batch = buildBatch(
      'C',
      { streamId: 's', ackedSeq: 7n },
      [],
      'ab',
      500,
    );
    expect(JSON.parse(batch.body)).toEqual({
      competitionId: 'C',
      generation: 1,
      streamId: 's',
      fromSeq: 8,
      toSeq: 7,
      toChain: 'ab',
      fromChain: 'ab',
      entries: [],
    });
    const first = buildBatch('C', stream, [], null, 500);
    expect(JSON.parse(first.body)).toMatchObject({
      fromSeq: 1,
      toSeq: 0,
      toChain: null,
      fromChain: FIRST_PREVIOUS_CHAIN,
    });
  });
});

describe('Uplink', () => {
  it('sends nothing while the cloud is not configured', async () => {
    const { uplink, state, sent } = setUp();
    state.configured = false;
    await uplink.step();
    expect(sent).toHaveLength(0);
  });

  it('sends from the entry after the acknowledged one and moves on the ack', async () => {
    const { uplink, state, sent } = setUp(3);
    state.ackedSeq = 1n;
    await uplink.step();
    expect(sent[0].batch).toMatchObject({ fromSeq: 2, toSeq: 3 });
    expect(sent[0].authorization).toBe('Bearer token-1');
    expect(state.ackedSeq).toBe(3n);
    expect(state.error).toBeNull();
  });

  it('sends an empty batch every 30 s with nothing to send', async () => {
    const { uplink, state, sent, advance } = setUp(2);
    state.ackedSeq = 2n;
    await uplink.step();
    expect(sent).toHaveLength(1);
    expect(sent[0].batch).toMatchObject({ fromSeq: 3, toSeq: 2, entries: [] });

    advance(29_999);
    await uplink.step();
    expect(sent).toHaveLength(1);
    advance(1);
    await uplink.step();
    expect(sent).toHaveLength(2);
  });

  it('halves the batch on 413 until the cloud takes it', async () => {
    const { uplink, state, sent, answers } = setUp(5);
    answers.push({ status: 413 }, { status: 413 });
    for (let i = 0; i < 6 && state.ackedSeq < 5n; i++) await uplink.step();
    expect(sent.map((s) => s.batch.entries.length)).toEqual([5, 2, 1, 4]);
    expect(state.ackedSeq).toBe(5n);
  });

  it('backs off from 1 s, doubling to 60 s, on network errors and 5xx', async () => {
    const { uplink, state, answers } = setUp();
    answers.push(new TypeError('fetch failed'));
    for (let i = 0; i < 8; i++) answers.push({ status: 503 });
    const delays: number[] = [];
    for (let i = 0; i < 9; i++) delays.push(await uplink.step());
    expect(delays).toEqual([
      1_000, 2_000, 4_000, 8_000, 16_000, 32_000, 60_000, 60_000, 60_000,
    ]);
    expect(state.error).toBe('the FKMTime cloud is having problems');
    expect(await uplink.step()).toBe(0);
    expect(state.error).toBeNull();
  });

  it('waits as long as Retry-After says', async () => {
    const { uplink, answers } = setUp();
    answers.push({ status: 429, headers: { 'Retry-After': '7' } });
    expect(await uplink.step()).toBe(7_000);
  });

  it('waits at least 1 s when Retry-After is 0', async () => {
    const { uplink, answers } = setUp();
    answers.push({ status: 503, headers: { 'Retry-After': '0' } });
    expect(await uplink.step()).toBe(1_000);
  });

  it('sends the chain before the batch, past gaps in seq', async () => {
    const { uplink, state, sent } = setUp(4);
    const chainAt1 = state.rows[0].chain;
    state.rows.splice(1, 1);
    state.ackedSeq = 2n;
    await uplink.step();
    expect(sent[0].batch).toMatchObject({
      fromSeq: 3,
      toSeq: 4,
      fromChain: chainAt1,
    });
  });

  it('reads again when a stream starts while it reads the log', async () => {
    const { uplink, store, state, sent } = setUp(3);
    const entriesAfter = store.entriesAfter;
    store.entriesAfter = async (seq, take) => {
      state.streamId = 'stream-9';
      return entriesAfter(seq, take);
    };
    expect(await uplink.step()).toBe(0);
    expect(sent).toHaveLength(0);
  });

  it("backs off when the cloud doesn't take any of the batch", async () => {
    const { uplink, state, answers } = setUp(3);
    answers.push({ status: 200, body: { ack: null, resend: null } });
    expect(await uplink.step()).toBe(1_000);
    expect(state.error).toBe("the FKMTime cloud didn't take the changes");
  });

  it('gets a new token once on 401, then backs off', async () => {
    const { uplink, state, sent, answers } = setUp();
    answers.push({ status: 401 });
    expect(await uplink.step()).toBe(0);
    await uplink.step();
    expect(sent.map((s) => s.authorization)).toEqual([
      'Bearer token-1',
      'Bearer token-2',
    ]);
    expect(state.ackedSeq).toBe(3n);

    answers.push({ status: 401 }, { status: 401 });
    state.rows.push(...chainedRows(4).slice(3));
    expect(await uplink.step()).toBe(0);
    expect(await uplink.step()).toBe(1_000);
    expect(state.error).toBe('credentials refused or panel revoked');
  });

  it.each([
    [409, 'COMPETITION_MISMATCH', 'registered for another competition'],
    [409, 'STREAM_REPLACED', 'another FKMTime instance'],
    [403, 'PANEL_REVOKED', 'credentials refused or panel revoked'],
    [422, 'FORMAT_UNSUPPORTED', 'needs a newer'],
    [422, 'GENERATION_UNSUPPORTED', 'needs a newer FKMTime release'],
    [422, 'FROM_CHAIN_REQUIRED', 'needs a newer'],
    [403, 'NOT_A_VENUE_PANEL', "not a venue panel's"],
    [400, 'INVALID_BATCH', 'FKMTime sent changes the cloud could not read'],
  ])('stops for an hour on %s %s', async (status, code, message) => {
    const { uplink, state, sent, answers, advance } = setUp();
    answers.push({ status, body: { statusCode: status, code, message: '' } });
    const hour = 60 * 60_000;
    expect(await uplink.step()).toBe(hour);
    expect(state.error).toContain(message);

    advance(hour - 1);
    await uplink.step();
    expect(sent).toHaveLength(1);
    advance(1);
    await uplink.step();
    expect(sent).toHaveLength(2);
    expect(state.ackedSeq).toBe(3n);
  });

  it("retries a 400 without the cloud's code instead of stopping", async () => {
    const { uplink, state, sent, answers } = setUp();
    // A proxy on the way answers with its own page
    answers.push({ status: 400, body: '<html>Bad Request</html>' });
    expect(await uplink.step()).toBe(1_000);
    expect(state.error).toBe('the FKMTime cloud refused the changes');
    expect(uplink.canRetry).toBe(true);
    expect(await uplink.step()).toBe(0);
    expect(sent).toHaveLength(2);
    expect(state.ackedSeq).toBe(3n);
  });

  it('backs off further while the cloud refuses the same changes', async () => {
    const { uplink, state, sent, answers } = setUp(3);
    const refuse = {
      status: 422,
      body: { statusCode: 422, code: 'SOMETHING_NEW', message: '' },
    };
    const delays: number[] = [];
    for (let i = 0; i < 12; i++) {
      answers.push(refuse);
      delays.push(await uplink.step());
    }
    expect(delays).toEqual([
      1_000,
      2_000,
      4_000,
      8_000,
      16_000,
      32_000,
      64_000,
      128_000,
      256_000,
      512_000,
      15 * 60_000,
      15 * 60_000,
    ]);
    expect(sent.every((s) => s.batch.fromSeq === 1)).toBe(true);
    expect(state.error).toBe('the FKMTime cloud refused the changes');
  });

  it('backs off further while the cloud keeps not taking the same changes', async () => {
    const { uplink, answers } = setUp(3);
    const delays: number[] = [];
    for (let i = 0; i < 8; i++) {
      answers.push({ status: 200, body: { ack: null, resend: null } });
      delays.push(await uplink.step());
    }
    expect(delays.at(-1)).toBe(128_000);
  });

  it('starts the backoff again when the cloud refuses other changes', async () => {
    const { uplink, state, answers } = setUp(3);
    const refuse = { status: 422, body: { code: 'SOMETHING_NEW' } };
    answers.push(refuse, refuse, refuse);
    await uplink.step();
    await uplink.step();
    expect(await uplink.step()).toBe(4_000);
    // The cloud takes these, then refuses the next one
    expect(await uplink.step()).toBe(0);
    expect(state.ackedSeq).toBe(3n);
    state.rows.push(...chainedRows(4).slice(3));
    answers.push(refuse);
    expect(await uplink.step()).toBe(1_000);
  });

  it('starts the backoff for refused changes again on a retry', async () => {
    const { uplink, answers } = setUp(3);
    const refuse = { status: 422, body: { code: 'SOMETHING_NEW' } };
    answers.push(refuse, refuse, refuse);
    await uplink.step();
    expect(await uplink.step()).toBe(2_000);
    uplink.retry();
    expect(await uplink.step()).toBe(1_000);
  });

  it('keeps the usual minute between attempts while the cloud has problems', async () => {
    const { uplink, answers } = setUp(3);
    const delays: number[] = [];
    for (let i = 0; i < 9; i++) {
      answers.push({ status: 503 });
      delays.push(await uplink.step());
    }
    expect(delays.at(-1)).toBe(MAX_BACKOFF_MS);
  });

  it('stops for an hour when the token endpoint refuses the credentials', async () => {
    const { uplink, state, sent } = setUp();
    state.tokenError = new Error('The token request failed with status 401');
    expect(await uplink.step()).toBe(BLOCKED_RETRY_MS);
    expect(sent).toHaveLength(0);
    expect(state.error).toBe('credentials refused or panel revoked');
  });

  it("starts a new stream when the cloud's chain differs from the log's", async () => {
    const { uplink, state, answers } = setUp(3);
    answers.push((s) => ({
      status: 200,
      body: { ack: s.batch.toSeq, ackChain: 'f'.repeat(64), resend: null },
    }));
    await uplink.step();
    expect(state.snapshots).toEqual([null]);
    expect(state.streamId).toBe('stream-2');
  });

  it('stops for an hour when the chain differs again on the new stream', async () => {
    const { uplink, state, sent, answers } = setUp(3);
    const differ = (s: Sent): Answer => ({
      status: 200,
      body: { ack: s.batch.toSeq, ackChain: 'f'.repeat(64), resend: null },
    });
    answers.push(differ, differ);
    expect(await uplink.step()).toBe(0);
    expect(await uplink.step()).toBe(BLOCKED_RETRY_MS);
    expect(state.snapshots).toEqual([null]);
    expect(sent[1].batch).toMatchObject({ streamId: 'stream-2', fromSeq: 4 });
    expect(state.error).toContain('differs from this one');
  });

  it('stops for an hour when the chain differs again within the hour', async () => {
    const { uplink, ackAll, state, answers, advance } = setUp(3);
    const mismatch = {
      status: 422,
      body: { statusCode: 422, code: 'CHAIN_MISMATCH', message: '', ack: 0 },
    };
    answers.push(mismatch, ackAll, mismatch);
    expect(await uplink.step()).toBe(0);
    expect(await uplink.step()).toBe(0);
    state.rows.push(...chainedRows(6).slice(5));
    expect(await uplink.step()).toBe(BLOCKED_RETRY_MS);
    expect(state.snapshots).toEqual([null]);

    advance(BLOCKED_RETRY_MS);
    answers.push(mismatch);
    expect(await uplink.step()).toBe(0);
    expect(state.snapshots).toEqual([null, null]);
  });

  it('writes at most one snapshot for resend requests every 5 minutes', async () => {
    const { uplink, state, sent, answers, advance } = setUp(3);
    const resend = (id: string) => ({
      status: 200,
      body: { ack: null, resend: { id } },
    });
    answers.push(resend('r-1'), resend('r-2'));
    expect(await uplink.step()).toBe(0);
    expect(await uplink.step()).toBe(1_000);
    expect(state.snapshots).toEqual(['r-1']);

    advance(299_999);
    answers.push(resend('r-2'));
    expect(await uplink.step()).toBe(2_000);
    expect(state.snapshots).toEqual(['r-1']);

    advance(1);
    answers.push(resend('r-1'), resend('r-3'));
    expect(await uplink.step()).toBe(4_000);
    expect(state.snapshots).toEqual(['r-1']);
    expect(await uplink.step()).toBe(0);
    expect(state.snapshots).toEqual(['r-1', 'r-3']);
    expect(sent).toHaveLength(5);
  });

  it('starts a new stream on 422 CHAIN_MISMATCH', async () => {
    const { uplink, state, answers } = setUp(3);
    answers.push({
      status: 422,
      body: {
        statusCode: 422,
        code: 'CHAIN_MISMATCH',
        message: '',
        ack: 1,
        ackChain: 'f'.repeat(64),
      },
    });
    expect(await uplink.step()).toBe(0);
    expect(state.snapshots).toEqual([null]);
  });

  it('starts a new stream when the cloud acknowledges less than before on another chain', async () => {
    const { uplink, state, answers } = setUp(3);
    state.ackedSeq = 2n;
    answers.push({
      status: 200,
      body: { ack: 1, ackChain: 'f'.repeat(64), resend: null },
    });
    await uplink.step();
    expect(state.snapshots).toEqual([null]);
  });

  it('sends again from the cloud ack when it has less than before on the same chain', async () => {
    const { uplink, state, sent, answers } = setUp(3);
    state.ackedSeq = 2n;
    answers.push({
      status: 200,
      body: { ack: 1, ackChain: state.rows[0].chain, resend: null },
    });
    expect(await uplink.step()).toBe(0);
    expect(state.snapshots).toEqual([]);
    expect(state.ackedSeq).toBe(1n);
    await uplink.step();
    expect(sent[1].batch).toMatchObject({ fromSeq: 2, toSeq: 3 });
    expect(state.ackedSeq).toBe(3n);
  });

  it('sends the entries a resend snapshot skipped instead of starting a new stream', async () => {
    const { uplink, state, sent, answers } = setUp(3);
    answers.push((s) => {
      // Stations write while the batch is on its way
      state.rows.push(...chainedRows(5).slice(3));
      return {
        status: 200,
        body: {
          ack: s.batch.toSeq,
          ackChain: s.batch.toChain,
          resend: { id: 'r-1' },
          rejected: [2],
        },
      };
    });
    expect(await uplink.step()).toBe(0);
    // The snapshot follows entries 4 and 5, which were never sent
    expect(state.ackedSeq).toBe(5n);
    // The cloud refuses a batch after a gap with its own ack
    answers.push({
      status: 200,
      body: { ack: 3, ackChain: state.rows[2].chain, resend: { id: 'r-1' } },
    });
    expect(await uplink.step()).toBe(0);
    expect(state.ackedSeq).toBe(3n);
    expect(await uplink.step()).toBe(0);
    expect(sent[2].batch).toMatchObject({ fromSeq: 4, toSeq: 7 });
    expect(state.snapshots).toEqual(['r-1']);
    expect(state.streamId).toBe('stream-1');
    expect(state.error).toBeNull();
  });

  it('takes an ack of 0 on the first chain', async () => {
    const { uplink, state, answers } = setUp(0);
    answers.push({
      status: 200,
      body: { ack: 0, ackChain: FIRST_PREVIOUS_CHAIN, resend: null },
    });
    expect(await uplink.step()).toBe(0);
    expect(state.snapshots).toEqual([]);
  });

  it("starts a new stream when the cloud's ack is from before the stream began", async () => {
    const { uplink, state, sent, answers } = setUp(3);
    await state.startStreamFromImport();
    expect(state.ackedSeq).toBe(3n);
    // The cloud has nothing, on the chain every log starts from
    answers.push({
      status: 200,
      body: { ack: 0, ackChain: FIRST_PREVIOUS_CHAIN, resend: null },
    });
    expect(await uplink.step()).toBe(0);
    expect(state.snapshots).toEqual([null, null]);
    expect(sent.every((s) => s.batch.fromSeq > 3)).toBe(true);
  });

  it('sends at once after a retry, forgetting the backoff', async () => {
    const { uplink, state, sent, answers } = setUp(3);
    answers.push({ status: 503 }, { status: 503 });
    expect(await uplink.step()).toBe(1_000);
    expect(await uplink.step()).toBe(2_000);
    uplink.retry();
    answers.push({ status: 503 });
    expect(await uplink.step()).toBe(1_000);
    expect(await uplink.step()).toBe(0);
    expect(sent).toHaveLength(4);
    expect(state.ackedSeq).toBe(3n);
  });

  it("ends an hour's stop on a retry", async () => {
    const { uplink, state, sent, answers } = setUp(3);
    answers.push({
      status: 409,
      body: { statusCode: 409, code: 'COMPETITION_MISMATCH', message: '' },
    });
    expect(await uplink.step()).toBe(BLOCKED_RETRY_MS);
    uplink.retry();
    expect(await uplink.step()).toBe(0);
    expect(sent).toHaveLength(2);
    expect(state.ackedSeq).toBe(3n);
    expect(state.error).toBeNull();
  });

  it("keeps the hour's stop after a batch the cloud couldn't read on a retry", async () => {
    const { uplink, sent, answers } = setUp(3);
    answers.push({
      status: 400,
      body: { statusCode: 400, code: 'INVALID_BATCH', message: '' },
    });
    expect(await uplink.step()).toBe(BLOCKED_RETRY_MS);
    uplink.retry();
    expect(await uplink.step()).toBeGreaterThan(0);
    expect(sent).toHaveLength(1);
  });

  it("says a retry can't help only while stopped for a batch the cloud couldn't read", async () => {
    const { uplink, answers, advance } = setUp(3);
    expect(uplink.canRetry).toBe(true);
    answers.push({
      status: 400,
      body: { statusCode: 400, code: 'INVALID_BATCH', message: '' },
    });
    await uplink.step();
    expect(uplink.canRetry).toBe(false);
    advance(BLOCKED_RETRY_MS);
    expect(uplink.canRetry).toBe(true);
    answers.push({
      status: 409,
      body: { statusCode: 409, code: 'COMPETITION_MISMATCH', message: '' },
    });
    await uplink.step();
    expect(uplink.canRetry).toBe(true);
  });

  it('ends a later stop on a retry once the cloud read a batch again', async () => {
    const { uplink, state, sent, answers, advance } = setUp(3);
    answers.push({
      status: 400,
      body: { statusCode: 400, code: 'INVALID_BATCH', message: '' },
    });
    expect(await uplink.step()).toBe(BLOCKED_RETRY_MS);
    advance(BLOCKED_RETRY_MS);
    expect(await uplink.step()).toBe(0);
    expect(state.ackedSeq).toBe(3n);
    state.rows.push(...chainedRows(4).slice(3));
    answers.push({
      status: 409,
      body: { statusCode: 409, code: 'COMPETITION_MISMATCH', message: '' },
    });
    expect(await uplink.step()).toBe(BLOCKED_RETRY_MS);
    uplink.retry();
    expect(await uplink.step()).toBe(0);
    expect(sent).toHaveLength(4);
    expect(state.ackedSeq).toBe(4n);
  });

  it("ends a stop for another reason on a retry after a batch the cloud couldn't read", async () => {
    const { uplink, sent, answers, advance } = setUp(3);
    answers.push(
      {
        status: 400,
        body: { statusCode: 400, code: 'INVALID_BATCH', message: '' },
      },
      {
        status: 409,
        body: { statusCode: 409, code: 'COMPETITION_MISMATCH', message: '' },
      },
    );
    expect(await uplink.step()).toBe(BLOCKED_RETRY_MS);
    advance(BLOCKED_RETRY_MS);
    expect(await uplink.step()).toBe(BLOCKED_RETRY_MS);
    uplink.retry();
    expect(await uplink.step()).toBe(0);
    expect(sent).toHaveLength(3);
  });

  it('ends a stop and shows the next problem when a new stream starts', async () => {
    const { uplink, state, sent, answers } = setUp(3);
    const mismatch = {
      status: 409,
      body: { statusCode: 409, code: 'COMPETITION_MISMATCH', message: '' },
    };
    answers.push(mismatch);
    expect(await uplink.step()).toBe(BLOCKED_RETRY_MS);
    // An import starts a new stream and clears the stored error
    await state.startStreamFromImport();
    answers.push(mismatch);
    expect(await uplink.step()).toBe(BLOCKED_RETRY_MS);
    expect(sent).toHaveLength(2);
    expect(state.error).toContain('registered for another competition');
  });

  it('starts a new stream when the cloud acknowledges more than was sent', async () => {
    const { uplink, state, answers } = setUp(3);
    answers.push({ status: 200, body: { ack: 40, resend: null } });
    await uplink.step();
    expect(state.snapshots).toEqual([null]);
  });

  it('writes a snapshot when the cloud asks for a resend', async () => {
    const { uplink, state, answers } = setUp(3);
    answers.push({ status: 200, body: { ack: null, resend: { id: 'r-1' } } });
    await uplink.step();
    expect(state.snapshots).toEqual(['r-1']);
    expect(state.resendStreams).toEqual(['stream-1']);
    expect(state.streamId).toBe('stream-1');
  });

  it('carries on without a resend when its stream was replaced meanwhile', async () => {
    const { uplink, state, sent, answers } = setUp(3);
    answers.push(() => {
      // A new stream started while the batch was on its way
      state.streamId = 'stream-2';
      return { status: 200, body: { ack: null, resend: { id: 'r-1' } } };
    });
    expect(await uplink.step()).toBe(0);
    expect(state.resendStreams).toEqual(['stream-1']);
    expect(state.snapshots).toEqual([]);
    expect(state.error).toBeNull();
    answers.push((s) => ({
      status: 200,
      body: { ack: s.batch.toSeq, ackChain: s.batch.toChain, resend: null },
    }));
    expect(await uplink.step()).toBe(0);
    expect(sent[1].batch.streamId).toBe('stream-2');
  });

  it('acknowledges, then resends, when an answer has both', async () => {
    const { uplink, state, store, answers } = setUp(3);
    const acknowledge = jest.spyOn(store, 'acknowledge');
    const resend = jest.spyOn(store, 'resend');
    answers.push({
      status: 200,
      body: { ack: 2, ackChain: null, resend: { id: 'r-2' } },
    });
    await uplink.step();
    expect(acknowledge).toHaveBeenCalledWith('stream-1', 2n, expect.any(Date));
    expect(resend).toHaveBeenCalledWith('r-2', 'stream-1');
    expect(acknowledge.mock.invocationCallOrder[0]).toBeLessThan(
      resend.mock.invocationCallOrder[0],
    );
    expect(state.snapshots).toEqual(['r-2']);
  });

  it('counts rejected entries and carries on', async () => {
    const { uplink, state, answers } = setUp(3);
    answers.push((s) => ({
      status: 200,
      body: {
        ack: s.batch.toSeq,
        ackChain: s.batch.toChain,
        resend: null,
        rejected: [2],
      },
    }));
    await uplink.step();
    expect(uplink.rejected).toBe(1);
    expect(state.ackedSeq).toBe(3n);
  });

  it('counts rejected entries and resends when the cloud asks to', async () => {
    const { uplink, state, sent, answers } = setUp(3);
    answers.push((s) => ({
      status: 200,
      body: {
        ack: s.batch.toSeq,
        ackChain: s.batch.toChain,
        resend: { id: 'r-1' },
        rejected: [2],
      },
    }));
    expect(await uplink.step()).toBe(0);
    expect(uplink.rejected).toBe(1);
    expect(state.snapshots).toEqual(['r-1']);
    await uplink.step();
    expect(sent[1].batch).toMatchObject({ streamId: 'stream-1', fromSeq: 4 });
  });

  it("backs off on an answer it can't read", async () => {
    const { uplink, state, answers } = setUp(3);
    answers.push({ status: 200, body: { ok: true } });
    expect(await uplink.step()).toBe(1_000);
    expect(state.ackedSeq).toBe(0n);
  });
});
