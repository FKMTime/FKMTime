import { INestApplication } from '@nestjs/common';
import { AuthService } from 'src/auth/auth.service';
import { DbService } from 'src/db/db.service';
import { Role } from 'src/generated/prisma/client';
import * as request from 'supertest';

import { createTestApp } from './helpers/app.helper';
import { loginWithFKMTimeAccount } from './helpers/auth.helper';
import { getGeneratedCompetition } from './helpers/dummy-wca.helper';

describe('AuthController (e2e)', () => {
  let app: INestApplication;
  let db: DbService;
  let adminToken: string;
  let wcaUserId: string;

  beforeAll(async () => {
    ({ app, db, adminToken } = await createTestApp());
  }, 30000);

  afterAll(async () => {
    if (wcaUserId) {
      await db.user.delete({ where: { id: wcaUserId } });
    }
    await app.close();
  }, 30000);

  describe('FKMTime Auth', () => {
    it('should login a user', async () => {
      const response = await request(app.getHttpServer())
        .post('/auth/login')
        .send({ username: 'admin', password: 'admin' })
        .expect(200);

      expect(response.body).toEqual({
        token: expect.any(String),
        userInfo: {
          id: expect.any(String),
          username: 'admin',
          roles: ['ADMIN'],
          fullName: 'Admin',
        },
      });
    });

    it('should return 401 when wrong credentials', async () => {
      await request(app.getHttpServer())
        .post('/auth/login')
        .send({ username: 'admin', password: 'wrong' })
        .expect(401);
    });

    it('should get user info', async () => {
      const response = await request(app.getHttpServer())
        .get('/auth/me')
        .set('Authorization', `Bearer ${adminToken}`)
        .expect(200);

      expect(response.body).toEqual({
        id: expect.any(String),
        username: 'admin',
        fullName: 'Admin',
        roles: ['ADMIN'],
        avatarUrl: null,
        wcaAccessToken: null,
      });
    });

    it('should return 401 when no token', async () => {
      await request(app.getHttpServer()).get('/auth/me').expect(401);
    });

    it('should change password', async () => {
      const user = await loginWithFKMTimeAccount(app, {
        username: 'admin',
        password: 'admin',
      });

      await request(app.getHttpServer())
        .put('/auth/password/change')
        .set('Authorization', `Bearer ${user.token}`)
        .send({ oldPassword: 'admin', newPassword: 'newPassword' })
        .expect(200);

      const newLogin = await loginWithFKMTimeAccount(app, {
        username: 'admin',
        password: 'newPassword',
      });

      // Restore via API so password stays properly bcrypt-hashed
      const restored = await request(app.getHttpServer())
        .put('/auth/password/change')
        .set('Authorization', `Bearer ${newLogin.token}`)
        .send({ oldPassword: 'newPassword', newPassword: 'admin' })
        .expect(200);
      // Each change ends the earlier sessions; this one gets a fresh token
      adminToken = restored.body.token;
    });

    it('should return 403 when wrong old password', async () => {
      await request(app.getHttpServer())
        .put('/auth/password/change')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ oldPassword: 'wrong', newPassword: 'newPassword' })
        .expect(403);
    });
  });

  describe('WCA Auth', () => {
    it('signs the competition organizer in without team privileges', async () => {
      const {
        accounts: { organizer },
      } = await getGeneratedCompetition();
      const response = await request(app.getHttpServer())
        .post('/auth/wca/login')
        .send({
          code: organizer.code,
          redirectUri: 'http://localhost:5173/auth/login',
        })
        .expect(200);

      expect(response.body).toEqual({
        token: expect.any(String),
        userInfo: expect.objectContaining({
          id: expect.any(String),
          fullName: expect.any(String),
          roles: ['ORGANIZER'],
          wcaAccessToken: expect.any(String),
        }),
      });
      wcaUserId = response.body.userInfo.id;
    });

    it('keeps WCA admin access across restarts and sign-ins until revoked locally', async () => {
      const {
        accounts: { delegate },
      } = await getGeneratedCompetition();
      const roles = [Role.ADMIN, Role.STAFF];
      const user = await db.user.create({
        data: { wcaUserId: delegate.wcaUserId, roles },
      });
      const signIn = () =>
        request(app.getHttpServer())
          .post('/auth/wca/login')
          .send({
            code: delegate.code,
            redirectUri: 'http://localhost:5173/auth/login',
          })
          .expect(200);
      try {
        const token = await app.get(AuthService).generateAuthJwt({
          userId: user.id,
          roles,
          tokenVersion: user.tokenVersion,
        });
        await app.close();
        ({ app, db, adminToken } = await createTestApp());
        const me = await request(app.getHttpServer())
          .get('/auth/me')
          .auth(token, { type: 'bearer' })
          .expect(200);
        expect(me.body.roles).toEqual(roles);
        expect((await signIn()).body.userInfo.roles).toEqual(roles);

        await db.user.update({
          where: { id: user.id },
          data: { roles: [Role.STAFF] },
        });
        expect((await signIn()).body.userInfo.roles).toEqual([Role.DELEGATE]);
      } finally {
        await db.user.delete({ where: { id: user.id } });
      }
    });
  });
});
