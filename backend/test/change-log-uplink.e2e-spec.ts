import { INestApplication } from '@nestjs/common';
import { createHash } from 'crypto';
import {
  canonicalJson,
  FIRST_PREVIOUS_CHAIN,
  logChanges,
} from 'src/change-log/changeLog';
import { DbService, runInTransaction } from 'src/db/db.service';
import * as request from 'supertest';

import { changeLogErrors } from '../src/test-utils/change-log-schema';
import { createTestApp } from './helpers/app.helper';
import { chainedLog } from './helpers/change-log.helper';
import {
  FakeAnswer,
  FakeChangeCloud,
  ReceivedBatch,
} from './helpers/fake-change-cloud.helper';
import {
  createRoleUsers,
  deleteSetupUsers,
} from './helpers/setup-roles.helper';

const ROOM_NAME = 'e2e-uplink room';
// Unique per run, as answered requests are remembered in the log
const RESEND_ID = `e2e-uplink-resend-${Date.now()}`;

const sha256 = (text: string) =>
  createHash('sha256').update(text, 'utf8').digest('hex');

const ackOf = (batch: ReceivedBatch): FakeAnswer => ({
  status: 200,
  body: {
    ack: batch.body.toSeq,
    ackChain: batch.body.toChain,
    resend: null,
    rejected: [],
  },
});

const waitFor = async (
  condition: () => Promise<boolean> | boolean,
  timeoutMs = 20_000,
) => {
  const until = Date.now() + timeoutMs;
  while (!(await condition())) {
    if (Date.now() > until) throw new Error('Timed out waiting');
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
};

describe('Change log uplink (e2e)', () => {
  let app: INestApplication;
  let db: DbService;
  let adminToken: string;
  let cloud: FakeChangeCloud;
  let users: Awaited<ReturnType<typeof createRoleUsers>>;
  let rooms = 0;

  const uplinkRow = () =>
    db.cloudUplink.findUniqueOrThrow({ where: { id: 1 } });

  const lastSeq = async () =>
    (await (await chainedLog(db)).aggregate({ _max: { seq: true } }))._max
      .seq ?? 0n;

  /** Waits until the cloud has acknowledged every entry */
  const caughtUp = () =>
    waitFor(async () => (await uplinkRow()).ackedSeq >= (await lastSeq()));

  /** Writes `count` room entries in one transaction */
  const writeRooms = async (count: number) => {
    const ids: string[] = [];
    for (let i = 0; i < count; i++) {
      const room = await db.room.create({
        data: {
          name: `${ROOM_NAME} ${++rooms}`,
          color: '#123456',
          currentGroupIds: [],
        },
      });
      ids.push(room.id);
    }
    await runInTransaction(db, ({ db: tx }) => logChanges(tx, { room: ids }));
  };

  const status = async () =>
    (
      await request(app.getHttpServer())
        .get('/cloud/status')
        .set('Authorization', `Bearer ${adminToken}`)
        .expect(200)
    ).body;

  beforeAll(async () => {
    FakeChangeCloud.unconfigure();
    cloud = await FakeChangeCloud.start();
    ({ app, db, adminToken } = await createTestApp());
    users = await createRoleUsers(app, db, 'uplink');
  });

  afterAll(async () => {
    FakeChangeCloud.unconfigure();
    await deleteSetupUsers(db, 'uplink');
    await app.close();
    await cloud.close();
    await db.room.deleteMany({ where: { name: { startsWith: ROOM_NAME } } });
  });

  afterEach(() => {
    cloud.answers = [];
  });

  it('sends nothing while the cloud is not configured', async () => {
    await writeRooms(1);
    await new Promise((resolve) => setTimeout(resolve, 1_500));
    expect(cloud.batches).toHaveLength(0);
    expect(cloud.tokenRequests).toBe(0);
    expect(await status()).toMatchObject({ state: 'off' });
  });

  it('needs an organizer to read the status', async () => {
    await request(app.getHttpServer()).get('/cloud/status').expect(401);
    await request(app.getHttpServer())
      .get('/cloud/status')
      .set('Authorization', `Bearer ${users.STAFF.token}`)
      .expect(403);
    await request(app.getHttpServer())
      .get('/cloud/status')
      .set('Authorization', `Bearer ${users.ORGANIZER.token}`)
      .expect(200);
  });

  it('needs an organizer to retry', async () => {
    await request(app.getHttpServer()).post('/cloud/retry').expect(401);
    await request(app.getHttpServer())
      .post('/cloud/retry')
      .set('Authorization', `Bearer ${users.STAFF.token}`)
      .expect(403);
    await request(app.getHttpServer())
      .post('/cloud/retry')
      .set('Authorization', `Bearer ${users.ORGANIZER.token}`)
      .expect(202);
  });

  it('sends the log in order, as the bytes its chain was computed over', async () => {
    const start = (await uplinkRow()).ackedSeq;
    cloud.configure();
    await caughtUp();

    const batches = cloud.batches;
    expect(batches.length).toBeGreaterThan(0);
    expect(batches[0].body.fromSeq).toBe(Number(start) + 1);
    let previousTo = Number(start);
    for (const batch of batches) {
      expect(changeLogErrors('batch.schema.json', batch.body)).toEqual([]);
      expect(batch.authorization).toBe('Bearer token-1');
      expect(batch.body.entries.length).toBeLessThanOrEqual(500);
      expect(batch.body.fromSeq).toBe(previousTo + 1);
      previousTo = batch.body.toSeq;

      // Recomputes the chain from the entries' text as sent
      const texts = batch.body.entries.map(canonicalJson);
      expect(batch.raw).toContain(`"entries":[${texts.join(',')}]}`);
      const before = await (
        await chainedLog(db)
      ).findFirst({
        where: { seq: { lt: batch.body.fromSeq } },
        orderBy: { seq: 'desc' },
      });
      expect(batch.body.fromChain).toBe(before?.chain ?? FIRST_PREVIOUS_CHAIN);
      let chain = batch.body.fromChain;
      for (const [i, text] of texts.entries()) {
        chain = sha256(`${chain}:${batch.body.entries[i].seq}:${sha256(text)}`);
      }
      expect(chain).toBe(batch.body.toChain);
    }
    expect(BigInt(previousTo)).toBe(await lastSeq());

    const competition = await db.competition.findFirstOrThrow();
    expect(batches[0].body.competitionId).toBe(competition.wcaId);
    await waitFor(async () => (await status()).state === 'upToDate');
    expect((await status()).lastSentAt).not.toBeNull();
  });

  it('halves a batch the cloud finds too large', async () => {
    const tooLarge = (batch: ReceivedBatch): FakeAnswer =>
      batch.body.entries.length > 2 ? { status: 413 } : ackOf(batch);
    cloud.answers = Array.from({ length: 10 }, () => tooLarge);
    const from = cloud.batches.length;
    await writeRooms(5);
    await caughtUp();

    const sizes = cloud.batches
      .slice(from)
      .map((batch) => batch.body.entries.length);
    expect(sizes[0]).toBe(5);
    expect(sizes[1]).toBe(2);
    expect(sizes.filter((size) => size <= 2).reduce((a, b) => a + b)).toBe(5);
  });

  it('gets a new token once the cloud answers 401', async () => {
    cloud.answers = [{ status: 401 }];
    const tokens = cloud.tokenRequests;
    const from = cloud.batches.length;
    await writeRooms(1);
    await caughtUp();

    const [refused, retried] = cloud.batches.slice(from);
    expect(cloud.tokenRequests).toBe(tokens + 1);
    expect(retried.authorization).toBe(`Bearer token-${tokens + 1}`);
    expect(retried.body.fromSeq).toBe(refused.body.fromSeq);
    expect(retried.body.toSeq).toBe(refused.body.toSeq);
  });

  it("starts a new stream when the cloud's chain differs", async () => {
    const before = await uplinkRow();
    cloud.answers = [
      (batch) => ({
        status: 200,
        body: {
          ack: batch.body.toSeq,
          ackChain: 'f'.repeat(64),
          resend: null,
        },
      }),
    ];
    const from = cloud.batches.length;
    await writeRooms(1);
    await waitFor(async () => (await uplinkRow()).streamId !== before.streamId);
    await caughtUp();

    const after = cloud.batches
      .slice(from)
      .filter((batch) => batch.body.streamId !== before.streamId);
    expect(after[0].body.entries[0]).toMatchObject({
      entity: 'snapshot',
      id: 'begin',
      data: { resendId: null },
    });
    expect(after[0].body.fromSeq).toBe(after[0].body.entries[0].seq);
  });

  it('writes a snapshot when the cloud asks for a resend', async () => {
    const before = await uplinkRow();
    cloud.answers = [
      { status: 200, body: { ack: null, resend: { id: RESEND_ID } } },
    ];
    const from = cloud.batches.length;
    await writeRooms(1);
    await waitFor(() =>
      cloud.batches
        .slice(from)
        .some(
          (batch) =>
            batch.body.entries[0]?.id === 'begin' &&
            (batch.body.entries[0].data as { resendId: string }).resendId ===
              RESEND_ID,
        ),
    );
    await caughtUp();

    expect((await uplinkRow()).streamId).toBe(before.streamId);
    expect(
      await (
        await chainedLog(db)
      ).count({
        where: { data: { path: ['resendId'], equals: RESEND_ID } },
      }),
    ).toBe(1);
  });

  const retry = () =>
    request(app.getHttpServer())
      .post('/cloud/retry')
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(202);

  it("sends at once on a retry instead of after an hour's stop", async () => {
    cloud.answers = [
      {
        status: 409,
        body: { statusCode: 409, code: 'COMPETITION_MISMATCH', message: '' },
      },
    ];
    const from = cloud.batches.length;
    await writeRooms(1);
    await waitFor(async () =>
      /another competition/.test((await status()).problem ?? ''),
    );
    expect(cloud.batches).toHaveLength(from + 1);
    expect((await status()).canRetry).toBe(true);

    await retry();
    await caughtUp();
    expect(cloud.batches).toHaveLength(from + 2);
    await waitFor(async () => (await status()).state === 'upToDate');
  });

  it('sends again on a retry pressed while a batch is on its way', async () => {
    let answer = () => {};
    cloud.answers = [
      {
        status: 409,
        body: { statusCode: 409, code: 'COMPETITION_MISMATCH', message: '' },
        after: new Promise<void>((resolve) => (answer = resolve)),
      },
    ];
    const from = cloud.batches.length;
    await writeRooms(1);
    await waitFor(async () => cloud.batches.length > from);

    await retry();
    answer();
    await caughtUp();
    expect(cloud.batches).toHaveLength(from + 2);
  });

  it("sends again after a 400 that isn't the cloud's own", async () => {
    // A proxy on the way answers with its own page
    cloud.answers = [{ status: 400, body: '<html>Bad Request</html>' }];
    const from = cloud.batches.length;
    await writeRooms(1);
    await caughtUp();
    expect(cloud.batches).toHaveLength(from + 2);
    await waitFor(async () => (await status()).state === 'upToDate');
  });

  it("keeps the stop after a batch the cloud couldn't read", async () => {
    cloud.answers = [
      {
        status: 400,
        body: { statusCode: 400, code: 'INVALID_BATCH', message: '' },
      },
    ];
    const from = cloud.batches.length;
    await writeRooms(1);
    await waitFor(async () =>
      /could not read/.test((await status()).problem ?? ''),
    );

    expect((await status()).canRetry).toBe(false);

    await retry();
    await new Promise((resolve) => setTimeout(resolve, 1_500));
    expect(cloud.batches).toHaveLength(from + 1);
    expect((await status()).state).toBe('behind');
  });
});
