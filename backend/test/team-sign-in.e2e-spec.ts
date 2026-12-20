import { createHash, generateKeyPairSync, sign } from 'node:crypto';

import { INestApplication } from '@nestjs/common';
import { AppGateway } from 'src/app.gateway';
import { AuthService } from 'src/auth/auth.service';
import { SocketSessionSweepService } from 'src/auth/socketSessionSweep.service';
import { TeamSignInService } from 'src/auth/teamSignIn.service';
import { DbService } from 'src/db/db.service';
import { Role } from 'src/generated/prisma/client';
import { serverLogsRoom } from 'src/logging/serverLog.gateway';
import * as request from 'supertest';

import { createTestApp } from './helpers/app.helper';
import { getGeneratedCompetition } from './helpers/dummy-wca.helper';
import { FakeCloud } from './helpers/fake-cloud.helper';
import {
  connectSocketIo,
  listenOnRandomPort,
  waitForEvent,
  waitForRoomMembership,
} from './helpers/socketio.helper';

const origin = 'https://panel.example.test';
const key = generateKeyPairSync('ed25519');
const encode = (value: unknown) =>
  Buffer.from(JSON.stringify(value)).toString('base64url');

describe('FKMTime team sign-in (SPEC-023)', () => {
  let app: INestApplication;
  let db: DbService;
  let adminToken: string;
  let url: string;
  let cloud: FakeCloud;
  const server = () => app.getHttpServer();
  const me = (token: string) =>
    request(server()).get('/auth/me').auth(token, { type: 'bearer' });

  beforeAll(async () => {
    ({ app, db, adminToken } = await createTestApp());
    url = await listenOnRandomPort(app);
    cloud = await FakeCloud.start();
    cloud.teamKey = {
      ...key.publicKey.export({ format: 'jwk' }),
      kid: 'test-key',
      alg: 'EdDSA',
    };
    cloud.configure();
  });
  afterAll(async () => {
    FakeCloud.unconfigure();
    await db.user.deleteMany({
      where: { teamIdentity: { issuer: cloud.origin + '/api/auth' } },
    });
    await cloud.close();
    await app.close();
  });

  async function start(
    overrides: Record<string, unknown> = {},
    badSignature = false,
  ) {
    const { body } = await request(server())
      .post('/auth/team/start')
      .set('Origin', origin)
      .expect(200);
    const params = new URL(body.url).searchParams;
    expect(params.get('scope')).toBe('openid profile email');
    expect(params.get('redirect_uri')).toBe(origin + '/auth/team');
    expect(params.get('code_challenge_method')).toBe('S256');
    expect(body.url).not.toContain(body.proof);
    cloud.teamToken = (form) => {
      const verifier = form.get('code_verifier') ?? '';
      if (
        form.get('code') !== 'issued' ||
        form.get('redirect_uri') !== params.get('redirect_uri') ||
        form.get('client_id') !== params.get('client_id') ||
        form.get('client_secret') !== process.env.FKMTIME_AUTH_CLIENT_SECRET ||
        createHash('sha256').update(verifier).digest('base64url') !==
          params.get('code_challenge')
      )
        return null;
      const now = Math.floor(Date.now() / 1000);
      const claims = {
        iss: cloud.origin + '/api/auth',
        sub: 'member',
        aud: params.get('client_id'),
        iat: now,
        exp: now + 300,
        nonce: params.get('nonce'),
        name: 'Team Tester',
        email_verified: true,
        fkm_team: true,
        ...overrides,
      };
      const msg =
        encode({ alg: 'EdDSA', kid: 'test-key' }) + '.' + encode(claims);
      const signer = badSignature ? generateKeyPairSync('ed25519') : key;
      return (
        msg +
        '.' +
        sign(null, Buffer.from(msg), signer.privateKey).toString('base64url')
      );
    };
    return { code: 'issued', state: params.get('state'), proof: body.proof };
  }
  const finish = (data: object) =>
    request(server()).post('/auth/team/login').set('Origin', origin).send(data);

  it('hides team sign-in without configuration and never accepts a venue token', async () => {
    FakeCloud.unconfigure();
    await request(server()).get('/auth/team').expect(200, { enabled: false });
    await request(server())
      .post('/auth/team/start')
      .set('Origin', origin)
      .expect(503);
    cloud.configure();
    await request(server()).get('/auth/team').expect(200, { enabled: true });
    const login = await start();
    cloud.teamToken = undefined;
    await finish(login).expect(403);
  });

  it.each([
    ['issuer', { iss: 'https://elsewhere.example.test' }],
    ['panel', { aud: 'other-panel' }],
    ['expiry', { exp: 1 }],
    ['nonce', { nonce: 'other-request' }],
    ['subject', { sub: '' }],
    ['email', { email_verified: false }],
    ['missing team claim', { fkm_team: undefined }],
    ['non-boolean claim', { fkm_team: 'true' }],
    ['signature', {}],
  ] as const)(
    'rejects invalid %s before creating any account',
    async (field, claims) => {
      await finish(await start(claims, field === 'signature')).expect(403);
      expect(await db.teamIdentity.count()).toBe(0);
    },
  );

  it('binds state and proof to a single request and uses its PKCE verifier', async () => {
    const login = await start();
    await finish({ ...login, state: 'unknown' }).expect(400);
    await finish({ ...login, proof: 'another-tab' }).expect(400);
    await finish(login).expect(400);
    const older = await start();
    await start(); // the provider now expects the second challenge
    await finish(older).expect(403);
  });

  it('isolates WCA roles, protects credentials and ends HTTP and socket access', async () => {
    const {
      accounts: { outsider },
    } = await getGeneratedCompetition();
    const local = await db.user.create({
      data: { wcaUserId: outsider.wcaUserId, roles: [Role.STAFF] },
    });
    try {
      const login = await start({ wca_user_id: String(outsider.wcaUserId) });
      const {
        body: { token, userInfo },
      } = await finish(login).expect(200);
      await finish(login).expect(400);
      expect(userInfo).toMatchObject({ teamAccount: true, roles: ['ADMIN'] });
      expect(userInfo.id).not.toBe(local.id);
      const { body } = await me(token).expect(200);
      expect(body).toMatchObject({ teamAccount: true, wcaAccessToken: null });
      expect(
        (await db.user.findUniqueOrThrow({ where: { id: local.id } })).roles,
      ).toEqual(['STAFF']);
      const path = '/user/' + userInfo.id;
      const bearer = 'Bearer ' + adminToken;
      const staffToken = await app.get(AuthService).generateAuthJwt({
        userId: local.id,
        roles: local.roles,
        tokenVersion: local.tokenVersion,
      });
      await request(server())
        .post(path + '/end-team-sessions')
        .auth(staffToken, { type: 'bearer' })
        .expect(403);
      await request(server())
        .post('/user/' + local.id + '/end-team-sessions')
        .set('Authorization', bearer)
        .expect(404);
      const users = await request(server())
        .get('/user')
        .set('Authorization', bearer)
        .expect(200);
      expect(users.body).toContainEqual(
        expect.objectContaining({ id: userInfo.id, teamAccount: true }),
      );
      await request(server())
        .put(path)
        .set('Authorization', bearer)
        .send({ fullName: 'Changed', username: 'alias', roles: ['STAFF'] })
        .expect(403);
      await request(server())
        .put('/user/password/' + userInfo.id)
        .set('Authorization', bearer)
        .send({ password: 'changed' })
        .expect(403);
      await request(server())
        .delete(path)
        .set('Authorization', bearer)
        .expect(403);
      await request(server())
        .put('/settings')
        .auth(token, { type: 'bearer' })
        .send({ username: 'alias' })
        .expect(404);
      await finish(await start({ fkm_team: false })).expect(403);
      FakeCloud.unconfigure();
      await me(token).expect(200);
      const socket = await connectSocketIo(url, token);
      try {
        socket.emit('joinServerLogs', { source: 'backend' });
        await waitForRoomMembership(
          app.get(AppGateway),
          serverLogsRoom('backend'),
          socket,
        );
        const ended = waitForEvent(socket, 'disconnect');
        await request(server())
          .post(path + '/end-team-sessions')
          .set('Authorization', bearer)
          .expect(204);
        await app.get(SocketSessionSweepService).sweep();
        await ended;
        await me(token).expect(401);
      } finally {
        socket.close();
      }
      cloud.configure();
      // A second registered client can sign the same person in without a WCA link.
      process.env.FKMTIME_AUTH_CLIENT_ID = 'another-venue-client';
      const again = await finish(await start()).expect(200);
      expect(again.body.userInfo.id).toBe(userInfo.id);
      await me(token).expect(401);
    } finally {
      await db.user.delete({ where: { id: local.id } });
    }
  });

  it('resets only legacy WCA admins, exactly once, including concurrent startup', async () => {
    const {
      accounts: { outsider },
    } = await getGeneratedCompetition();
    const old = await db.user.create({
      data: {
        wcaUserId: outsider.wcaUserId + 100000,
        roles: [Role.ADMIN, Role.STAFF],
      },
    });
    const only = await db.user.create({
      data: { wcaUserId: outsider.wcaUserId, roles: [Role.ADMIN] },
    });
    try {
      const token = await app
        .get(AuthService)
        .generateAuthJwt({ userId: old.id, roles: old.roles, tokenVersion: 0 });
      await db.dataUpgrade.delete({ where: { name: 'reset-wca-admins' } });
      const upgrade = () => app.get(TeamSignInService).onModuleInit();
      await Promise.all([upgrade(), upgrade()]);
      await me(token).expect(401);
      await me(adminToken).expect(200);
      const read = (id: string) => db.user.findUniqueOrThrow({ where: { id } });
      expect(await read(old.id)).toMatchObject({
        roles: ['STAFF'],
        tokenVersion: 1,
      });
      expect(await read(only.id)).toMatchObject({ roles: [], tokenVersion: 1 });
      await request(server())
        .post('/auth/wca/login')
        .send({
          code: outsider.code,
          redirectUri: 'http://localhost:5173/auth/login',
        })
        .expect(403);
      await db.user.update({
        where: { id: old.id },
        data: { roles: [Role.ADMIN] },
      });
      await upgrade();
      expect(await read(old.id)).toMatchObject({
        roles: ['ADMIN'],
        tokenVersion: 1,
      });
    } finally {
      await db.user.deleteMany({ where: { id: { in: [old.id, only.id] } } });
    }
  });
});
