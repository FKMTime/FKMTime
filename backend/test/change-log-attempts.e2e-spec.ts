import { INestApplication } from '@nestjs/common';
import { DbService } from 'src/db/db.service';
import * as request from 'supertest';

import {
  AttemptStatus,
  AttemptType,
  Person,
} from '../src/generated/prisma/client';
import { found } from '../src/test-utils/found';
import { createTestApp } from './helpers/app.helper';
import { chainedLog } from './helpers/change-log.helper';
import {
  createRoleUsers,
  createTestPersons,
  deleteTestPersons,
  RoleUsers,
  stubExternalApis,
} from './helpers/competition-day.helper';

const PREFIX = 'e2e-change-log-attempts';
const REGISTRANT_IDS = [9541];
const ROUND_ID = '333-r2';

interface LoggedAttempt {
  id: string;
  value: number;
  status: string;
  edits: { comment: string }[];
}
interface LoggedResult {
  personId: string;
  attempts: LoggedAttempt[];
  extraGrants: { id: string }[];
}

describe('Change log of attempt writes (e2e)', () => {
  let app: INestApplication;
  let db: DbService;
  let users: RoleUsers;
  let delegate: string;
  let stub: ReturnType<typeof stubExternalApis>;
  let competitor: Person;
  let since: bigint;

  const server = () => app.getHttpServer();
  const auth = (token: string) => ({ Authorization: `Bearer ${token}` });

  const lastSeq = async () =>
    (
      await (
        await chainedLog(db)
      ).findFirst({
        orderBy: { seq: 'desc' },
        select: { seq: true },
      })
    )?.seq ?? 0n;

  /** The entries logged for one record since the test began, oldest first */
  const logged = async (entity: string, entityId: string) =>
    (await chainedLog(db)).findMany({
      where: { entity, entityId, seq: { gt: since } },
      orderBy: { seq: 'asc' },
    });

  /** The result as its last entry has it */
  const loggedResult = async (resultId: string) => {
    const entries = await logged('result', resultId);
    expect(entries.length).toBeGreaterThan(0);
    return entries[entries.length - 1].data as unknown as LoggedResult | null;
  };

  const enterAttempt = (attemptNumber: number) =>
    request(server())
      .post('/attempt')
      .set(auth(delegate))
      .send({
        attemptNumber,
        value: 1000 + attemptNumber,
        penalty: 0,
        roundId: ROUND_ID,
        competitorId: competitor.id,
        status: AttemptStatus.STANDARD,
        type: AttemptType.STANDARD_ATTEMPT,
      })
      .expect(201);

  const resultOf = async () =>
    found(
      await db.result.findFirst({
        where: { personId: competitor.id, roundId: ROUND_ID },
        include: { attempts: { orderBy: { attemptNumber: 'asc' } } },
      }),
      'result',
    );

  beforeAll(async () => {
    ({ app, db } = await createTestApp());
    users = await createRoleUsers(app, db, PREFIX);
    delegate = users.tokens.DELEGATE;
    stub = stubExternalApis();
    [competitor] = await createTestPersons(db, 'Change log', REGISTRANT_IDS);
  }, 30000);

  beforeEach(async () => {
    since = await lastSeq();
  });

  afterEach(async () => {
    await db.noteworthyIncident.deleteMany({
      where: { title: { startsWith: PREFIX } },
    });
    await db.result.deleteMany({ where: { personId: competitor.id } });
    stub.reset();
  });

  afterAll(async () => {
    try {
      stub.restore();
      await deleteTestPersons(db, { registrantIds: REGISTRANT_IDS });
      await users.cleanup();
    } finally {
      await app.close();
    }
  }, 30000);

  it('logs the result with an attempt entered and then edited', async () => {
    await enterAttempt(1);
    const result = await resultOf();
    const [attempt] = result.attempts;

    const entered = found(await loggedResult(result.id), 'logged result');
    expect(entered.personId).toBe(competitor.id);
    expect(entered.attempts).toEqual([
      expect.objectContaining({
        id: attempt.id,
        value: 1001,
        edits: [expect.objectContaining({ comment: 'Manually entered' })],
      }),
    ]);

    await request(server())
      .put(`/attempt/${attempt.id}`)
      .set(auth(delegate))
      .send({
        attemptNumber: 1,
        value: 1234,
        penalty: 0,
        status: AttemptStatus.STANDARD,
        type: AttemptType.STANDARD_ATTEMPT,
      })
      .expect(200);

    const edited = found(await loggedResult(result.id), 'logged result');
    expect(edited.attempts[0]).toMatchObject({ id: attempt.id, value: 1234 });
    expect(edited.attempts[0].edits.map((edit) => edit.comment)).toEqual([
      'Manually entered',
      'Updated',
    ]);
  });

  it('logs the result with the extras given and the originals restored', async () => {
    await enterAttempt(1);
    await enterAttempt(2);
    const result = await resultOf();

    await request(server())
      .post('/attempt/give-extras-for-all')
      .set(auth(delegate))
      .send({
        resultId: result.id,
        attemptIds: result.attempts.map((a) => a.id),
        comment: `${PREFIX} illegal cube`,
        useFreshSet: true,
        removeFromLive: false,
      })
      .expect(200);

    const given = found(await loggedResult(result.id), 'logged result');
    expect(given.extraGrants).toHaveLength(1);
    expect(given.attempts.map((a) => a.status)).toEqual([
      'extra_given',
      'extra_given',
    ]);

    await request(server())
      .post('/attempt/restore-extra-grant')
      .set(auth(delegate))
      .send({ grantId: given.extraGrants[0].id })
      .expect(200);

    const restored = found(await loggedResult(result.id), 'logged result');
    expect(restored.attempts.map((a) => a.status)).toEqual([
      'standard',
      'standard',
    ]);
  });

  it('logs a deleted attempt with its incident, and its emptied result as gone', async () => {
    await enterAttempt(1);
    const result = await resultOf();
    const [attempt] = result.attempts;
    const incident = await db.noteworthyIncident.create({
      data: {
        title: `${PREFIX} pop`,
        attemptId: attempt.id,
        createdById: users.userIds.DELEGATE,
      },
    });
    since = await lastSeq();

    await request(server())
      .delete(`/attempt/${attempt.id}`)
      .set(auth(delegate))
      .expect(200);

    // The incident stays, no longer on the attempt
    const incidentEntries = await logged('noteworthyIncident', incident.id);
    expect(incidentEntries).toHaveLength(1);
    expect(incidentEntries[0].data).toMatchObject({
      title: `${PREFIX} pop`,
      attemptId: null,
      resultId: null,
    });
    // Its last attempt gone, the result goes too
    expect(await loggedResult(result.id)).toBeNull();
  });
});
