import { INestApplication } from '@nestjs/common';
import { createServer, Server } from 'http';
import { AddressInfo } from 'net';
import { AvatarCacheService } from 'src/avatar/avatarCache.service';
import { DbService } from 'src/db/db.service';
import { found } from 'src/test-utils/found';
import * as request from 'supertest';

import { createTestApp } from './helpers/app.helper';

// A 1x1 transparent PNG
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==',
  'base64',
);

/** Stands in for the WCA's avatar host */
const startAvatarHost = async () => {
  const server = createServer((req, res) => {
    if (req.url === '/thumb.png' || req.url === '/new-thumb.png') {
      res.writeHead(200, { 'Content-Type': 'image/png' });
      res.end(PNG);
    } else if (req.url === '/thumb.svg') {
      res.writeHead(200, { 'Content-Type': 'image/svg+xml' });
      res.end('<svg xmlns="http://www.w3.org/2000/svg"></svg>');
    } else {
      res.writeHead(404);
      res.end();
    }
  });
  await new Promise<void>((resolve) =>
    server.listen(0, '127.0.0.1', () => resolve()),
  );
  const { port } = server.address() as AddressInfo;
  return { server, origin: `http://127.0.0.1:${port}` };
};

// SPEC-017: the live boards load avatars from the backend's copies, so they
// show at a venue without internet
describe('Avatar copies (e2e)', () => {
  let app: INestApplication;
  let db: DbService;
  let avatars: AvatarCacheService;
  let host: Server;
  let origin: string;
  let withAvatar: { id: string; registrantId: number };
  let withSvgAvatar: { id: string; registrantId: number };
  let withoutAvatar: { id: string; registrantId: number };

  beforeAll(async () => {
    ({ app, db } = await createTestApp());
    avatars = app.get(AvatarCacheService);
    ({ server: host, origin } = await startAvatarHost());
    const persons = (
      await db.person.findMany({
        where: { avatarUrl: null, registrantId: { not: null } },
        select: { id: true, registrantId: true },
        orderBy: { registrantId: 'asc' },
        take: 3,
      })
    ).map((person) => ({
      id: person.id,
      registrantId: found(person.registrantId, 'registrant id'),
    }));
    expect(persons).toHaveLength(3);
    [withAvatar, withSvgAvatar, withoutAvatar] = persons;
  }, 30000);

  afterAll(async () => {
    await db.person.updateMany({
      where: { id: { in: [withAvatar.id, withSvgAvatar.id] } },
      data: { avatarUrl: null },
    });
    await db.personAvatar.deleteMany({
      where: { personId: { in: [withAvatar.id, withSvgAvatar.id] } },
    });
    await app.close();
    await new Promise((resolve) => host.close(resolve));
  });

  it('sends the browser to the WCA until it has a copy', async () => {
    await db.person.update({
      where: { id: withAvatar.id },
      data: { avatarUrl: `${origin}/thumb.png` },
    });

    const response = await request(app.getHttpServer())
      .get(`/avatars/${withAvatar.registrantId}`)
      .expect(302);

    expect(response.headers.location).toBe(`${origin}/thumb.png`);
    expect(response.headers['cache-control']).toBe('no-store');
  });

  it('serves its copy without logging in once it has one', async () => {
    await avatars.refresh();

    const response = await request(app.getHttpServer())
      .get(`/avatars/${withAvatar.registrantId}`)
      .buffer(true)
      .expect(200);

    expect(response.headers['content-type']).toBe('image/png');
    expect(response.headers['x-content-type-options']).toBe('nosniff');
    expect(response.headers['cache-control']).toBe('public, max-age=3600');
    expect(Buffer.compare(response.body as Buffer, PNG)).toBe(0);
  });

  it('downloads the new picture when the avatar changes', async () => {
    await db.person.update({
      where: { id: withAvatar.id },
      data: { avatarUrl: `${origin}/new-thumb.png` },
    });

    // The old copy is no longer the person's avatar
    await request(app.getHttpServer())
      .get(`/avatars/${withAvatar.registrantId}`)
      .expect(302);

    await avatars.refresh();
    const copy = await db.personAvatar.findUniqueOrThrow({
      where: { personId: withAvatar.id },
      select: { sourceUrl: true },
    });
    expect(copy.sourceUrl).toBe(`${origin}/new-thumb.png`);
  });

  it('keeps no copy of anything but a plain image', async () => {
    await db.person.update({
      where: { id: withSvgAvatar.id },
      data: { avatarUrl: `${origin}/thumb.svg` },
    });

    await avatars.refresh();

    expect(
      await db.personAvatar.findUnique({
        where: { personId: withSvgAvatar.id },
      }),
    ).toBeNull();
    await request(app.getHttpServer())
      .get(`/avatars/${withSvgAvatar.registrantId}`)
      .expect(302);
  });

  it('drops the copy once the person has no avatar', async () => {
    await db.person.update({
      where: { id: withAvatar.id },
      data: { avatarUrl: null },
    });

    await avatars.refresh();

    expect(
      await db.personAvatar.findUnique({ where: { personId: withAvatar.id } }),
    ).toBeNull();
    await request(app.getHttpServer())
      .get(`/avatars/${withAvatar.registrantId}`)
      .expect(404);
  });

  it('has nothing for someone without an avatar or not registered', async () => {
    await request(app.getHttpServer())
      .get(`/avatars/${withoutAvatar.registrantId}`)
      .expect(404);
    await request(app.getHttpServer()).get('/avatars/999999').expect(404);
    await request(app.getHttpServer()).get('/avatars/someone').expect(400);
  });
});
