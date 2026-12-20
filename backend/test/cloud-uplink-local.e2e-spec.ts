import { INestApplication } from '@nestjs/common';
import { buildBatch, CHANGES_PATH } from 'src/change-log/uplink';
import { DbService } from 'src/db/db.service';
import { AttemptStatus, AttemptType } from 'src/generated/prisma/client';
import * as request from 'supertest';

import { found } from '../src/test-utils/found';
import { createTestApp } from './helpers/app.helper';
import { chainedLog } from './helpers/change-log.helper';

/**
 * The uplink against a real FKMTime cloud running on this machine. Skipped
 * unless CLOUD_E2E_URL, CLOUD_E2E_CLIENT_ID and CLOUD_E2E_CLIENT_SECRET name
 * a local cloud and a venue panel registered on it for the seeded
 * competition. Only a loopback address is accepted.
 */
const CLOUD_URL = process.env.CLOUD_E2E_URL;
const isLocal = (url: string) =>
  ['localhost', '127.0.0.1', '[::1]'].includes(new URL(url).hostname);
const run =
  CLOUD_URL &&
  process.env.CLOUD_E2E_CLIENT_ID &&
  process.env.CLOUD_E2E_CLIENT_SECRET
    ? isLocal(CLOUD_URL)
      ? describe
      : (() => {
          throw new Error('CLOUD_E2E_URL must be on this machine');
        })()
    : describe.skip;

const waitFor = async (
  condition: () => Promise<boolean>,
  timeoutMs = 60_000,
) => {
  const until = Date.now() + timeoutMs;
  while (!(await condition())) {
    if (Date.now() > until) throw new Error('Timed out waiting');
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
};

run('Change log uplink against a local cloud (e2e)', () => {
  let app: INestApplication;
  let db: DbService;
  let adminToken: string;

  const last = async () =>
    found(
      await (
        await chainedLog(db)
      ).findFirst({
        orderBy: { seq: 'desc' },
        select: { seq: true, chain: true },
      }),
      'last entry',
    );

  const caughtUp = () =>
    waitFor(async () => {
      const uplink = await db.cloudUplink.findUnique({ where: { id: 1 } });
      return !!uplink && uplink.ackedSeq >= (await last()).seq;
    });

  /** What the cloud acknowledges: an empty batch after the venue's last entry */
  const cloudAck = async () => {
    const token = await fetch(`${CLOUD_URL}/api/auth/oauth2/token`, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'client_credentials',
        client_id: process.env.CLOUD_E2E_CLIENT_ID ?? '',
        client_secret: process.env.CLOUD_E2E_CLIENT_SECRET ?? '',
        scope: 'venue',
      }),
    });
    const { access_token } = (await token.json()) as { access_token: string };
    const uplink = await db.cloudUplink.findUniqueOrThrow({ where: { id: 1 } });
    const { seq, chain } = await last();
    const competition = await db.competition.findFirstOrThrow();
    const batch = buildBatch(
      competition.wcaId,
      { streamId: uplink.streamId, ackedSeq: seq },
      [],
      chain,
      1,
    );
    const response = await fetch(`${CLOUD_URL}${CHANGES_PATH}`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${access_token}`,
        'content-type': 'application/json',
      },
      body: batch.body,
    });
    expect(response.status).toBe(200);
    return {
      answer: (await response.json()) as { ack: number; ackChain: string },
      seq: Number(seq),
      chain,
    };
  };

  beforeAll(async () => {
    process.env.FKMTIME_AUTH_URL = CLOUD_URL;
    process.env.FKMTIME_AUTH_CLIENT_ID = process.env.CLOUD_E2E_CLIENT_ID;
    process.env.FKMTIME_AUTH_CLIENT_SECRET =
      process.env.CLOUD_E2E_CLIENT_SECRET;
    ({ app, db, adminToken } = await createTestApp());
  }, 60_000);

  afterAll(async () => {
    delete process.env.FKMTIME_AUTH_URL;
    delete process.env.FKMTIME_AUTH_CLIENT_ID;
    delete process.env.FKMTIME_AUTH_CLIENT_SECRET;
    await app?.close();
  });

  it("acknowledges the venue's last entry and chain", async () => {
    await caughtUp();
    const { answer, seq, chain } = await cloudAck();
    expect(answer).toMatchObject({ ack: seq, ackChain: chain });
  }, 90_000);

  it('takes an attempt entered after that', async () => {
    const before = await last();
    // A competitor in 3x3x3 round 1 with an attempt left to enter
    const competitors = await db.staffActivity.findMany({
      where: { groupId: { startsWith: '333-r1-' }, role: 'COMPETITOR' },
      select: { personId: true },
    });
    let competitorId: string | null = null;
    let attemptNumber = 0;
    for (const { personId } of competitors) {
      const attempts = await db.attempt.count({
        where: { result: { personId, roundId: '333-r1' } },
      });
      if (attempts < 5) {
        competitorId = personId;
        attemptNumber = attempts + 1;
        break;
      }
    }
    expect(competitorId).not.toBeNull();
    await request(app.getHttpServer())
      .post('/attempt')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        attemptNumber,
        value: 2345,
        penalty: 0,
        roundId: '333-r1',
        competitorId,
        status: AttemptStatus.STANDARD,
        type: AttemptType.STANDARD_ATTEMPT,
      })
      .expect(201);
    await caughtUp();

    const { answer, seq, chain } = await cloudAck();
    expect(seq).toBeGreaterThan(Number(before.seq));
    expect(answer).toMatchObject({ ack: seq, ackChain: chain });
  }, 90_000);
});
