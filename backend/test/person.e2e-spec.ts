import { INestApplication } from '@nestjs/common';
import { DbService } from 'src/db/db.service';
import * as request from 'supertest';

import { found } from '../src/test-utils/found';
import { createTestApp } from './helpers/app.helper';

/** A phone's id: decimal, with the top bit of 64 set */
const PHONE_ID = (2n ** 63n + 12345n).toString();

describe('PersonController (e2e)', () => {
  let app: INestApplication;
  let db: DbService;
  let adminToken: string;
  let personId: string;

  beforeAll(async () => {
    ({ app, db, adminToken } = await createTestApp());
    const person = found(
      await db.person.findFirst({ orderBy: { registrantId: 'asc' } }),
      'first person',
    );
    personId = person.id;
  }, 30000);

  afterAll(async () => {
    await app.close();
  }, 30000);

  describe('GET /person', () => {
    it('returns paginated person list', async () => {
      const res = await request(app.getHttpServer())
        .get('/person?page=1&pageSize=5')
        .set('Authorization', `Bearer ${adminToken}`)
        .expect(200);

      expect(res.body).toHaveProperty('data');
      expect(res.body).toHaveProperty('count');
      expect(Array.isArray(res.body.data)).toBe(true);
    });

    it('returns 401 when not authenticated', async () => {
      await request(app.getHttpServer()).get('/person').expect(401);
    });
  });

  describe('GET /person/all', () => {
    it('returns all persons', async () => {
      const res = await request(app.getHttpServer())
        .get('/person/all')
        .set('Authorization', `Bearer ${adminToken}`)
        .expect(200);

      expect(Array.isArray(res.body)).toBe(true);
      expect(res.body.length).toBeGreaterThan(0);
    });

    it('filters by search', async () => {
      const match = await db.person.create({
        data: { name: 'E2E Search Target' },
      });
      try {
        const res = await request(app.getHttpServer())
          .get('/person/all')
          .query({ search: 'search target' })
          .set('Authorization', `Bearer ${adminToken}`)
          .expect(200);
        expect(res.body).toEqual([
          expect.objectContaining({ id: match.id, name: match.name }),
        ]);
      } finally {
        await db.person.delete({ where: { id: match.id } });
      }
    });

    it('returns 401 when not authenticated', async () => {
      await request(app.getHttpServer()).get('/person/all').expect(401);
    });
  });

  describe('GET /person/without-card', () => {
    it('returns persons without card count', async () => {
      const res = await request(app.getHttpServer())
        .get('/person/without-card')
        .set('Authorization', `Bearer ${adminToken}`)
        .expect(200);

      expect(res.body).toHaveProperty('count');
      expect(typeof res.body.count).toBe('number');
    });
  });

  describe('GET /person/check-in', () => {
    it('returns checked-in count', async () => {
      const res = await request(app.getHttpServer())
        .get('/person/check-in')
        .set('Authorization', `Bearer ${adminToken}`)
        .expect(200);

      expect(res.body).toHaveProperty('checkedInPersonsCount');
      expect(res.body).toHaveProperty('totalPersonsCount');
    });
  });

  describe('GET /person/:id', () => {
    it('returns person by id', async () => {
      const res = await request(app.getHttpServer())
        .get(`/person/${personId}`)
        .set('Authorization', `Bearer ${adminToken}`)
        .expect(200);

      expect(res.body).toHaveProperty('id', personId);
      expect(res.body).toHaveProperty('name');
      expect(res.body).toHaveProperty('registrantId');
    });

    it('returns 404 for a person who does not exist', async () => {
      await request(app.getHttpServer())
        .get('/person/00000000-0000-4000-8000-000000000000')
        .set('Authorization', `Bearer ${adminToken}`)
        .expect(404);
    });

    it('returns 401 when not authenticated', async () => {
      await request(app.getHttpServer()).get(`/person/${personId}`).expect(401);
    });
  });

  describe('PUT /person/:id', () => {
    it('updates a person', async () => {
      const person = found(
        await db.person.findUnique({ where: { id: personId } }),
        'person',
      );

      const res = await request(app.getHttpServer())
        .put(`/person/${personId}`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          cardId: 'E2E-TEST-CARD-001',
        })
        .expect(200);

      expect(res.body).toHaveProperty('message');

      // Restore original cardId
      await db.person.update({
        where: { id: personId },
        data: { cardId: person.cardId },
      });
    });

    it('refuses a phone id as a card', async () => {
      const before = found(
        await db.person.findUnique({ where: { id: personId } }),
        'person',
      );
      const res = await request(app.getHttpServer())
        .put(`/person/${personId}`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ cardId: PHONE_ID })
        .expect(400);

      expect(res.body.message).toBe('That is a phone, not a card');
      const after = found(
        await db.person.findUnique({ where: { id: personId } }),
        'person',
      );
      expect(after.cardId).toBe(before.cardId);
    });

    it('refuses a phone id as a card at check-in', async () => {
      const res = await request(app.getHttpServer())
        .post(`/person/check-in/${personId}`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ cardId: PHONE_ID })
        .expect(400);

      expect(res.body.message).toBe('That is a phone, not a card');
      expect(await db.person.count({ where: { cardId: PHONE_ID } })).toBe(0);
    });

    it('refuses a phone id as the card of a new person', async () => {
      const name = 'Phone Card Example';
      const res = await request(app.getHttpServer())
        .post('/person')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ name, gender: 'o', canCompete: false, cardId: PHONE_ID })
        .expect(400);

      expect(res.body.code).toBe('PHONE_NOT_CARD');
      expect(await db.person.count({ where: { name } })).toBe(0);
    });

    it('returns 401 when not authenticated', async () => {
      await request(app.getHttpServer())
        .put(`/person/${personId}`)
        .send({ cardId: 'UNAUTH' })
        .expect(401);
    });
  });

  describe('POST /person/check-in/:id', () => {
    it('checks in a person', async () => {
      await request(app.getHttpServer())
        .post(`/person/check-in/${personId}`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({})
        .expect(200);

      const updated = found(
        await db.person.findUnique({ where: { id: personId } }),
        'person',
      );
      expect(updated.checkedInAt).not.toBeNull();

      // Restore
      await db.person.update({
        where: { id: personId },
        data: { checkedInAt: null },
      });
    });

    it('returns 401 when not authenticated', async () => {
      await request(app.getHttpServer())
        .post(`/person/check-in/${personId}`)
        .expect(401);
    });
  });
});
