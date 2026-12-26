import { INestApplication } from '@nestjs/common';
import { DbService } from 'src/db/db.service';
import * as request from 'supertest';

import { Role } from '../src/generated/prisma/client';
import { found } from '../src/test-utils/found';
import { createTestApp } from './helpers/app.helper';
import { listenOnLoopback } from './helpers/loopback.helper';
import {
  createUserWithRoles,
  deleteSetupUsers,
  SETUP_USER_PREFIX,
  TestUser,
} from './helpers/setup-roles.helper';

const SUFFIX = 'settings-account';

describe('Account settings & quick actions (e2e)', () => {
  let app: INestApplication;
  let db: DbService;
  let staff: TestUser;
  let alice: TestUser;
  let bob: TestUser;
  let privateActionId: string;
  let sharedActionId: string;

  const server = () => app.getHttpServer();
  const as = (user: TestUser, req: request.Test) =>
    req.set('Authorization', `Bearer ${user.token}`);
  const quickAction = (name: string, isShared: boolean) => ({
    name: `${SETUP_USER_PREFIX}${name}`,
    comment: `${name} comment`,
    giveExtra: !isShared,
    isShared,
  });

  beforeAll(async () => {
    ({ app, db } = await createTestApp());
    await listenOnLoopback(app);
    await deleteSetupUsers(db, SUFFIX);
    staff = await createUserWithRoles(app, db, `staff-${SUFFIX}`, [Role.STAFF]);
    alice = await createUserWithRoles(app, db, `alice-${SUFFIX}`, [
      Role.DELEGATE,
    ]);
    bob = await createUserWithRoles(app, db, `bob-${SUFFIX}`, [Role.DELEGATE]);
  }, 30000);

  afterAll(async () => {
    // Quick actions are removed with their owners (cascade)
    await deleteSetupUsers(db, SUFFIX);
    await app.close();
  }, 30000);

  describe('GET/PUT /settings', () => {
    it('returns the own account settings', async () => {
      const res = await as(staff, request(server()).get('/settings')).expect(
        200,
      );

      expect(res.body).toEqual({
        username: staff.username,
        roles: [Role.STAFF],
        wcaUserId: null,
        createdAt: expect.any(String),
        updatedAt: expect.any(String),
      });
    });

    it('changes the own username', async () => {
      const newUsername = `${SETUP_USER_PREFIX}staff-renamed-${SUFFIX}`;

      const res = await as(staff, request(server()).put('/settings'))
        .send({ username: newUsername })
        .expect(200);

      expect(res.body).toMatchObject({
        username: newUsername,
        roles: [Role.STAFF],
      });
      expect(
        found(await db.user.findUnique({ where: { id: staff.id } }), 'staff')
          .username,
      ).toBe(newUsername);
    });

    it('refuses a username for an account with a WCA ID', async () => {
      const wcaUser = await createUserWithRoles(app, db, `wca-${SUFFIX}`, [
        Role.STAFF,
      ]);
      await db.user.update({
        where: { id: wcaUser.id },
        data: { wcaUserId: 990_000_301 },
      });

      await as(wcaUser, request(server()).put('/settings'))
        .send({ username: `${SETUP_USER_PREFIX}wca-renamed-${SUFFIX}` })
        .expect(400);

      expect(
        found(await db.user.findUnique({ where: { id: wcaUser.id } }), 'user')
          .username,
      ).toBe(wcaUser.username);
    });

    it('rejects an empty username', async () => {
      await as(staff, request(server()).put('/settings'))
        .send({ username: '' })
        .expect(400);
    });

    it('ignores fields other than username and notification token', async () => {
      await as(staff, request(server()).put('/settings'))
        .send({
          username: `${SETUP_USER_PREFIX}staff-renamed-${SUFFIX}`,
          roles: [Role.ADMIN],
        })
        .expect(200);

      expect(
        found(await db.user.findUnique({ where: { id: staff.id } }), 'staff')
          .roles,
      ).toEqual([Role.STAFF]);
    });
  });

  describe('page tips', () => {
    it('starts with no answer', async () => {
      const res = await as(
        alice,
        request(server()).get('/settings/tips'),
      ).expect(200);
      expect(res.body).toEqual({ enabled: null, seen: [] });
    });

    it('keeps the answer and the seen tips of this user only', async () => {
      await as(alice, request(server()).put('/settings/tips'))
        .send({ enabled: true, seen: ['home', 'incidents'] })
        .expect(200);

      const mine = await as(
        alice,
        request(server()).get('/settings/tips'),
      ).expect(200);
      expect(mine.body).toEqual({ enabled: true, seen: ['home', 'incidents'] });
      const other = await as(
        bob,
        request(server()).get('/settings/tips'),
      ).expect(200);
      expect(other.body).toEqual({ enabled: null, seen: [] });
    });

    it('works for staff', async () => {
      await as(staff, request(server()).put('/settings/tips'))
        .send({ enabled: false, seen: [] })
        .expect(200);
    });

    it.each([
      { seen: [] },
      { enabled: null, seen: [] },
      { enabled: true, seen: [1] },
      { enabled: true, seen: ['x'.repeat(41)] },
    ])('rejects %j', async (body) => {
      await as(alice, request(server()).put('/settings/tips'))
        .send(body)
        .expect(400);
    });

    it('needs a signed-in user', async () => {
      await request(server()).get('/settings/tips').expect(401);
    });
  });

  describe('quick actions', () => {
    it('creates a private and a shared quick action', async () => {
      const privateRes = await as(
        alice,
        request(server()).post('/settings/quick-actions'),
      )
        .send(quickAction('private', false))
        .expect(201);
      const sharedRes = await as(
        alice,
        request(server()).post('/settings/quick-actions'),
      )
        .send(quickAction('shared', true))
        .expect(201);

      expect(privateRes.body).toMatchObject({
        ...quickAction('private', false),
        userId: alice.id,
      });
      privateActionId = privateRes.body.id;
      sharedActionId = sharedRes.body.id;
    });

    it('rejects a quick action without flags', async () => {
      await as(alice, request(server()).post('/settings/quick-actions'))
        .send({ name: 'incomplete' })
        .expect(400);
    });

    it('shows the owner both actions', async () => {
      const res = await as(
        alice,
        request(server()).get('/settings/quick-actions'),
      ).expect(200);

      const ids = res.body.map((a: { id: string }) => a.id);
      expect(ids).toEqual(
        expect.arrayContaining([privateActionId, sharedActionId]),
      );
    });

    it('shows other delegates only the shared action', async () => {
      const res = await as(
        bob,
        request(server()).get('/settings/quick-actions'),
      ).expect(200);

      const ids = res.body.map((a: { id: string }) => a.id);
      expect(ids).toContain(sharedActionId);
      expect(ids).not.toContain(privateActionId);
      expect(
        res.body.find((a: { id: string }) => a.id === sharedActionId).user,
      ).toEqual({ id: alice.id, fullName: expect.any(String) });
    });

    it('lets another delegate edit a shared action', async () => {
      await as(
        bob,
        request(server()).put(`/settings/quick-actions/${sharedActionId}`),
      )
        .send({ ...quickAction('shared', true), comment: 'edited by bob' })
        .expect(200);

      expect(
        found(
          await db.quickAction.findUnique({ where: { id: sharedActionId } }),
          'shared quick action',
        ).comment,
      ).toBe('edited by bob');
    });

    it("returns 404 for someone else's private action", async () => {
      await as(
        bob,
        request(server()).put(`/settings/quick-actions/${privateActionId}`),
      )
        .send({ ...quickAction('private', false), comment: 'hijacked' })
        .expect(404);
      await as(
        bob,
        request(server()).delete(`/settings/quick-actions/${privateActionId}`),
      ).expect(404);
    });

    it("never changes someone else's private action", async () => {
      await as(
        bob,
        request(server()).put(`/settings/quick-actions/${privateActionId}`),
      ).send({ ...quickAction('private', false), comment: 'hijacked' });
      await as(
        bob,
        request(server()).delete(`/settings/quick-actions/${privateActionId}`),
      );

      expect(
        await db.quickAction.findUnique({ where: { id: privateActionId } }),
      ).toMatchObject({ comment: 'private comment', userId: alice.id });
    });

    it('lets the owner delete a private action', async () => {
      await as(
        alice,
        request(server()).delete(`/settings/quick-actions/${privateActionId}`),
      ).expect(204);

      expect(
        await db.quickAction.findUnique({ where: { id: privateActionId } }),
      ).toBeNull();
    });
  });
});
