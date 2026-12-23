import { INestApplication } from '@nestjs/common';
import { DbService } from 'src/db/db.service';
import { PersonHistoryService } from 'src/person-history/person-history.service';
import * as request from 'supertest';

import { Person } from '../src/generated/prisma/client';
import { createTestApp } from './helpers/app.helper';
import { FakeCloud } from './helpers/fake-cloud.helper';
import { listenOnLoopback } from './helpers/loopback.helper';

describe('Earlier FKMTime competitions from the cloud (e2e)', () => {
  let app: INestApplication;
  let db: DbService;
  let adminToken: string;
  let cloud: FakeCloud;
  let service: PersonHistoryService;
  let newcomer: Person;
  let regular: Person;
  let unlisted: Person;

  const server = () => app.getHttpServer();
  const history = (person: Person) =>
    db.fKMTimeHistory.findUnique({ where: { personId: person.id } });
  const none = (person: Person) => ({
    wcaUserId: person.wcaUserId ?? 0,
    competed: 0,
    judged: 0,
    scrambled: 0,
    ran: 0,
  });
  const listFirstFKMTimeCompetition = async () => {
    const res = await request(server())
      .get('/person?onlyFirstFKMTimeCompetition=true&pageSize=1000')
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    return res.body.data.map((p: { id: string }) => p.id);
  };

  beforeAll(async () => {
    FakeCloud.unconfigure();
    ({ app, db, adminToken } = await createTestApp());
    await listenOnLoopback(app);
    cloud = await FakeCloud.start();
    service = app.get(PersonHistoryService);
    // The seed takes wcaUserId from the WCIF
    [newcomer, regular, unlisted] = await db.person.findMany({
      where: { wcaUserId: { not: null } },
      orderBy: { registrantId: 'asc' },
      take: 3,
    });
    if (!newcomer || !regular || !unlisted) {
      throw new Error(
        'The seeded competition has too few persons with a WCA account',
      );
    }
  });

  beforeEach(async () => {
    await db.fKMTimeHistory.deleteMany();
    cloud.history = [];
    cloud.historyFailWith = null;
    cloud.historyUnauthorizedResponses = 0;
  });

  afterAll(async () => {
    FakeCloud.unconfigure();
    await db.fKMTimeHistory.deleteMany();
    await cloud.close();
    await app.close();
  });

  it('leaves the counts unknown while the server is not connected to the cloud', async () => {
    FakeCloud.unconfigure();
    const requestsBefore = cloud.historyRequests.length;

    await service.refreshQuietly();

    expect(cloud.historyRequests.length).toBe(requestsBefore);
    expect(await db.fKMTimeHistory.count()).toBe(0);
    expect(await listFirstFKMTimeCompetition()).toEqual([]);
  });

  describe('with the cloud configured', () => {
    beforeAll(() => cloud.configure());

    it('stores the counts of the people listed and leaves the rest unknown', async () => {
      cloud.history = [
        none(newcomer),
        { ...none(regular), competed: 2, judged: 1 },
        { ...none(regular), wcaUserId: 989_898, competed: 4 },
        { wcaUserId: unlisted.wcaUserId ?? 0, competed: -1 } as never,
      ];

      await service.refreshQuietly();

      expect(await history(newcomer)).toMatchObject({
        competed: 0,
        judged: 0,
        scrambled: 0,
        ran: 0,
      });
      expect(await history(regular)).toMatchObject({
        competed: 2,
        judged: 1,
        scrambled: 0,
        ran: 0,
      });
      expect(await history(unlisted)).toBeNull();
    });

    it('filters to people known to be at their first FKMTime competition', async () => {
      cloud.history = [none(newcomer), { ...none(regular), ran: 1 }];
      await service.refreshQuietly();

      expect(await listFirstFKMTimeCompetition()).toEqual([newcomer.id]);

      const list = await request(server())
        .get('/person?pageSize=1000')
        .set('Authorization', `Bearer ${adminToken}`)
        .expect(200);
      const byId = new Map(
        list.body.data.map((p: { id: string; fkmTimeHistory: unknown }) => [
          p.id,
          p.fkmTimeHistory,
        ]),
      );
      expect(byId.get(regular.id)).toMatchObject({
        competed: 0,
        judged: 0,
        scrambled: 0,
        ran: 1,
      });
      expect(byId.get(unlisted.id)).toBeNull();

      const person = await request(server())
        .get(`/person/${newcomer.id}`)
        .set('Authorization', `Bearer ${adminToken}`)
        .expect(200);
      expect(person.body.fkmTimeHistory).toEqual({
        competed: 0,
        judged: 0,
        scrambled: 0,
        ran: 0,
        fetchedAt: expect.any(String),
      });
    });

    it('forgets the counts of people the cloud stops listing', async () => {
      cloud.history = [none(newcomer), { ...none(regular), judged: 2 }];
      await service.refreshQuietly();
      cloud.history = [{ ...none(regular), judged: 3 }];

      await service.refreshQuietly();

      expect(await history(newcomer)).toBeNull();
      expect(await history(regular)).toMatchObject({ judged: 3 });
      expect(await listFirstFKMTimeCompetition()).toEqual([]);
    });

    it('keeps the counts it has when the cloud cannot be reached', async () => {
      cloud.history = [none(newcomer)];
      await service.refreshQuietly();
      cloud.historyFailWith = 503;
      cloud.history = [{ ...none(newcomer), competed: 3 }];

      await expect(service.refreshQuietly()).resolves.toBeUndefined();

      expect(await history(newcomer)).toMatchObject({ competed: 0 });
    });

    it('gets a new token once when the cloud refuses the cached one', async () => {
      cloud.history = [none(newcomer)];
      await service.refreshQuietly();
      const tokensBefore = cloud.tokenRequests.length;
      cloud.historyUnauthorizedResponses = 1;
      cloud.history = [{ ...none(newcomer), judged: 5 }];

      await service.refreshQuietly();

      expect(cloud.tokenRequests.length).toBe(tokensBefore + 1);
      expect(await history(newcomer)).toMatchObject({ judged: 5 });
    });

    it('fetches the counts after a sync with the WCA', async () => {
      cloud.history = [none(newcomer)];
      const competition = await db.competition.findFirstOrThrow();

      await request(server())
        .post(`/competition/sync/${competition.wcaId}`)
        .set('Authorization', `Bearer ${adminToken}`)
        .expect(200);

      // The fetch runs after the sync has answered
      for (let i = 0; i < 50 && !(await history(newcomer)); i++) {
        await new Promise((resolve) => setTimeout(resolve, 100));
      }
      expect(await history(newcomer)).toMatchObject({ competed: 0 });
    });
  });
});
