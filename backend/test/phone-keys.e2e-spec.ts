import { INestApplication } from '@nestjs/common';
import { DbService } from 'src/db/db.service';
import * as request from 'supertest';

import { Person, Role } from '../src/generated/prisma/client';
import { createTestApp } from './helpers/app.helper';
import { FakeCloud, newPhone } from './helpers/fake-cloud.helper';
import { listenOnLoopback } from './helpers/loopback.helper';
import { createUserWithRoles } from './helpers/setup-roles.helper';

describe('Phones from the FKMTime cloud (e2e)', () => {
  let app: INestApplication;
  let db: DbService;
  let adminToken: string;
  let cloud: FakeCloud;
  let first: Person;
  let second: Person;

  const server = () => app.getHttpServer();
  const refresh = () =>
    request(server())
      .post('/phone-keys/refresh')
      .set('Authorization', `Bearer ${adminToken}`);
  const cloudRows = () =>
    db.phoneKey.findMany({
      where: { source: 'cloud' },
      orderBy: { cardId: 'asc' },
    });

  beforeAll(async () => {
    FakeCloud.unconfigure();
    ({ app, db, adminToken } = await createTestApp());
    await listenOnLoopback(app);
    cloud = await FakeCloud.start();
    // The seed takes wcaUserId from the WCIF
    [first, second] = await db.person.findMany({
      where: { wcaUserId: { not: null } },
      orderBy: { registrantId: 'asc' },
      take: 2,
    });
    if (!first || !second) {
      throw new Error(
        'The seeded competition has no persons with a WCA account',
      );
    }
  });

  beforeEach(async () => {
    await db.phoneKey.deleteMany();
  });

  afterAll(async () => {
    FakeCloud.unconfigure();
    await db.phoneKey.deleteMany();
    await cloud.close();
    await app.close();
  });

  it('refuses a refresh while the server is not connected to the cloud', async () => {
    FakeCloud.unconfigure();

    const status = await request(server())
      .get('/phone-keys/status')
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    expect(status.body.configured).toBe(false);
    await refresh().expect(409);
  });

  it('lets only admins refresh', async () => {
    cloud.configure();
    const organizer = await createUserWithRoles(
      app,
      db,
      'phone-keys-organizer',
      [Role.ORGANIZER],
    );
    try {
      await request(server()).post('/phone-keys/refresh').expect(401);
      await request(server())
        .post('/phone-keys/refresh')
        .set('Authorization', `Bearer ${organizer.token}`)
        .expect(403);
    } finally {
      await db.user.delete({ where: { id: organizer.id } });
    }
  });

  describe('with the cloud configured', () => {
    const firstPhone = newPhone(0);
    const secondPhone = newPhone(0);

    beforeAll(() => {
      cloud.configure();
      firstPhone.key.wcaUserId = first.wcaUserId ?? 0;
      secondPhone.key.wcaUserId = second.wcaUserId ?? 0;
    });

    beforeEach(() => {
      cloud.failWith = null;
      cloud.unauthorizedResponses = 0;
      cloud.etag = `"${Date.now()}"`;
    });

    it('signs in with client credentials and stores the listed phones', async () => {
      const wrongId = newPhone(first.wcaUserId ?? 0);
      wrongId.key.phoneId = '9300000000000000001';
      const offCurve = newPhone(first.wcaUserId ?? 0);
      offCurve.key.publicKey = Buffer.concat([
        Buffer.from([0x02]),
        Buffer.alloc(31),
        Buffer.from([1]),
      ]).toString('base64url');
      const nobodyHere = newPhone(989_898);
      cloud.keys = [
        firstPhone.key,
        secondPhone.key,
        wrongId.key,
        offCurve.key,
        nobodyHere.key,
      ];

      const res = await refresh().expect(201);

      expect(res.body).toEqual({ added: 2, removed: 0, total: 2 });
      const token = cloud.tokenRequests.at(-1);
      expect(token?.get('grant_type')).toBe('client_credentials');
      expect(token?.get('client_id')).toBe('venue-test-client');
      expect(token?.get('client_secret')).toBe('venue-test-secret');
      expect(token?.get('scope')).toBe('venue');
      const rows = await cloudRows();
      expect(
        rows.map((row) => [row.personId, row.cardId, row.createdAt]),
      ).toEqual(
        expect.arrayContaining([
          [
            first.id,
            firstPhone.key.phoneId,
            new Date(firstPhone.key.createdAt),
          ],
          [
            second.id,
            secondPhone.key.phoneId,
            new Date(secondPhone.key.createdAt),
          ],
        ]),
      );
      expect(rows).toHaveLength(2);
      expect(
        Buffer.from(
          rows.find((row) => row.personId === first.id)?.publicKey ?? [],
        ),
      ).toEqual(firstPhone.compressed);
    });

    it('shows who has a phone in the persons list and their phones on the person', async () => {
      cloud.keys = [firstPhone.key];
      await refresh().expect(201);

      const list = await request(server())
        .get(`/person?page=1&pageSize=200`)
        .set('Authorization', `Bearer ${adminToken}`)
        .expect(200);
      const byId = new Map(
        list.body.data.map((p: { id: string; hasPhone: boolean }) => [
          p.id,
          p.hasPhone,
        ]),
      );
      expect(byId.get(first.id)).toBe(true);
      expect(byId.get(second.id)).toBe(false);

      const person = await request(server())
        .get(`/person/${first.id}`)
        .set('Authorization', `Bearer ${adminToken}`)
        .expect(200);
      expect(person.body.phoneKeys).toEqual([
        {
          id: expect.any(String),
          source: 'cloud',
          createdAt: firstPhone.key.createdAt,
          lastUsedAt: null,
        },
      ]);
    });

    it('asks with the last ETag and keeps the phones when nothing changed', async () => {
      cloud.keys = [firstPhone.key];
      await refresh().expect(201);
      const before = await cloudRows();

      const res = await refresh().expect(201);

      expect(cloud.keyRequests.at(-1)?.['if-none-match']).toBe(cloud.etag);
      expect(res.body).toEqual({ added: 0, removed: 0, total: 1 });
      expect(await cloudRows()).toEqual(before);
    });

    it('replaces the cloud phones and leaves phones from elsewhere alone', async () => {
      cloud.keys = [firstPhone.key, secondPhone.key];
      await refresh().expect(201);
      const elsewhere = newPhone(0);
      await db.phoneKey.create({
        data: {
          personId: second.id,
          cardId: elsewhere.key.phoneId,
          publicKey: new Uint8Array(elsewhere.compressed),
          source: 'tester',
        },
      });
      const replacement = newPhone(first.wcaUserId ?? 0);
      cloud.keys = [secondPhone.key, replacement.key];
      cloud.etag = '"replaced"';

      const res = await refresh().expect(201);

      expect(res.body).toEqual({ added: 1, removed: 1, total: 2 });
      const rows = await db.phoneKey.findMany();
      expect(rows.map((row) => row.cardId).sort()).toEqual(
        [
          secondPhone.key.phoneId,
          replacement.key.phoneId,
          elsewhere.key.phoneId,
        ].sort(),
      );
    });

    it('keeps the phones it has when the cloud cannot be reached', async () => {
      cloud.keys = [firstPhone.key];
      await refresh().expect(201);
      cloud.failWith = 503;
      cloud.etag = '"unreachable"';

      const res = await refresh().expect(502);

      expect(res.body.message).toMatch(/phones fetched before are kept/);
      expect((await cloudRows()).map((row) => row.cardId)).toEqual([
        firstPhone.key.phoneId,
      ]);
    });

    it('gets a new token once when the cloud refuses the cached one', async () => {
      cloud.keys = [firstPhone.key];
      await refresh().expect(201);
      const tokensBefore = cloud.tokenRequests.length;
      cloud.unauthorizedResponses = 1;
      cloud.etag = '"after-401"';

      await refresh().expect(201);

      expect(cloud.tokenRequests.length).toBe(tokensBefore + 1);
      expect(await cloudRows()).toHaveLength(1);
    });

    it('fetches the phones after a sync with the WCA', async () => {
      cloud.keys = [firstPhone.key];
      cloud.etag = '"after-sync"';
      const competition = await db.competition.findFirstOrThrow();
      const requestsBefore = cloud.keyRequests.length;

      await request(server())
        .post(`/competition/sync/${competition.wcaId}`)
        .set('Authorization', `Bearer ${adminToken}`)
        .expect(200);

      // The fetch runs after the sync has answered
      for (let i = 0; i < 50 && (await cloudRows()).length === 0; i++) {
        await new Promise((resolve) => setTimeout(resolve, 100));
      }
      expect(cloud.keyRequests.length).toBeGreaterThan(requestsBefore);
      expect((await cloudRows()).map((row) => row.personId)).toEqual([
        first.id,
      ]);
    });
  });
});
