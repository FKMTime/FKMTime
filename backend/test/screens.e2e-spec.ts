import { INestApplication } from '@nestjs/common';
import { Socket } from 'socket.io-client';
import { AppGateway } from 'src/app.gateway';
import { DbService } from 'src/db/db.service';
import * as request from 'supertest';

import { createTestApp } from './helpers/app.helper';
import {
  createRoleUsers,
  deleteSetupUsers,
  TestUser,
} from './helpers/setup-roles.helper';
import {
  connectSocketIo,
  isSocketInRoom,
  joinRoom,
  listenOnRandomPort,
  recordEvents,
  waitForEvent,
} from './helpers/socketio.helper';

const SUFFIX = 'screens';
const NAME = 'E2E screen by the stage';

describe('venue screens (e2e, SPEC-022)', () => {
  let app: INestApplication;
  let db: DbService;
  let gateway: AppGateway;
  let url: string;
  let adminToken: string;
  let users: Awaited<ReturnType<typeof createRoleUsers>>;
  const sockets: Socket[] = [];

  const connect = async (token?: string) => {
    const socket = await connectSocketIo(url, token);
    sockets.push(socket);
    return socket;
  };

  const api = (user: TestUser | string) => {
    const token = typeof user === 'string' ? user : user.token;
    const server = app.getHttpServer();
    const auth = (r: request.Test) => r.set('Authorization', `Bearer ${token}`);
    return {
      get: (path: string) => auth(request(server).get(path)),
      post: (path: string) => auth(request(server).post(path)),
      patch: (path: string) => auth(request(server).patch(path)),
      delete: (path: string) => auth(request(server).delete(path)),
    };
  };

  /** A browser opening /screen for the first time, and the code it shows */
  const newScreen = async () => {
    const socket = await connect();
    const pairing = waitForEvent(socket, 'screenPairing');
    socket.emit('joinScreen', {});
    const { code } = await pairing;
    return { socket, code: code as string };
  };

  /** Pair a new screen through the panel; returns its socket and token */
  const pairScreen = async (body: Record<string, unknown> = {}) => {
    const { socket, code } = await newScreen();
    const paired = waitForEvent(socket, 'screenPaired');
    const res = await api(adminToken)
      .post('/screens')
      .send({ code, name: NAME, ...body })
      .expect(201);
    const { token } = await paired;
    return { socket, token: token as string, id: res.body.id as string };
  };

  beforeAll(async () => {
    ({ app, db, adminToken } = await createTestApp());
    url = await listenOnRandomPort(app);
    gateway = app.get(AppGateway);
    users = await createRoleUsers(app, db, SUFFIX);
  });

  afterAll(async () => {
    sockets.forEach((s) => s.close());
    await db.screen.deleteMany({ where: { name: { startsWith: 'E2E' } } });
    await deleteSetupUsers(db, SUFFIX);
    await app.close();
  });

  it('pairs a screen with the code it shows and lists it online', async () => {
    const { socket, code } = await newScreen();
    expect(code).toMatch(/^[A-Z2-9]{4}$/);

    const waiting = await api(users.ORGANIZER).get('/screens').expect(200);
    expect(waiting.body.waiting).toContainEqual(
      expect.objectContaining({ code }),
    );

    const paired = waitForEvent(socket, 'screenPaired');
    const res = await api(users.DELEGATE)
      .post('/screens')
      .send({ code: code.toLowerCase(), name: NAME })
      .expect(201);
    expect(res.body).toMatchObject({
      name: NAME,
      roomId: null,
      program: { kind: 'rotation' },
    });
    expect(res.body).not.toHaveProperty('tokenHash');

    const { token, settings } = await paired;
    expect(token).toEqual(expect.any(String));
    expect(settings.id).toBe(res.body.id);

    const list = await api(adminToken).get('/screens').expect(200);
    expect(list.body.waiting).not.toContainEqual(
      expect.objectContaining({ code }),
    );
    expect(list.body.screens).toContainEqual(
      expect.objectContaining({ id: res.body.id, online: true }),
    );
  });

  it('refuses a code no screen shows', async () => {
    const res = await api(adminToken)
      .post('/screens')
      .send({ code: 'ZZZZ', name: NAME })
      .expect(404);
    expect(res.body.message).toMatch(/No screen shows this code/);
  });

  it('refuses a room that does not exist and a program it cannot show', async () => {
    const { code } = await newScreen();
    await api(adminToken)
      .post('/screens')
      .send({ code, name: NAME, roomId: 'no-such-room' })
      .expect(400);
    await api(adminToken)
      .post('/screens')
      .send({ code, name: NAME, program: { kind: 'message', text: '' } })
      .expect(400);
  });

  it('reconnects with its token and gets its program', async () => {
    const saved = { kind: 'message', text: 'Lunch until 13:00' };
    const { socket, token, id } = await pairScreen({ program: saved });
    socket.close();
    const again = await connect();
    const program = waitForEvent(again, 'screenProgram');
    again.emit('joinScreen', { token });
    expect(await program).toMatchObject({ id, name: NAME, program: saved });
  });

  it('tells a screen with an unknown token to pair again', async () => {
    const socket = await connect();
    const revoked = waitForEvent(socket, 'screenRevoked');
    socket.emit('joinScreen', { token: 'not-a-token' });
    await revoked;
  });

  it('sends a changed program to the screen and tells the panel', async () => {
    const { socket, id } = await pairScreen();
    const panel = await connect(users.ORGANIZER.token);
    await joinRoom(gateway, panel, 'joinScreens', 'screens');

    const program = waitForEvent(
      socket,
      'screenProgram',
      (s: any) => s.program.kind === 'message',
    );
    const updated = waitForEvent(panel, 'screensUpdated');
    await api(users.ORGANIZER)
      .patch(`/screens/${id}`)
      .send({
        program: { kind: 'message', text: 'Lunch until 13:00' },
        theme: 'dark',
      })
      .expect(200);
    expect(await program).toMatchObject({
      theme: 'dark',
      program: { kind: 'message', text: 'Lunch until 13:00', subtitle: null },
    });
    await updated;
  });

  it('passes identify, hiding the name, reload and test sound to the screen', async () => {
    const { socket, id } = await pairScreen();
    for (const kind of ['identify', 'hideName', 'reload', 'testSound']) {
      const command = waitForEvent(socket, 'screenCommand');
      await api(adminToken)
        .post(`/screens/${id}/command`)
        .send({ kind })
        .expect(204);
      expect(await command).toEqual({ kind });
    }
    await api(adminToken)
      .post(`/screens/${id}/command`)
      .send({ kind: 'selfDestruct' })
      .expect(400);
  });

  it('shows what the screen reports in the list', async () => {
    const { socket, id } = await pairScreen();
    const panel = await connect(adminToken);
    await joinRoom(gateway, panel, 'joinScreens', 'screens');
    const updated = waitForEvent(panel, 'screensUpdated');
    socket.emit('screenStatus', {
      showing: { kind: 'results', roundId: '333-r1' },
      soundAllowed: false,
      size: '1920x1080',
    });
    await updated;
    const list = await api(adminToken).get('/screens').expect(200);
    expect(
      list.body.screens.find((s: { id: string }) => s.id === id),
    ).toMatchObject({
      status: {
        showing: { kind: 'results', roundId: '333-r1' },
        soundAllowed: false,
        size: '1920x1080',
      },
    });
  });

  it('marks a screen offline when it disconnects', async () => {
    const { socket, id } = await pairScreen();
    const panel = await connect(adminToken);
    await joinRoom(gateway, panel, 'joinScreens', 'screens');
    const updated = waitForEvent(panel, 'screensUpdated');
    socket.close();
    await updated;
    const list = await api(adminToken).get('/screens').expect(200);
    expect(
      list.body.screens.find((s: { id: string }) => s.id === id),
    ).toMatchObject({ online: false, lastSeenAt: expect.any(String) });
  });

  it('revokes a removed screen, which cannot come back with its token', async () => {
    const { socket, token, id } = await pairScreen();
    const revoked = waitForEvent(socket, 'screenRevoked');
    await api(adminToken).delete(`/screens/${id}`).expect(204);
    await revoked;

    const again = await connect();
    const events = recordEvents(again, 'screenProgram');
    const revokedAgain = waitForEvent(again, 'screenRevoked');
    again.emit('joinScreen', { token });
    await revokedAgain;
    expect(events.received).toEqual([]);

    await api(adminToken).delete(`/screens/${id}`).expect(404);
  });

  it('keeps the screens to organisers and delegates', async () => {
    for (const user of [users.STAFF, users.STAGE_LEADER]) {
      await api(user).get('/screens').expect(403);
    }
    await request(app.getHttpServer()).get('/screens').expect(401);

    const staff = await connect(users.STAFF.token);
    const denied = waitForEvent(staff, 'exception');
    staff.emit('joinScreens');
    expect(await denied).toMatchObject({ status: 'error' });
    expect(await isSocketInRoom(gateway, 'screens', staff)).toBe(false);
  });

  describe('missing volunteers slide', () => {
    const GROUP = 'e2e-r1-g1';
    let roomId: string;
    let judgeId: string;
    let expectedName: string;

    beforeAll(async () => {
      const room = await db.room.create({
        data: {
          name: 'E2E volunteers room',
          color: '#123456',
          currentGroupIds: [GROUP],
        },
      });
      roomId = room.id;
      const people = await db.person.findMany({
        take: 7,
        orderBy: { name: 'asc' },
      });
      const [judge, scrambler, runner, noShow, replaced, expected, extra] =
        people;
      const activity = (
        personId: string,
        role: 'JUDGE' | 'SCRAMBLER' | 'RUNNER',
        data: Record<string, unknown> = {},
      ) =>
        db.staffActivity.create({
          data: { personId, role, groupId: GROUP, isAssigned: true, ...data },
        });
      judgeId = (await activity(judge.id, 'JUDGE')).id;
      await activity(scrambler.id, 'SCRAMBLER', { status: 'PRESENT' });
      await activity(runner.id, 'RUNNER');
      await activity(noShow.id, 'JUDGE', { noShow: true });
      await activity(replaced.id, 'JUDGE', { replacedById: judge.id });
      await activity(replaced.id, 'RUNNER', { replacedById: expected.id });
      await activity(expected.id, 'RUNNER', { isAssigned: false });
      // Expected too, but in nobody's place
      await activity(extra.id, 'RUNNER', { isAssigned: false });
      expectedName = expected.name;
    });

    afterAll(async () => {
      await db.staffActivity.deleteMany({ where: { groupId: GROUP } });
      await db.room.deleteMany({ where: { id: roomId } });
    });

    const missing = (token?: string) => {
      const req = request(app.getHttpServer()).get(
        '/screen/missing-volunteers',
      );
      return token ? req.set('X-Screen-Token', token) : req;
    };

    it("lists who hasn't come for the group running in the screen's room", async () => {
      const { token } = await pairScreen({ roomId });
      const res = await missing(token).expect(200);
      expect(res.body.groups).toHaveLength(1);
      const [group] = res.body.groups;
      expect(group).toMatchObject({
        roomId,
        roomName: 'E2E volunteers room',
        groupId: GROUP,
      });
      const byRole = Object.fromEntries(
        group.roles.map((r: { role: string }) => [r.role, r]),
      );
      // The no-show and the replaced judge aren't called
      expect(byRole.judges.total).toBe(3);
      expect(byRole.judges.missing).toHaveLength(1);
      expect(byRole.scramblers).toMatchObject({ total: 1, missing: [] });
      expect(byRole.runners.total).toBe(2);
      expect(byRole.runners.missing).toHaveLength(2);
      expect(
        byRole.runners.missing.map((r: { name: string }) => r.name),
      ).toContain(expectedName);
    });

    it('needs the token of a paired screen', async () => {
      await missing().expect(401);
      await missing('not-a-token').expect(401);
    });

    it("gives the panel the same list for a screen's live view", async () => {
      const { id, token } = await pairScreen({ roomId });
      const forScreen = await missing(token).expect(200);
      const res = await api(users.DELEGATE)
        .get(`/screens/${id}/missing-volunteers`)
        .expect(200);
      expect(res.body).toEqual(forScreen.body);
      expect(res.body.groups[0]).toMatchObject({ roomId, groupId: GROUP });
    });

    it('keeps the live view of the list to organisers and delegates', async () => {
      const { id } = await pairScreen({ roomId });
      const path = `/screens/${id}/missing-volunteers`;
      await request(app.getHttpServer()).get(path).expect(401);
      await api(users.STAFF).get(path).expect(403);
      await api(adminToken)
        .get('/screens/no-such-screen/missing-volunteers')
        .expect(404);
    });

    it('tells the screens when someone is marked present', async () => {
      const screen = await connect();
      await joinRoom(gateway, screen, 'joinLiveSolving', 'live-solving');
      const updated = waitForEvent(screen, 'attendanceUpdated');
      await api(adminToken).post(`/attendance/present/${judgeId}`).expect(201);
      await updated;

      const { token } = await pairScreen({ roomId });
      const res = await missing(token).expect(200);
      const judges = res.body.groups[0].roles.find(
        (r: { role: string }) => r.role === 'judges',
      );
      expect(judges.missing).toEqual([]);
    });
  });

  describe('waiting-area line', () => {
    const waitingArea = (token?: string) => {
      const req = request(app.getHttpServer()).get('/screen/waiting-area');
      return token ? req.set('X-Screen-Token', token) : req;
    };
    const setText = async (waitingAreaText: string | null) => {
      const { body } = await api(adminToken)
        .get('/announcements/settings')
        .expect(200);
      await request(app.getHttpServer())
        .put('/announcements/settings')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ ...body, waitingAreaText })
        .expect(200);
    };

    afterAll(() => setText(null));

    it("gives a paired screen the competition's own line", async () => {
      await setText('Wait by the blue door, please.');
      const { token } = await pairScreen();
      const res = await waitingArea(token).expect(200);
      expect(res.body).toEqual({ text: 'Wait by the blue door, please.' });
    });

    it('falls back to the default line', async () => {
      await setText(null);
      const { token } = await pairScreen();
      const res = await waitingArea(token).expect(200);
      expect(res.body.text).toMatch(/waiting area/);
    });

    it('needs the token of a paired screen', async () => {
      await waitingArea().expect(401);
      await waitingArea('not-a-token').expect(401);
    });
  });
});
