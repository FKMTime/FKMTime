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
  TestUser,
} from './helpers/setup-roles.helper';
import {
  connectSocketIo,
  joinRoom,
  listenOnRandomPort,
  waitForEvent,
} from './helpers/socketio.helper';

const SUFFIX = 'announcements';
const TITLE = 'E2E lunch break';

describe('announcements on the venue screens (e2e, SPEC-022)', () => {
  let app: INestApplication;
  let db: DbService;
  let gateway: AppGateway;
  let url: string;
  let adminToken: string;
  let users: Awaited<ReturnType<typeof createRoleUsers>>;
  const sockets: Socket[] = [];
  let settingsBefore: {
    announcementSeconds: number;
    announceNextGroup: boolean;
    waitingAreaText: string | null;
  };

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
      put: (path: string) => auth(request(server).put(path)),
      delete: (path: string) => auth(request(server).delete(path)),
    };
  };

  /** A public screen, listening in the live solving room */
  const screen = async () => {
    const socket = await connect();
    await joinRoom(gateway, socket, 'joinLiveSolving', 'live-solving');
    return socket;
  };

  /** A room and the first group of a round it runs in more than one group */
  const roomWithNextGroup = async () => {
    const competition = await db.competition.findFirstOrThrow();
    const wcif = competition.wcif as unknown as Wcif;
    const rooms = await db.room.findMany();
    for (const room of rooms) {
      const scheduled = (wcif.schedule?.venues ?? [])
        .flatMap((venue) => venue.rooms)
        .find((r) => r.name === room.name);
      const round = scheduled?.activities.find(
        (activity) => (activity.childActivities ?? []).length > 1,
      );
      if (!round) continue;
      const [first] = [...round.childActivities].sort(
        (a, b) =>
          new Date(a.startTime).getTime() - new Date(b.startTime).getTime(),
      );
      return { room, groupId: first.activityCode };
    }
    throw new Error('The seeded schedule has no round with two groups');
  };

  beforeAll(async () => {
    ({ app, db, adminToken } = await createTestApp());
    url = await listenOnRandomPort(app);
    gateway = app.get(AppGateway);
    users = await createRoleUsers(app, db, SUFFIX);
    settingsBefore = await db.competition.findFirstOrThrow({
      select: {
        announcementSeconds: true,
        announceNextGroup: true,
        waitingAreaText: true,
      },
    });
  });

  afterAll(async () => {
    sockets.forEach((s) => s.close());
    await db.announcement.deleteMany({
      where: { title: { startsWith: 'E2E' } },
    });
    await db.announcementPreset.deleteMany({
      where: { title: { startsWith: 'E2E' } },
    });
    await db.competition.updateMany({ data: settingsBefore });
    await deleteSetupUsers(db, SUFFIX);
    await app.close();
  });

  it('puts a message on the screens and lists it until it is cleared', async () => {
    const tv = await screen();
    const panel = await connect(users.ORGANIZER.token);
    await joinRoom(gateway, panel, 'joinScreens', 'screens');
    const listChanged = waitForEvent(panel, 'announcementsUpdated');
    const shown = waitForEvent(
      tv,
      'announcement',
      (a: any) => a.title === TITLE,
    );

    const res = await api(users.DELEGATE)
      .post('/announcements')
      .send({
        title: `  ${TITLE}  `,
        subtitle: 'We start again at 13:30',
        seconds: null,
      })
      .expect(201);
    expect(res.body).toMatchObject({
      kind: 'manual',
      title: TITLE,
      subtitle: 'We start again at 13:30',
      roomId: null,
      screenIds: [],
      chime: true,
      showUntil: null,
    });
    expect(await shown).toMatchObject({ id: res.body.id });
    await listChanged;

    // A screen that starts later shows it too
    const active = await request(app.getHttpServer())
      .get('/announcements')
      .expect(200);
    expect(active.body).toContainEqual(
      expect.objectContaining({ id: res.body.id }),
    );

    const cleared = waitForEvent(
      tv,
      'announcementCleared',
      (c: any) => c.id === res.body.id,
    );
    await api(users.ORGANIZER)
      .post(`/announcements/${res.body.id}/clear`)
      .expect(204);
    await cleared;

    const after = await request(app.getHttpServer())
      .get('/announcements')
      .expect(200);
    expect(after.body).not.toContainEqual(
      expect.objectContaining({ id: res.body.id }),
    );
  });

  it('drops a timed message from the list once its time is up', async () => {
    const res = await api(adminToken)
      .post('/announcements')
      .send({ title: `${TITLE}, timed`, seconds: 60 })
      .expect(201);
    expect(new Date(res.body.showUntil).getTime()).toBeGreaterThan(Date.now());
    const before = await request(app.getHttpServer())
      .get('/announcements')
      .expect(200);
    expect(before.body).toContainEqual(
      expect.objectContaining({ id: res.body.id }),
    );
    await db.announcement.update({
      where: { id: res.body.id },
      data: { showUntil: new Date(Date.now() - 1000) },
    });
    const active = await request(app.getHttpServer())
      .get('/announcements')
      .expect(200);
    expect(active.body).not.toContainEqual(
      expect.objectContaining({ id: res.body.id }),
    );
  });

  it('refuses an empty message, a missing room and an unknown screen', async () => {
    await api(adminToken)
      .post('/announcements')
      .send({ title: '   ', seconds: 20 })
      .expect(400);
    await api(adminToken)
      .post('/announcements')
      .send({ title: TITLE, roomId: 'no-such-room', seconds: 20 })
      .expect(400);
    const res = await api(adminToken)
      .post('/announcements')
      .send({ title: TITLE, screenIds: ['no-such-screen'], seconds: 20 })
      .expect(400);
    expect(res.body.message).toMatch(/pick the screens again/);
    await api(adminToken)
      .post('/announcements')
      .send({ title: TITLE, seconds: 1 })
      .expect(400);
  });

  it('calls the next group by hand, with the waiting area text', async () => {
    const { room, groupId } = await roomWithNextGroup();
    await db.room.update({
      where: { id: room.id },
      data: { currentGroupIds: [groupId] },
    });
    const panel = await connect(users.ORGANIZER.token);
    await joinRoom(gateway, panel, 'joinScreens', 'screens');
    const settingsChanged = waitForEvent(panel, 'announcementSettingsUpdated');
    try {
      await api(adminToken)
        .put('/announcements/settings')
        .send({
          announcementSeconds: 30,
          announceNextGroup: false,
          waitingAreaText: '  Wait by the blue door, please.  ',
        })
        .expect(200)
        .expect((res) =>
          expect(res.body).toEqual({
            announcementSeconds: 30,
            announceNextGroup: false,
            waitingAreaText: 'Wait by the blue door, please.',
          }),
        );
      await settingsChanged;

      const tv = await screen();
      const shown = waitForEvent(tv, 'announcement', (a: any) => {
        return a.kind === 'groupNext' && a.roomId === room.id;
      });
      await api(users.DELEGATE)
        .post('/announcements/next-group')
        .send({ roomId: room.id })
        .expect(201);
      // Shown by hand even with the automatic card off
      expect(await shown).toMatchObject({
        durationMs: 30_000,
        instruction: 'Wait by the blue door, please.',
      });
    } finally {
      await db.room.update({
        where: { id: room.id },
        data: { currentGroupIds: room.currentGroupIds },
      });
    }
  });

  it('says so when the room runs no group', async () => {
    const room = await db.room.findFirstOrThrow();
    await db.room.update({
      where: { id: room.id },
      data: { currentGroupIds: [] },
    });
    try {
      const res = await api(adminToken)
        .post('/announcements/next-group')
        .send({ roomId: room.id })
        .expect(400);
      expect(res.body.message).toBe(`${room.name} has no group running`);
    } finally {
      await db.room.update({
        where: { id: room.id },
        data: { currentGroupIds: room.currentGroupIds },
      });
    }
  });

  it('lets only organisers and delegates announce', async () => {
    for (const user of [users.STAFF, users.STAGE_LEADER]) {
      await api(user)
        .post('/announcements')
        .send({ title: TITLE, seconds: 20 })
        .expect(403);
      await api(user).get('/announcements/settings').expect(403);
    }
    await request(app.getHttpServer())
      .post('/announcements')
      .send({ title: TITLE, seconds: 20 })
      .expect(401);
  });

  describe('saved messages', () => {
    const presets = () => api(users.ORGANIZER).get('/announcements/presets');

    it('starts with the default messages, once', async () => {
      await db.announcementPreset.deleteMany();
      await db.competition.updateMany({
        data: { announcementPresetsAdded: false },
      });
      const [first, second] = await Promise.all([presets(), presets()]);
      expect(first.status).toBe(200);
      expect(second.status).toBe(200);
      const res = await presets().expect(200);
      expect(res.body.map((p: { title: string }) => p.title)).toEqual([
        'Lunch break',
        'Awards ceremony',
        'Please return your scorecards',
      ]);

      // Deleted, they stay gone
      for (const preset of res.body) {
        await api(users.ORGANIZER)
          .delete(`/announcements/presets/${preset.id}`)
          .expect(204);
      }
      expect((await presets().expect(200)).body).toEqual([]);
    });

    it('saves a message, last in the list, and tells the panel', async () => {
      await db.announcementPreset.create({
        data: { title: 'E2E earlier message', sortOrder: 1 },
      });
      const before = (await presets().expect(200)).body;
      const panel = await connect(users.ORGANIZER.token);
      await joinRoom(gateway, panel, 'joinScreens', 'screens');
      const updated = waitForEvent(panel, 'announcementPresetsUpdated');
      const res = await api(users.DELEGATE)
        .post('/announcements/presets')
        .send({ title: '  E2E back at 13:00  ', subtitle: '  ' })
        .expect(201);
      expect(res.body).toEqual({
        id: expect.any(String),
        title: 'E2E back at 13:00',
        subtitle: null,
      });
      await updated;
      const list = (await presets().expect(200)).body;
      expect(list).toEqual([...before, res.body]);

      const removed = waitForEvent(panel, 'announcementPresetsUpdated');
      await api(users.DELEGATE)
        .delete(`/announcements/presets/${res.body.id}`)
        .expect(204);
      await removed;
      await api(users.DELEGATE)
        .delete(`/announcements/presets/${res.body.id}`)
        .expect(404);
    });

    it('refuses an empty message', async () => {
      await api(users.ORGANIZER)
        .post('/announcements/presets')
        .send({ title: '   ' })
        .expect(400);
    });

    it('keeps the saved messages to organisers and delegates', async () => {
      await request(app.getHttpServer())
        .get('/announcements/presets')
        .expect(401);
      await api(users.STAFF).get('/announcements/presets').expect(403);
      await api(users.STAFF)
        .post('/announcements/presets')
        .send({ title: 'E2E not allowed' })
        .expect(403);
    });
  });
});
