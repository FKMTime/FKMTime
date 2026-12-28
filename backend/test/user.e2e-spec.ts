import { INestApplication } from '@nestjs/common';
import { DbService } from 'src/db/db.service';
import * as request from 'supertest';

import { found } from '../src/test-utils/found';
import { createTestApp } from './helpers/app.helper';
import { getGeneratedCompetition } from './helpers/dummy-wca.helper';

describe('UserController (e2e)', () => {
  let app: INestApplication;
  let db: DbService;
  let adminToken: string;
  let userId = '';

  beforeAll(async () => {
    ({ app, db, adminToken } = await createTestApp());
  }, 30000);

  afterAll(async () => {
    await db.user.deleteMany({
      where: { username: 'newuser' },
    });
    await app.close();
  }, 30000);

  it('returns all users', async () => {
    const response = await request(app.getHttpServer())
      .get('/user')
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);

    expect(response.body).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          id: expect.any(String),
          username: 'admin',
          fullName: 'Admin',
          roles: expect.arrayContaining(['ADMIN']),
          createdAt: expect.any(String),
          updatedAt: expect.any(String),
          wcaUserId: null,
          avatarUrl: null,
        }),
      ]),
    );
  });

  it('creates FKMTime user', async () => {
    await request(app.getHttpServer())
      .post('/user')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        username: 'newuser',
        fullName: 'New User',
        password: 'newpassword',
        roles: ['ADMIN'],
      })
      .expect(201);

    const userFromDb = found(
      await db.user.findFirst({ where: { username: 'newuser' } }),
      'new user',
    );

    userId = userFromDb.id;
  });

  it('creates WCA user', async () => {
    const { wcaId, wcaUserId } = (await getGeneratedCompetition()).accounts
      .outsider;
    try {
      await request(app.getHttpServer())
        .post('/user')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          wcaId,
          fullName: 'WCA User',
          roles: ['ADMIN'],
        })
        .expect(201);
      expect(await db.user.findFirst({ where: { wcaUserId } })).toMatchObject({
        username: null,
        password: null,
        fullName: 'WCA User',
        roles: ['ADMIN'],
      });
    } finally {
      await db.user.deleteMany({ where: { wcaUserId } });
    }
  });

  it('updates a user', async () => {
    await request(app.getHttpServer())
      .put(`/user/${userId}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        username: 'newuser',
        fullName: 'Updated User',
        roles: ['ADMIN'],
      })
      .expect(200);
  });

  it('updates a user password', async () => {
    await request(app.getHttpServer())
      .put(`/user/password/${userId}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        password: 'newpassword',
      })
      .expect(200);
  });

  it('deletes a user', async () => {
    await request(app.getHttpServer())
      .delete(`/user/${userId}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(204);
  });
});
