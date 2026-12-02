import { INestApplication } from '@nestjs/common';
import { DbService } from 'src/db/db.service';
import * as request from 'supertest';

import { createTestApp } from './helpers/app.helper';

// SPEC-017: WCA records for the live solving board's record tags, fetched
// from the (dummy) WCA and kept in the database
describe('WCA records (e2e)', () => {
  let app: INestApplication;
  let db: DbService;
  let adminToken: string;

  beforeAll(async () => {
    ({ app, db, adminToken } = await createTestApp());
  }, 30000);

  afterAll(async () => {
    await app.close();
  });

  it('lets only organisers refresh them', async () => {
    await request(app.getHttpServer()).post('/records/refresh').expect(401);
    await request(app.getHttpServer()).get('/records/status').expect(401);
  });

  it('stores the WCA records and says when they were fetched', async () => {
    const refreshed = await request(app.getHttpServer())
      .post('/records/refresh')
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(201);

    expect(refreshed.body.count).toBeGreaterThan(0);
    expect(await db.wcaRecord.count()).toBe(refreshed.body.count);
    expect(
      await db.wcaRecord.count({
        where: { scope: 'world', regionId: 'world' },
      }),
    ).toBeGreaterThan(0);

    const status = await request(app.getHttpServer())
      .get('/records/status')
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    expect(status.body.fetchedAt).toBe(refreshed.body.fetchedAt);
  });

  it("serves the records for the competition's events without logging in", async () => {
    const response = await request(app.getHttpServer())
      .get('/records/public')
      .expect(200);

    expect(response.body.fetchedAt).toEqual(expect.any(String));
    expect(response.body.records).toContainEqual(
      expect.objectContaining({
        eventId: '333',
        type: 'single',
        scope: 'world',
        regionId: 'world',
        value: expect.any(Number),
      }),
    );
    const competitionEvents = new Set(
      (
        (await db.competition.findFirstOrThrow()).wcif as {
          events: { id: string }[];
        }
      ).events.map((event) => event.id),
    );
    for (const record of response.body.records) {
      expect(competitionEvents.has(record.eventId)).toBe(true);
    }
  });

  it('maps every competitor country to its continent', async () => {
    const response = await request(app.getHttpServer())
      .get('/records/public')
      .expect(200);

    const people = await db.person.findMany({
      where: { canCompete: true, countryIso2: { not: null } },
      select: { countryIso2: true },
      distinct: ['countryIso2'],
    });
    for (const { countryIso2 } of people) {
      expect(response.body.continents[String(countryIso2)]).toMatch(/^_/);
    }
  });
});
