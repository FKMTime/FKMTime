import { INestApplication } from '@nestjs/common';
import { Socket } from 'socket.io-client';
import { AppGateway } from 'src/app.gateway';
import { DbService } from 'src/db/db.service';
import * as request from 'supertest';

import { Person, Role } from '../src/generated/prisma/client';
import { createTestApp } from './helpers/app.helper';
import { newPhone } from './helpers/fake-cloud.helper';
import {
  connectSocketIo,
  joinRoom,
  listenOnRandomPort,
  waitForEvent,
} from './helpers/socketio.helper';
import { StationFixtures } from './helpers/station-fixtures.helper';
import {
  startStationSocketServer,
  StationClient,
} from './helpers/station-socket.helper';

// Invented hardware ids and RFID card numbers, unique to this spec
const ESP = {
  station: 773001,
  offline: 773002,
  oldFirmware: 773003,
};
const CARD = {
  fresh: 7730001,
  taken: 7730002,
};

/** Assigning cards with a station as the scanner */
describe('card assign mode (e2e)', () => {
  let app: INestApplication;
  let db: DbService;
  let gateway: AppGateway;
  let url: string;
  let adminToken: string;
  let staffToken: string;
  let fixtures: StationFixtures;
  let stationServer: Awaited<ReturnType<typeof startStationSocketServer>>;
  let connector: StationClient;
  let panel: Socket;
  let stationId: string;
  let offlineId: string;
  let oldFirmwareId: string;
  let tobin: Person;
  let mira: Person;

  const http = () => request(app.getHttpServer());
  const cardMode = (espId = ESP.station) =>
    connector.waitFor(
      (m) => m.type === 'CardAssignMode' && m.data.espId === espId,
      5000,
      'CardAssignMode',
    );

  beforeAll(async () => {
    ({ app, db, adminToken } = await createTestApp());
    url = await listenOnRandomPort(app);
    gateway = app.get(AppGateway, { strict: false });
    stationServer = await startStationSocketServer(app);
    fixtures = new StationFixtures(db, 'e2e-card-assign');
    await fixtures.purgeLeftovers(Object.values(CARD));

    const room = await fixtures.createRoom('room', []);
    const station = await fixtures.createDevice(
      'station',
      ESP.station,
      room.id,
    );
    stationId = station.id;
    offlineId = (await fixtures.createDevice('offline', ESP.offline, room.id))
      .id;
    oldFirmwareId = (
      await fixtures.createDevice('old', ESP.oldFirmware, room.id)
    ).id;
    await db.device.updateMany({
      where: { id: { in: [stationId, offlineId] } },
      data: { firmwareVersion: 'v3.6.0' },
    });
    await db.device.update({
      where: { id: oldFirmwareId },
      data: { firmwareVersion: 'v3.5.7' },
    });

    // Tobin has no card yet; Mira holds the one that's taken
    tobin = await fixtures.giveCard(41, CARD.fresh);
    tobin = await db.person.update({
      where: { id: tobin.id },
      data: { cardId: null },
    });
    mira = await fixtures.giveCard(42, CARD.taken);
    staffToken = await fixtures.createUserToken(app, 'staff', [Role.STAFF]);

    connector = await StationClient.connect(stationServer.path);
    await connector.waitForType('ServerStatus');
    // The stations are switched on and waiting for a competitor
    await connector.request('CurrentTimeInfo', { espId: ESP.station });
    await connector.request('CurrentTimeInfo', { espId: ESP.oldFirmware });

    panel = await connectSocketIo(url, adminToken);
    await joinRoom(
      gateway,
      panel,
      'joinCardAssign',
      `card-assign-${stationId}`,
      { deviceId: stationId },
    );
  }, 30000);

  afterAll(async () => {
    panel?.close();
    connector?.close();
    stationServer?.destroyConnections();
    await fixtures?.cleanup();
    await app.close();
  }, 30000);

  it('lists the stations with why they cannot be picked', async () => {
    const res = await http()
      .get('/device/card-assign')
      .set('Authorization', `Bearer ${staffToken}`)
      .expect(200);

    const byId = new Map(res.body.map((d: any) => [d.id, d.cardAssign]));
    expect(byId.get(stationId)).toEqual({ available: true });
    expect(byId.get(offlineId)).toEqual({
      available: false,
      reason: 'offline',
    });
    expect(byId.get(oldFirmwareId)).toEqual({
      available: false,
      reason: 'firmware',
    });
  });

  it('refuses an offline station and old firmware', async () => {
    for (const id of [offlineId, oldFirmwareId]) {
      await http()
        .put(`/device/${id}/card-assign`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ personId: null })
        .expect(409);
    }
  });

  it('puts the station in card mode and asks for the picked person', async () => {
    const waiting = cardMode();
    await http()
      .put(`/device/${stationId}/card-assign`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ personId: null })
      .expect(200);
    expect((await waiting).data).toMatchObject({
      enabled: true,
      line2: 'Pick in panel',
      leaseSeconds: 90,
    });

    const asking = cardMode();
    await http()
      .put(`/device/${stationId}/card-assign`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ personId: tobin.id })
      .expect(200);
    expect((await asking).data).toMatchObject({
      enabled: true,
      line2: tobin.name,
    });
  });

  it('tells another user the station is in use', async () => {
    await http()
      .put(`/device/${stationId}/card-assign`)
      .set('Authorization', `Bearer ${staffToken}`)
      .send({ personId: mira.id })
      .expect(409);
  });

  it('refuses a phone tapped as a card and keeps waiting for one', async () => {
    const failed = waitForEvent(panel, 'cardAssignFailed');

    const reply = await connector.request('AssignCard', {
      espId: ESP.station,
      cardId: newPhone(1).key.phoneId,
      // A phone has nothing the station can sign
      signed: false,
    });

    expect(reply).toMatchObject({
      type: 'Error',
      data: { line1: 'Phone, not a card' },
    });
    expect(await failed).toEqual({ deviceId: stationId, reason: 'phone' });
    const person = await db.person.findUniqueOrThrow({
      where: { id: tobin.id },
    });
    expect(person.cardId).toBeNull();
  });

  it("refuses a card that is someone else's and says whose", async () => {
    const failed = waitForEvent(panel, 'cardAssignFailed');

    const reply = await connector.request('AssignCard', {
      espId: ESP.station,
      cardId: CARD.taken.toString(),
      signed: true,
    });

    expect(reply).toMatchObject({
      type: 'Error',
      data: { line1: 'Card taken by', line2: mira.name },
    });
    expect(await failed).toEqual({
      deviceId: stationId,
      reason: 'taken',
      otherPersonName: mira.name,
    });
  });

  it('assigns a tapped card to the person and waits for the next one', async () => {
    const assigned = waitForEvent(panel, 'cardAssignedOnDevice');
    const backToWaiting = connector.waitFor(
      (m) => m.type === 'CardAssignMode' && m.data.line2 === 'Pick in panel',
    );

    const reply = await connector.request('AssignCard', {
      espId: ESP.station,
      cardId: CARD.fresh.toString(),
      signed: true,
    });

    expect(reply).toMatchObject({
      type: 'AssignCardResp',
      data: { line1: 'Card assigned', line2: tobin.name },
    });
    expect(await assigned).toEqual({
      deviceId: stationId,
      personId: tobin.id,
      personName: tobin.name,
    });
    await backToWaiting;
    const person = await db.person.findUniqueOrThrow({
      where: { id: tobin.id },
    });
    expect(person.cardId).toBe(CARD.fresh.toString());
  });

  it('ends card mode from the panel', async () => {
    const ended = cardMode();

    await http()
      .delete(`/device/${stationId}/card-assign`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);

    expect((await ended).data).toMatchObject({ enabled: false });
    const reply = await connector.request('AssignCard', {
      espId: ESP.station,
      cardId: CARD.fresh.toString(),
      signed: true,
    });
    expect(reply).toMatchObject({ type: 'Error' });
  });

  it('accepts a card its owner already holds in a new session', async () => {
    const asking = connector.waitFor(
      (m) => m.type === 'CardAssignMode' && m.data.enabled,
    );
    await http()
      .put(`/device/${stationId}/card-assign`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ personId: mira.id })
      .expect(200);
    expect((await asking).data).toMatchObject({
      enabled: true,
      line2: mira.name,
    });
    const cardId = CARD.taken.toString();
    const reply = await connector.request('AssignCard', {
      espId: ESP.station,
      cardId,
      signed: true,
    });
    expect(reply).toMatchObject({
      type: 'AssignCardResp',
      data: { line1: 'Card assigned', line2: mira.name },
    });
    expect(await db.person.findUnique({ where: { cardId } })).toMatchObject({
      id: mira.id,
    });
    await http()
      .delete(`/device/${stationId}/card-assign`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
  });
});
