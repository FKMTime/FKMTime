import { INestApplication } from '@nestjs/common';
import { DbService } from 'src/db/db.service';
import * as request from 'supertest';

import { AttemptStatus, AttemptType } from '../src/generated/prisma/client';
import { found } from '../src/test-utils/found';
import { createTestApp } from './helpers/app.helper';

const ROUND_ID = '333-r1';

describe('AttemptController (e2e)', () => {
  let app: INestApplication;
  let db: DbService;
  let adminToken: string;
  let competitorId: string;
  let attemptId: string;
  let secondAttemptId: string;
  let resultId: string | null;

  beforeAll(async () => {
    ({ app, db, adminToken } = await createTestApp());
    const person = found(
      await db.person.findFirst({ orderBy: { registrantId: 'asc' } }),
      'seeded person',
    );
    competitorId = person.id;
  }, 30000);

  afterAll(async () => {
    // Clean up attempts → results created during tests
    if (resultId) {
      await db.attempt.deleteMany({ where: { resultId } });
      await db.result.deleteMany({ where: { id: resultId } });
    }
    await db.attemptEditLog.deleteMany({
      where: {
        attempt: { result: { personId: competitorId, roundId: ROUND_ID } },
      },
    });
    await db.attempt.deleteMany({
      where: { result: { personId: competitorId, roundId: ROUND_ID } },
    });
    await db.result.deleteMany({
      where: { personId: competitorId, roundId: ROUND_ID },
    });
    await app.close();
  }, 30000);

  describe('POST /attempt', () => {
    it('creates an attempt', async () => {
      const res = await request(app.getHttpServer())
        .post('/attempt')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          attemptNumber: 1,
          value: 1000,
          penalty: 0,
          roundId: ROUND_ID,
          competitorId,
          status: AttemptStatus.STANDARD,
          type: AttemptType.STANDARD_ATTEMPT,
        })
        .expect(201);

      expect(res.body).toEqual({ message: 'Attempt created successfully' });

      const result = await db.result.findFirst({
        where: { personId: competitorId, roundId: ROUND_ID },
        include: { attempts: true },
      });
      expect(result).toBeTruthy();
      const { id, attempts } = found(result, 'result');
      resultId = id;
      attemptId = attempts[0].id;
    });

    it('creates a second attempt', async () => {
      await request(app.getHttpServer())
        .post('/attempt')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          attemptNumber: 2,
          value: 1200,
          penalty: 0,
          roundId: ROUND_ID,
          competitorId,
          status: AttemptStatus.STANDARD,
          type: AttemptType.STANDARD_ATTEMPT,
        })
        .expect(201);

      const result = await db.result.findFirst({
        where: { personId: competitorId, roundId: ROUND_ID },
        include: { attempts: { orderBy: { attemptNumber: 'asc' } } },
      });
      secondAttemptId = found(result, 'result').attempts[1].id;
    });

    it('returns 409 for duplicate attempt number + type', async () => {
      await request(app.getHttpServer())
        .post('/attempt')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          attemptNumber: 1,
          value: 999,
          penalty: 0,
          roundId: ROUND_ID,
          competitorId,
          status: AttemptStatus.STANDARD,
          type: AttemptType.STANDARD_ATTEMPT,
        })
        .expect(409);
    });

    describe('attempt numbers of the round', () => {
      const enter = (attemptNumber: number, more = {}) =>
        request(app.getHttpServer())
          .post('/attempt')
          .set('Authorization', `Bearer ${adminToken}`)
          .send({
            attemptNumber,
            value: 900,
            penalty: 0,
            roundId: ROUND_ID,
            competitorId,
            status: AttemptStatus.STANDARD,
            type: AttemptType.STANDARD_ATTEMPT,
            ...more,
          });
      const saved = () =>
        db.attempt.findMany({
          where: { result: { personId: competitorId, roundId: ROUND_ID } },
          select: { attemptNumber: true, type: true },
          orderBy: { attemptNumber: 'asc' },
        });

      it.each([0, -3, 6])('refuses attempt %i of five', async (number) => {
        const before = await saved();
        await enter(number).expect(400);
        expect(await saved()).toEqual(before);
      });

      it('leaves no empty result behind when it refuses one', async () => {
        await enter(6, { roundId: '222-r1' }).expect(400);
        expect(
          await db.result.count({
            where: { personId: competitorId, roundId: '222-r1' },
          }),
        ).toBe(0);
      });

      it('takes the last attempt, and extras past it', async () => {
        await enter(5).expect(201);
        await enter(6, { type: AttemptType.EXTRA_ATTEMPT }).expect(201);
        await db.attempt.deleteMany({
          where: {
            result: { personId: competitorId, roundId: ROUND_ID },
            attemptNumber: { in: [5, 6] },
          },
        });
      });

      it('refuses renumbering an attempt past the last one', async () => {
        const update = (attemptNumber: number) =>
          request(app.getHttpServer())
            .put(`/attempt/${secondAttemptId}`)
            .set('Authorization', `Bearer ${adminToken}`)
            .send({
              attemptNumber,
              value: 1200,
              penalty: 0,
              status: AttemptStatus.STANDARD,
              type: AttemptType.STANDARD_ATTEMPT,
            });
        const res = await update(6).expect(400);
        expect(res.body.message).toMatch(/goes up to attempt 5$/);

        // One saved past it earlier can still be corrected
        await db.attempt.update({
          where: { id: secondAttemptId },
          data: { attemptNumber: 6 },
        });
        await update(6).expect(200);
        await update(2).expect(200);
      });
    });

    it('returns 401 when not authenticated', async () => {
      await request(app.getHttpServer())
        .post('/attempt')
        .send({
          attemptNumber: 3,
          value: 1000,
          penalty: 0,
          roundId: ROUND_ID,
          competitorId,
          status: AttemptStatus.STANDARD,
          type: AttemptType.STANDARD_ATTEMPT,
        })
        .expect(401);
    });
  });

  describe('GET /attempt/:id', () => {
    it('returns attempt by id', async () => {
      const res = await request(app.getHttpServer())
        .get(`/attempt/${attemptId}`)
        .set('Authorization', `Bearer ${adminToken}`)
        .expect(200);

      expect(res.body.attempt).toMatchObject({
        id: attemptId,
        value: 1000,
        attemptNumber: 1,
      });
      expect(res.body).toHaveProperty('previousIncidents');
    });

    it('returns 401 when not authenticated', async () => {
      await request(app.getHttpServer())
        .get(`/attempt/${attemptId}`)
        .expect(401);
    });
  });

  describe('GET /attempt/:id/edit-log', () => {
    it('returns edit log for attempt', async () => {
      const res = await request(app.getHttpServer())
        .get(`/attempt/${attemptId}/edit-log`)
        .set('Authorization', `Bearer ${adminToken}`)
        .expect(200);

      expect(Array.isArray(res.body)).toBe(true);
      expect(res.body.length).toBeGreaterThan(0);
      expect(res.body[0]).toHaveProperty('comment');
      expect(res.body[0]).toHaveProperty('editedAt');
    });
  });

  describe('GET /attempt/round/:roundId/recent', () => {
    it('returns recent attempts for a round', async () => {
      const res = await request(app.getHttpServer())
        .get(`/attempt/round/${ROUND_ID}/recent`)
        .set('Authorization', `Bearer ${adminToken}`)
        .expect(200);

      expect(res.body).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ id: attemptId, resultId }),
          expect.objectContaining({ id: secondAttemptId, resultId }),
        ]),
      );
    });
  });

  describe('PUT /attempt/:id', () => {
    it('updates an attempt', async () => {
      await request(app.getHttpServer())
        .put(`/attempt/${attemptId}`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          attemptNumber: 1,
          value: 1100,
          penalty: 2,
          status: AttemptStatus.STANDARD,
          type: AttemptType.STANDARD_ATTEMPT,
        })
        .expect(200);

      const updated = found(
        await db.attempt.findUnique({ where: { id: attemptId } }),
        'attempt',
      );
      expect(updated.value).toBe(1100);
      expect(updated.penalty).toBe(2);
    });

    it('returns 400 when judge equals competitor', async () => {
      await request(app.getHttpServer())
        .put(`/attempt/${attemptId}`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          attemptNumber: 1,
          value: 1100,
          penalty: 0,
          status: AttemptStatus.STANDARD,
          type: AttemptType.STANDARD_ATTEMPT,
          judgeId: competitorId,
        })
        .expect(400);
    });

    it('returns 401 when not authenticated', async () => {
      await request(app.getHttpServer())
        .put(`/attempt/${attemptId}`)
        .send({
          attemptNumber: 1,
          value: 999,
          penalty: 0,
          status: AttemptStatus.STANDARD,
          type: AttemptType.STANDARD_ATTEMPT,
        })
        .expect(401);
    });
  });

  describe('PUT /attempt/arrangement', () => {
    const arrange = (body: object) =>
      request(app.getHttpServer())
        .put('/attempt/arrangement')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ resultId, ...body });
    const stored = (id: string) =>
      db.attempt.findUniqueOrThrow({ where: { id } });

    it('swaps two attempts and puts them back', async () => {
      await arrange({
        attempts: [{ chain: [secondAttemptId] }, { chain: [attemptId] }],
        notCounted: [],
      }).expect(200);
      expect((await stored(secondAttemptId)).attemptNumber).toBe(1);
      expect((await stored(attemptId)).attemptNumber).toBe(2);

      await arrange({
        attempts: [{ chain: [attemptId] }, { chain: [secondAttemptId] }],
        notCounted: [],
      }).expect(200);
      expect((await stored(attemptId)).attemptNumber).toBe(1);
      expect((await stored(secondAttemptId)).attemptNumber).toBe(2);
    });

    it('sets and clears the extra that replaces an attempt', async () => {
      const extra = await db.attempt.create({
        data: {
          resultId: found(resultId, 'result id'),
          attemptNumber: 1,
          value: 900,
          penalty: 0,
          status: AttemptStatus.STANDARD,
          type: AttemptType.EXTRA_ATTEMPT,
          solvedAt: new Date(),
        },
      });

      await arrange({
        attempts: [
          { chain: [attemptId, extra.id] },
          { chain: [secondAttemptId] },
        ],
        notCounted: [],
      }).expect(200);
      expect(await stored(attemptId)).toMatchObject({
        status: AttemptStatus.EXTRA_GIVEN,
        replacedBy: 1,
      });

      await arrange({
        attempts: [{ chain: [attemptId] }, { chain: [secondAttemptId] }],
        notCounted: [extra.id],
      }).expect(200);
      expect(await stored(attemptId)).toMatchObject({
        status: AttemptStatus.STANDARD,
        replacedBy: null,
      });

      await db.attempt.delete({ where: { id: extra.id } });
    });

    it('refuses attempts of another result', async () => {
      const person = found(
        await db.person.findFirst({
          where: { canCompete: true, results: { none: { roundId: ROUND_ID } } },
        }),
        'person with no result in the round',
      );
      const other = await db.result.create({
        data: {
          personId: person.id,
          eventId: '333',
          roundId: ROUND_ID,
          attempts: {
            create: {
              attemptNumber: 3,
              value: 1200,
              penalty: 0,
              status: AttemptStatus.STANDARD,
              type: AttemptType.STANDARD_ATTEMPT,
              solvedAt: new Date(),
            },
          },
        },
        include: { attempts: true },
      });
      try {
        await arrange({
          attempts: [
            { chain: [other.attempts[0].id] },
            { chain: [secondAttemptId] },
          ],
          notCounted: [],
        }).expect(409);
        expect((await stored(other.attempts[0].id)).attemptNumber).toBe(3);
        expect((await stored(secondAttemptId)).attemptNumber).toBe(2);
      } finally {
        await db.result.delete({ where: { id: other.id } });
      }
    });

    it('returns 401 when not authenticated', async () => {
      await request(app.getHttpServer())
        .put('/attempt/arrangement')
        .send({ resultId, attempts: [], notCounted: [] })
        .expect(401);
    });
  });

  describe('POST /attempt/scorecard', () => {
    it('enters a scorecard with new and updated attempts', async () => {
      const res = await request(app.getHttpServer())
        .post('/attempt/scorecard')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          roundId: ROUND_ID,
          personId: competitorId,
          attempts: [
            {
              id: attemptId,
              attemptNumber: 1,
              value: 950,
              penalty: 0,
              status: AttemptStatus.STANDARD,
              type: AttemptType.STANDARD_ATTEMPT,
            },
          ],
          newAttempts: [
            {
              attemptNumber: 3,
              value: 1050,
              penalty: 0,
              roundId: ROUND_ID,
              competitorId,
              status: AttemptStatus.STANDARD,
              type: AttemptType.STANDARD_ATTEMPT,
            },
          ],
        })
        .expect(200);

      expect(res.body).toEqual({
        message: 'Scorecard entered successfully',
        resultId,
      });

      const attempt1 = found(
        await db.attempt.findUnique({ where: { id: attemptId } }),
        'attempt',
      );
      expect(attempt1.value).toBe(950);
      expect(
        await db.attempt.findFirst({
          where: { resultId: found(resultId, 'result id'), attemptNumber: 3 },
        }),
      ).toMatchObject({ value: 1050, penalty: 0 });
    });

    it('saves nothing from a blank scorecard', async () => {
      const person = found(
        await db.person.findFirst({
          where: { canCompete: true, results: { none: { roundId: ROUND_ID } } },
        }),
        'person with no result in the round',
      );

      await request(app.getHttpServer())
        .post('/attempt/scorecard')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          roundId: ROUND_ID,
          personId: person.id,
          attempts: [],
          newAttempts: [],
        })
        .expect(400);

      expect(
        await db.result.findUnique({
          where: {
            personId_roundId: { personId: person.id, roundId: ROUND_ID },
          },
        }),
      ).toBeNull();
    });

    it('refuses an attempt of another competitor', async () => {
      await request(app.getHttpServer())
        .post('/attempt/scorecard')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          roundId: ROUND_ID,
          personId: 'someone-else',
          attempts: [
            {
              id: attemptId,
              attemptNumber: 1,
              value: 950,
              penalty: 0,
              status: AttemptStatus.STANDARD,
              type: AttemptType.STANDARD_ATTEMPT,
            },
          ],
          newAttempts: [],
        })
        .expect(400);
    });
  });

  describe('DELETE /attempt/:id', () => {
    it('deletes an attempt', async () => {
      // Entered by the scorecard test above
      const attempt3 = found(
        await db.attempt.findFirst({
          where: { resultId: found(resultId, 'result id'), attemptNumber: 3 },
        }),
        'attempt 3 from the scorecard test',
      );

      const res = await request(app.getHttpServer())
        .delete(`/attempt/${attempt3.id}`)
        .set('Authorization', `Bearer ${adminToken}`)
        .expect(200);

      // Attempts 1 and 2 are left, so the result stays
      expect(res.body.resultDeleted).toBe(false);
      expect(
        await db.attempt.findUnique({ where: { id: attempt3.id } }),
      ).toBeNull();
    });

    it('deletes result when last attempt is deleted', async () => {
      // Delete remaining attempts one by one until result is gone
      const attempts = await db.attempt.findMany({
        where: { resultId: found(resultId, 'result id') },
      });
      let lastBody: any;
      for (const a of attempts) {
        const res = await request(app.getHttpServer())
          .delete(`/attempt/${a.id}`)
          .set('Authorization', `Bearer ${adminToken}`)
          .expect(200);
        lastBody = res.body;
      }
      expect(lastBody.resultDeleted).toBe(true);
      expect(
        await db.result.findUnique({
          where: { id: found(resultId, 'result id') },
        }),
      ).toBeNull();
      resultId = null;
    });

    it('returns 404 for non-existent attempt', async () => {
      await request(app.getHttpServer())
        .delete('/attempt/00000000-0000-0000-0000-000000000000')
        .set('Authorization', `Bearer ${adminToken}`)
        .expect(404);
    });

    it('returns 401 when not authenticated', async () => {
      await request(app.getHttpServer())
        .delete(`/attempt/${attemptId}`)
        .expect(401);
    });
  });
});
