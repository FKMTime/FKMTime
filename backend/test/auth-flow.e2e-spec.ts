import { INestApplication } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { sha512 } from 'js-sha512';
import { DbService } from 'src/db/db.service';
import * as request from 'supertest';

import { AuthService } from '../src/auth/auth.service';
import { Role } from '../src/generated/prisma/client';
import { found } from '../src/test-utils/found';
import { createTestApp } from './helpers/app.helper';
import {
  DummyWcaAccount,
  getGeneratedCompetition,
} from './helpers/dummy-wca.helper';
import { listenOnLoopback } from './helpers/loopback.helper';
import {
  createUserWithRoles,
  deleteSetupUsers,
  SETUP_USER_PREFIX,
} from './helpers/setup-roles.helper';

const SUFFIX = 'auth-flow';
const REDIRECT_URI = 'http://localhost:5173/auth/login';
// Login endpoints allow 5 requests per minute per client address and app
// instance, so each block below starts its own app and stays within budget.
describe('Auth flows (e2e)', () => {
  /** Dummy WCA user who organizes (but does not delegate) the seeded competition */
  let organizer: DummyWcaAccount;
  /** Dummy WCA user with no rights to the seeded competition */
  let outsider: DummyWcaAccount;

  beforeAll(async () => {
    ({ organizer, outsider } = (await getGeneratedCompetition()).accounts);
  });

  describe('password login', () => {
    let app: INestApplication;
    let db: DbService;
    const legacyUsername = `${SETUP_USER_PREFIX}legacy-${SUFFIX}`;
    const wcaLinkedUsername = `${SETUP_USER_PREFIX}wca-linked-${SUFFIX}`;

    beforeAll(async () => {
      ({ app, db } = await createTestApp());
      await listenOnLoopback(app);
      await deleteSetupUsers(db, SUFFIX);
    }, 30000);

    afterAll(async () => {
      await deleteSetupUsers(db, SUFFIX);
      await app.close();
    }, 30000);

    it('rejects an unknown username with 401', async () => {
      const res = await request(app.getHttpServer())
        .post('/auth/login')
        .send({ username: 'e2e-nobody', password: 'whatever' })
        .expect(401);

      expect(res.body.message).toBe('Wrong credentials!');
    });

    it('upgrades a legacy sha512 password to bcrypt on first login', async () => {
      const user = await db.user.create({
        data: {
          username: legacyUsername,
          fullName: 'Legacy User',
          password: sha512('legacy-password'),
          roles: [Role.STAFF, Role.STAFF],
        },
      });

      const res = await request(app.getHttpServer())
        .post('/auth/login')
        .send({ username: legacyUsername, password: 'legacy-password' })
        .expect(200);

      expect(res.body).toEqual({
        token: expect.any(String),
        userInfo: {
          id: user.id,
          username: legacyUsername,
          fullName: 'Legacy User',
          roles: [Role.STAFF, Role.STAFF],
        },
      });
      const fromDb = found(
        await db.user.findUnique({ where: { id: user.id } }),
        'user',
      );
      expect(fromDb.password).toMatch(/^\$2[aby]\$12\$/);
      expect(fromDb.roles).toEqual([Role.STAFF]);
    });

    it('still accepts the same password after the upgrade', async () => {
      await request(app.getHttpServer())
        .post('/auth/login')
        .send({ username: legacyUsername, password: 'legacy-password' })
        .expect(200);
    });

    it('refuses an account with a WCA ID like a wrong password', async () => {
      await db.user.create({
        data: {
          username: wcaLinkedUsername,
          password: sha512('linked-password'),
          wcaUserId: 990_000_101,
          roles: [Role.ADMIN],
        },
      });

      const res = await request(app.getHttpServer())
        .post('/auth/login')
        .send({ username: wcaLinkedUsername, password: 'linked-password' })
        .expect(401);

      expect(res.body.message).toBe('Wrong credentials!');
    });
  });

  describe('login throttling', () => {
    let app: INestApplication;

    beforeAll(async () => {
      ({ app } = await createTestApp());
      await listenOnLoopback(app);
    }, 30000);

    afterAll(async () => {
      await app.close();
    }, 30000);

    it('answers 429 after five login attempts within a minute', async () => {
      // The login done by createTestApp counts as the first of the five: the
      // throttler normalizes ::ffff:127.0.0.1 to 127.0.0.1, so it shares a
      // bucket with the requests made after binding to loopback.
      for (let i = 0; i < 4; i++) {
        await request(app.getHttpServer())
          .post('/auth/login')
          .send({ username: 'admin', password: 'wrong' })
          .expect(401);
      }

      await request(app.getHttpServer())
        .post('/auth/login')
        .send({ username: 'admin', password: 'admin' })
        .expect(429);
    });

    it('throttles WCA login separately from password login', async () => {
      for (let i = 0; i < 5; i++) {
        await request(app.getHttpServer())
          .post('/auth/wca/login')
          .send({ code: outsider.code, redirectUri: REDIRECT_URI })
          .expect(403);
      }

      await request(app.getHttpServer())
        .post('/auth/wca/login')
        .send({ code: outsider.code, redirectUri: REDIRECT_URI })
        .expect(429);
    });
  });

  describe('WCA login', () => {
    let app: INestApplication;
    let db: DbService;

    const cleanUp = () =>
      db.user.deleteMany({
        where: {
          wcaUserId: { in: [organizer.wcaUserId, outsider.wcaUserId] },
        },
      });

    beforeAll(async () => {
      ({ app, db } = await createTestApp());
      await listenOnLoopback(app);
      await cleanUp();
    }, 30000);

    afterAll(async () => {
      await cleanUp();
      await app.close();
    }, 30000);

    it('refuses someone who cannot manage the competition', async () => {
      const res = await request(app.getHttpServer())
        .post('/auth/wca/login')
        .send({ code: outsider.code, redirectUri: REDIRECT_URI })
        .expect(403);

      expect(res.body.message).toBe(
        'You are not allowed to manage this competition',
      );
      expect(
        await db.user.count({ where: { wcaUserId: outsider.wcaUserId } }),
      ).toBe(0);
    });

    it('creates an ORGANIZER account for an organizer of the competition', async () => {
      const res = await request(app.getHttpServer())
        .post('/auth/wca/login')
        .send({ code: organizer.code, redirectUri: REDIRECT_URI })
        .expect(200);

      expect(res.body.userInfo).toMatchObject({
        id: expect.any(String),
        roles: [Role.ORGANIZER],
        wcaAccessToken: expect.any(String),
      });
      const fromDb = found(
        await db.user.findUnique({
          where: { id: res.body.userInfo.id },
        }),
        'user',
      );
      expect(fromDb).toMatchObject({
        wcaUserId: organizer.wcaUserId,
        roles: [Role.ORGANIZER],
        username: null,
        password: null,
      });

      const me = await request(app.getHttpServer())
        .get('/auth/me')
        .set('Authorization', `Bearer ${res.body.token}`)
        .expect(200);
      expect(me.body).toMatchObject({
        id: fromDb.id,
        roles: [Role.ORGANIZER],
      });
    });

    it('reuses the account and refreshes its roles on the next login', async () => {
      await db.user.updateMany({
        where: { wcaUserId: organizer.wcaUserId },
        data: { roles: [Role.STAFF], wcaAccessToken: null },
      });

      const res = await request(app.getHttpServer())
        .post('/auth/wca/login')
        .send({ code: organizer.code, redirectUri: REDIRECT_URI })
        .expect(200);

      const accounts = await db.user.findMany({
        where: { wcaUserId: organizer.wcaUserId },
      });
      expect(accounts).toHaveLength(1);
      expect(accounts[0]).toMatchObject({
        id: res.body.userInfo.id,
        roles: [Role.ORGANIZER],
        wcaAccessToken: expect.any(String),
        avatarUrl: expect.any(String),
      });
    });

    it('rejects a request without a code', async () => {
      await request(app.getHttpServer())
        .post('/auth/wca/login')
        .send({ redirectUri: REDIRECT_URI })
        .expect(400);
    });
  });

  describe('WCA login of an account added on the Users page', () => {
    let app: INestApplication;
    let db: DbService;
    const suffix = `${SUFFIX}-added-wca`;

    const cleanUp = async () => {
      await db.user.deleteMany({ where: { wcaUserId: outsider.wcaUserId } });
      await deleteSetupUsers(db, suffix);
    };

    beforeAll(async () => {
      ({ app, db } = await createTestApp());
      await listenOnLoopback(app);
      await cleanUp();
    }, 30000);

    afterAll(async () => {
      await cleanUp();
      await app.close();
    }, 30000);

    it('keeps the roles it was given when the person does not manage the competition', async () => {
      const addedBy = await createUserWithRoles(
        app,
        db,
        `organizer-${suffix}`,
        [Role.ORGANIZER],
      );
      await request(app.getHttpServer())
        .post('/user')
        .set('Authorization', `Bearer ${addedBy.token}`)
        .send({
          wcaId: outsider.wcaId,
          fullName: outsider.name,
          roles: [Role.STAFF],
        })
        .expect(201);

      const res = await request(app.getHttpServer())
        .post('/auth/wca/login')
        .send({ code: outsider.code, redirectUri: REDIRECT_URI })
        .expect(200);

      expect(res.body.userInfo.roles).toEqual([Role.STAFF]);
      const fromDb = await db.user.findMany({
        where: { wcaUserId: outsider.wcaUserId },
      });
      expect(fromDb).toHaveLength(1);
      expect(fromDb[0].roles).toEqual([Role.STAFF]);

      const me = await request(app.getHttpServer())
        .get('/auth/me')
        .set('Authorization', `Bearer ${res.body.token}`)
        .expect(200);
      expect(me.body.roles).toEqual([Role.STAFF]);
    });
  });

  describe('WCA login the WCA refuses', () => {
    let app: INestApplication;

    beforeAll(async () => {
      ({ app } = await createTestApp());
      await listenOnLoopback(app);
    }, 30000);

    afterAll(async () => {
      await app.close();
    }, 30000);

    it('answers 400 when the WCA does not accept the code', async () => {
      // The dummy WCA only issues tokens for codes starting with "code-"
      const res = await request(app.getHttpServer())
        .post('/auth/wca/login')
        .send({ code: 'not-a-wca-code', redirectUri: REDIRECT_URI })
        .expect(400);

      expect(res.body.message).toBe('The WCA did not accept the sign-in');
    });

    it('answers 502 when the WCA has no account for the token', async () => {
      // A token is issued for any "code-…", but /me 404s for an unknown user
      const res = await request(app.getHttpServer())
        .post('/auth/wca/login')
        .send({ code: 'code-1999NONE99-public', redirectUri: REDIRECT_URI })
        .expect(502);

      expect(res.body.message).toBe('Could not read the WCA account');
    });
  });

  describe('tokens and passwords', () => {
    let app: INestApplication;
    let db: DbService;

    beforeAll(async () => {
      ({ app, db } = await createTestApp());
      await listenOnLoopback(app);
      await deleteSetupUsers(db, `tokens-${SUFFIX}`);
    }, 30000);

    afterAll(async () => {
      await deleteSetupUsers(db, `tokens-${SUFFIX}`);
      await app.close();
    }, 30000);

    it('rejects a token signed with another secret', async () => {
      const user = await createUserWithRoles(
        app,
        db,
        `forged-tokens-${SUFFIX}`,
        [Role.STAFF],
      );
      const forged = new JwtService({ secret: 'not-the-server-secret' }).sign({
        userId: user.id,
        roles: [Role.ADMIN],
      });

      await request(app.getHttpServer())
        .get('/auth/me')
        .set('Authorization', `Bearer ${forged}`)
        .expect(401);
    });

    it('rejects the token of a deleted user', async () => {
      const user = await createUserWithRoles(
        app,
        db,
        `deleted-tokens-${SUFFIX}`,
        [Role.STAFF],
      );
      await db.user.delete({ where: { id: user.id } });

      await request(app.getHttpServer())
        .get('/auth/me')
        .set('Authorization', `Bearer ${user.token}`)
        .expect(401);
    });

    it('returns the current user without secrets', async () => {
      const user = await createUserWithRoles(app, db, `me-tokens-${SUFFIX}`, [
        Role.STAGE_LEADER,
      ]);

      const res = await request(app.getHttpServer())
        .get('/auth/me')
        .set('Authorization', `Bearer ${user.token}`)
        .expect(200);

      expect(res.body).toEqual({
        id: user.id,
        username: user.username,
        fullName: expect.any(String),
        roles: [Role.STAGE_LEADER],
        wcaAccessToken: null,
        avatarUrl: null,
      });
    });

    it('ends only the session that logged out', async () => {
      const user = await createUserWithRoles(
        app,
        db,
        `logout-tokens-${SUFFIX}`,
        [Role.STAFF],
      );
      const otherToken = await app
        .get(AuthService)
        .generateAuthJwt({ userId: user.id, roles: [Role.STAFF] });
      const me = (token: string) =>
        request(app.getHttpServer())
          .get('/auth/me')
          .set('Authorization', `Bearer ${token}`);
      const logout = () =>
        request(app.getHttpServer())
          .post('/auth/logout')
          .set('Authorization', `Bearer ${user.token}`);
      await me(user.token).expect(200);

      await logout().expect(204);

      await me(user.token).expect(401);
      await logout().expect(401);
      await me(otherToken).expect(200);
    });

    it('needs a sign-in to log out', async () => {
      await request(app.getHttpServer()).post('/auth/logout').expect(401);
    });

    it('changes the password of the current user only', async () => {
      const user = await createUserWithRoles(
        app,
        db,
        `password-tokens-${SUFFIX}`,
        [Role.STAFF],
      );
      await request(app.getHttpServer())
        .put(`/user/password/${user.id}`)
        .set(
          'Authorization',
          `Bearer ${(await createUserWithRoles(app, db, `org-tokens-${SUFFIX}`, [Role.ORGANIZER])).token}`,
        )
        .send({ password: 'first-password' })
        .expect(200);
      const adminBefore = found(
        await db.user.findFirst({ where: { username: 'admin' } }),
        'admin user',
      );
      // The organizer's reset ended the user's earlier sessions
      const login = await request(app.getHttpServer())
        .post('/auth/login')
        .send({ username: user.username, password: 'first-password' })
        .expect(200);

      await request(app.getHttpServer())
        .put('/auth/password/change')
        .set('Authorization', `Bearer ${login.body.token}`)
        .send({ oldPassword: 'first-password', newPassword: 'second-password' })
        .expect(200);

      const fromDb = found(
        await db.user.findUnique({ where: { id: user.id } }),
        'user',
      );
      expect(fromDb.password).toMatch(/^\$2[aby]\$12\$/);
      const adminAfter = found(
        await db.user.findFirst({ where: { username: 'admin' } }),
        'admin user',
      );
      expect(adminAfter.password).toBe(adminBefore.password);
    });

    it('refuses a password for an own account with a WCA ID', async () => {
      const user = await createUserWithRoles(app, db, `wca-tokens-${SUFFIX}`, [
        Role.STAFF,
      ]);
      const before = await db.user.update({
        where: { id: user.id },
        data: { wcaUserId: 990_000_102, password: sha512('first-password') },
      });

      await request(app.getHttpServer())
        .put('/auth/password/change')
        .set('Authorization', `Bearer ${user.token}`)
        .send({ oldPassword: 'first-password', newPassword: 'second-password' })
        .expect(400);

      const after = found(
        await db.user.findUnique({ where: { id: user.id } }),
        'user',
      );
      expect(after.password).toBe(before.password);
    });

    it('ends other sessions and gives this one a fresh token', async () => {
      const user = await createUserWithRoles(
        app,
        db,
        `revoke-tokens-${SUFFIX}`,
        [Role.STAFF],
      );
      await request(app.getHttpServer())
        .put(`/user/password/${user.id}`)
        .set(
          'Authorization',
          `Bearer ${(await createUserWithRoles(app, db, `org-revoke-tokens-${SUFFIX}`, [Role.ORGANIZER])).token}`,
        )
        .send({ password: 'first-password' })
        .expect(200);
      const login = await request(app.getHttpServer())
        .post('/auth/login')
        .send({ username: user.username, password: 'first-password' })
        .expect(200);

      const changed = await request(app.getHttpServer())
        .put('/auth/password/change')
        .set('Authorization', `Bearer ${login.body.token}`)
        .send({ oldPassword: 'first-password', newPassword: 'second-password' })
        .expect(200);

      await request(app.getHttpServer())
        .get('/auth/me')
        .set('Authorization', `Bearer ${login.body.token}`)
        .expect(401);
      await request(app.getHttpServer())
        .get('/auth/me')
        .set('Authorization', `Bearer ${changed.body.token}`)
        .expect(200);
    });

    it('rejects an empty new password', async () => {
      const user = await createUserWithRoles(
        app,
        db,
        `empty-tokens-${SUFFIX}`,
        [Role.STAFF],
      );

      await request(app.getHttpServer())
        .put('/auth/password/change')
        .set('Authorization', `Bearer ${user.token}`)
        .send({ oldPassword: 'x', newPassword: '' })
        .expect(400);
    });
  });
});
