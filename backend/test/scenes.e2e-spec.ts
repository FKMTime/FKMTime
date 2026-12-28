import { INestApplication } from '@nestjs/common';
import { Socket } from 'socket.io-client';
import { AppGateway } from 'src/app.gateway';
import { DbService } from 'src/db/db.service';
import * as request from 'supertest';
import { Competition as Wcif } from 'wcif-helpers';

import { createTestApp } from './helpers/app.helper';
import {
  createRoleUsers,
  deleteSetupUsers,
} from './helpers/setup-roles.helper';
import {
  connectSocketIo,
  joinRoom,
  listenOnRandomPort,
  waitForEvent,
} from './helpers/socketio.helper';

const SUFFIX = 'scenes';
const LUNCH = {
  kind: 'message',
  text: 'E2E lunch until 13:30',
  subtitle: null,
};
const CLOCK = { kind: 'blank' };

describe('venue screen scenes (e2e, SPEC-022)', () => {
  let app: INestApplication;
  let db: DbService;
  let gateway: AppGateway;
  let url: string;
  let adminToken: string;
  let users: Awaited<ReturnType<typeof createRoleUsers>>;
  let hadScenes: boolean;
  let activeSceneBefore: string | null;
  const sockets: Socket[] = [];

  const connect = async (token?: string) => {
    const socket = await connectSocketIo(url, token);
    sockets.push(socket);
    return socket;
  };

  const api = (token: string = adminToken) => {
    const server = app.getHttpServer();
    const auth = (r: request.Test) => r.set('Authorization', `Bearer ${token}`);
    return {
      get: (path: string) => auth(request(server).get(path)),
      post: (path: string) => auth(request(server).post(path)),
      patch: (path: string) => auth(request(server).patch(path)),
      delete: (path: string) => auth(request(server).delete(path)),
    };
  };

  /** A screen added through the panel, connected with its token */
  const pairScreen = async (name: string) => {
    const socket = await connect();
    const pairing = waitForEvent(socket, 'screenPairing');
    socket.emit('joinScreen', {});
    const { code } = await pairing;
    const paired = waitForEvent(socket, 'screenPaired');
    const res = await api().post('/screens').send({ code, name }).expect(201);
    await paired;
    return { socket, id: res.body.id as string };
  };

  const panel = async () => {
    const socket = await connect(users.ORGANIZER.token);
    await joinRoom(gateway, socket, 'joinScreens', 'screens');
    return socket;
  };

  const screenView = async (id: string) => {
    const res = await api().get('/screens').expect(200);
    return (res.body.screens as { id: string; sceneOverride: boolean }[]).find(
      (screen) => screen.id === id,
    );
  };

  beforeAll(async () => {
    ({ app, db, adminToken } = await createTestApp());
    url = await listenOnRandomPort(app);
    gateway = app.get(AppGateway);
    users = await createRoleUsers(app, db, SUFFIX);
    hadScenes = (await db.scene.count()) > 0;
    const competition = await db.competition.findFirstOrThrow();
    activeSceneBefore = competition.activeSceneId;
  });

  afterAll(async () => {
    sockets.forEach((s) => s.close());
    await db.scene.deleteMany(
      hadScenes ? { where: { name: { startsWith: 'E2E' } } } : undefined,
    );
    await db.competition.updateMany({
      data: { activeSceneId: activeSceneBefore },
    });
    await db.screen.deleteMany({ where: { name: { startsWith: 'E2E' } } });
    await deleteSetupUsers(db, SUFFIX);
    await app.close();
  });

  it('starts with the Competition scene: every screen on its rotation', async () => {
    const first = await api(users.DELEGATE.token).get('/scenes').expect(200);
    const again = await api().get('/scenes').expect(200);
    const named = (body: { scenes: { name: string }[] }) =>
      body.scenes.filter((scene) => scene.name === 'Competition');
    expect(named(again.body)).toHaveLength(1);
    if (!hadScenes) {
      expect(named(first.body)[0]).toMatchObject({
        programs: {},
        otherScreens: { kind: 'rotation' },
      });
    }
  });

  it('keeps scenes to organisers and delegates', async () => {
    await api(users.STAFF.token).get('/scenes').expect(403);
    await api(users.STAFF.token)
      .post('/scenes')
      .send({ name: 'E2E nope' })
      .expect(403);
  });

  it('applies a scene to every screen it covers, in one go', async () => {
    const entrance = await pairScreen('E2E entrance');
    const stage = await pairScreen('E2E stage');
    const scene = await api()
      .post('/scenes')
      .send({
        name: 'E2E lunch break',
        programs: { [entrance.id]: CLOCK },
        otherScreens: LUNCH,
      })
      .expect(201);

    const watcher = await panel();
    const updated = waitForEvent(watcher, 'scenesUpdated');
    const entranceGets = waitForEvent(
      entrance.socket,
      'screenProgram',
      (settings) => settings.program.kind === 'blank',
    );
    const stageGets = waitForEvent(
      stage.socket,
      'screenProgram',
      (settings) => settings.program.kind === 'message',
    );
    await api().post(`/scenes/${scene.body.id}/apply`).expect(204);
    await Promise.all([updated, entranceGets, stageGets]);

    const list = await api().get('/scenes').expect(200);
    expect(list.body.activeSceneId).toBe(scene.body.id);
    const stageScreen = await db.screen.findUniqueOrThrow({
      where: { id: stage.id },
    });
    expect(stageScreen.program).toMatchObject({ text: LUNCH.text });
  });

  it('leaves a screen the scene keeps as is alone', async () => {
    const kept = await pairScreen('E2E kept');
    const other = await pairScreen('E2E covered');
    await api()
      .patch(`/screens/${kept.id}`)
      .send({ program: CLOCK })
      .expect(200);
    const scene = await api()
      .post('/scenes')
      .send({ name: 'E2E finals', programs: { [other.id]: LUNCH } })
      .expect(201);
    expect(scene.body.otherScreens).toBeNull();

    await api().post(`/scenes/${scene.body.id}/apply`).expect(204);

    const keptScreen = await db.screen.findUniqueOrThrow({
      where: { id: kept.id },
    });
    expect(keptScreen.program).toEqual(CLOCK);
  });

  it('marks a screen changed by hand, and resets it to the scene', async () => {
    const screen = await pairScreen('E2E reset');
    const scene = await api()
      .post('/scenes')
      .send({ name: 'E2E messages', otherScreens: LUNCH })
      .expect(201);
    await api().post(`/scenes/${scene.body.id}/apply`).expect(204);
    expect(await screenView(screen.id)).toMatchObject({
      sceneOverride: false,
    });

    await api()
      .patch(`/screens/${screen.id}`)
      .send({ program: CLOCK })
      .expect(200);
    expect(await screenView(screen.id)).toMatchObject({ sceneOverride: true });

    const back = waitForEvent(
      screen.socket,
      'screenProgram',
      (settings) => settings.program.kind === 'message',
    );
    const res = await api()
      .post(`/screens/${screen.id}/reset-to-scene`)
      .expect(201);
    expect(res.body.program).toMatchObject({ text: LUNCH.text });
    await back;
    expect(await screenView(screen.id)).toMatchObject({
      sceneOverride: false,
    });
  });

  it('saves what every screen shows now as a scene', async () => {
    const screen = await pairScreen('E2E saved');
    await api()
      .patch(`/screens/${screen.id}`)
      .send({ program: CLOCK })
      .expect(200);
    const res = await api()
      .post('/scenes/from-current')
      .send({ name: 'E2E as it is' })
      .expect(201);
    expect(res.body.programs[screen.id]).toEqual(CLOCK);
    expect(res.body.otherScreens).toBeNull();
  });

  it('refuses a screen that was removed and a program it cannot show', async () => {
    const missing = await api()
      .post('/scenes')
      .send({ name: 'E2E bad', programs: { 'no-such-screen': CLOCK } })
      .expect(400);
    expect(missing.body.message).toMatch(/screens was removed/);
    await api()
      .post('/scenes')
      .send({ name: 'E2E bad', otherScreens: { kind: 'message', text: '' } })
      .expect(400);
  });

  it('ties a scene to a schedule activity and remembers "Not now"', async () => {
    const competition = await db.competition.findFirstOrThrow();
    const wcif = competition.wcif as unknown as Wcif;
    const activityId = wcif.schedule.venues[0].rooms[0].activities[0].id;

    const bad = await api()
      .post('/scenes')
      .send({ name: 'E2E scheduled', activityId: 999999 })
      .expect(400);
    expect(bad.body.message).toMatch(/Pick an activity from the schedule/);

    const scene = await api()
      .post('/scenes')
      .send({ name: 'E2E scheduled', activityId, otherScreens: LUNCH })
      .expect(201);
    expect(scene.body).toMatchObject({ activityId, promptAnsweredAt: null });

    await api().post(`/scenes/${scene.body.id}/not-now`).expect(204);
    const list = await api().get('/scenes').expect(200);
    const saved = list.body.scenes.find(
      (s: { id: string }) => s.id === scene.body.id,
    );
    expect(saved.promptAnsweredAt).toEqual(expect.any(String));
  });

  it('deletes the active scene, so no scene is on', async () => {
    await api().get('/scenes').expect(200);
    const screen = await pairScreen('E2E short-lived scene');
    const scene = await api()
      .post('/scenes')
      .send({ name: 'E2E short-lived', otherScreens: CLOCK })
      .expect(201);
    await api().post(`/scenes/${scene.body.id}/apply`).expect(204);
    const watcher = await panel();
    const updated = waitForEvent(watcher, 'scenesUpdated');
    try {
      await Promise.all([
        updated,
        api().delete(`/scenes/${scene.body.id}`).expect(204),
      ]);
    } finally {
      watcher.close();
    }
    const list = await api().get('/scenes').expect(200);
    expect(list.body.activeSceneId).toBeNull();

    const reset = await api()
      .post(`/screens/${screen.id}/reset-to-scene`)
      .expect(400);
    expect(reset.body.message).toMatch(/No scene is on/);
  });
});
