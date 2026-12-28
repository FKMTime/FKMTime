import { INestApplication } from '@nestjs/common';
import { DbService } from 'src/db/db.service';
import * as request from 'supertest';

import { createTestApp } from './helpers/app.helper';
import {
  createRoleUsers,
  deleteSetupUsers,
} from './helpers/setup-roles.helper';

// SPEC-017: WCA records for the live solving board's record tags, fetched
// from the (dummy) WCA and kept in the database
describe('WCA records (e2e)', () => {
  let app: INestApplication;
  let db: DbService;
  let adminToken: string;
  let users: Awaited<ReturnType<typeof createRoleUsers>>;

  beforeAll(async () => {
    ({ app, db, adminToken } = await createTestApp());
    users = await createRoleUsers(app, db, 'records');
    await db.person.createMany({
      data: [
        { name: 'E2E Records Europe', countryIso2: 'PL' },
        { name: 'E2E Records Asia', countryIso2: 'JP' },
      ],
    });
  }, 30000);

  afterAll(async () => {
    await db.person.deleteMany({
      where: { name: { startsWith: 'E2E Records ' } },
    });
    await deleteSetupUsers(db, 'records');
    await app.close();
  });

  it('restricts record refresh to organisers and delegates', async () => {
    await request(app.getHttpServer()).post('/records/refresh').expect(401);
    await request(app.getHttpServer())
      .post('/records/refresh')
      .set('Authorization', `Bearer ${users.STAFF.token}`)
      .expect(403);
  });

  it('restricts record status to organisers and delegates', async () => {
    await request(app.getHttpServer()).get('/records/status').expect(401);
    await request(app.getHttpServer())
      .get('/records/status')
      .set('Authorization', `Bearer ${users.STAFF.token}`)
      .expect(403);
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

    expect(response.body.continents).toMatchObject({
      PL: '_Europe',
      JP: '_Asia',
    });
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
