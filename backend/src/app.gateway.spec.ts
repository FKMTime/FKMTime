import { AppGateway } from './app.gateway';
import { AUTO_SETUP_DURATION_MS } from './competition/autoSetup';

describe('AppGateway device requests', () => {
  let gateway: AppGateway;
  let emit: jest.Mock;
  let to: jest.Mock;

  const request = (signKey: number, espId = 1001) => ({
    espId,
    signKey,
    type: 'STATION' as any,
    hw: 'V3',
  });

  beforeEach(() => {
    gateway = new AppGateway();
    emit = jest.fn();
    to = jest.fn(() => ({ emit }));
    gateway.server = { to } as any;
  });

  it('keeps one request when a device asks again with the same details', () => {
    gateway.handleDeviceRequest(request(11));
    gateway.handleDeviceRequest(request(11));

    expect(gateway.deviceRequests).toEqual([request(11)]);
    expect(emit).toHaveBeenCalledTimes(2);
  });

  it('tells the sidebar how many devices are waiting', () => {
    gateway.handleDeviceRequest(request(11, 1001));
    gateway.handleDeviceRequest(request(33, 2002));

    expect(to).toHaveBeenLastCalledWith('device-requests');
    expect(emit).toHaveBeenLastCalledWith('deviceRequestCount', { count: 2 });

    gateway.handleRemoveDeviceRequest({ espId: 1001 });

    expect(emit).toHaveBeenLastCalledWith('deviceRequestCount', { count: 1 });
  });

  it('sends the waiting count to whoever joins the sidebar room', async () => {
    gateway.handleDeviceRequest(request(11));
    const socket = { join: jest.fn(), emit: jest.fn() };

    await gateway.handleJoinDeviceRequests(socket as any);

    expect(socket.join).toHaveBeenCalledWith('device-requests');
    expect(socket.emit).toHaveBeenCalledWith('deviceRequestCount', {
      count: 1,
    });
  });

  it('replaces a pending request when the device asks again with a new sign key', () => {
    gateway.handleDeviceRequest(request(11));
    gateway.handleDeviceRequest(request(22));

    expect(gateway.deviceRequests).toEqual([request(22)]);
    expect(emit).toHaveBeenCalledWith('deviceRequests', [request(22)]);
  });

  it('leaves requests from other devices untouched', () => {
    gateway.handleDeviceRequest(request(11, 1001));
    gateway.handleDeviceRequest(request(33, 2002));
    gateway.handleDeviceRequest(request(22, 1001));

    expect(gateway.deviceRequests).toEqual([
      request(33, 2002),
      request(22, 1001),
    ]);
  });
});

describe('AppGateway Bluetooth state (SPEC-018)', () => {
  let gateway: AppGateway;
  let emit: jest.Mock;
  let to: jest.Mock;

  const status = (bluetooth: string | null) => ({
    remainingMs: null,
    durationMs: AUTO_SETUP_DURATION_MS,
    bluetooth,
  });

  beforeEach(() => {
    gateway = new AppGateway();
    emit = jest.fn();
    to = jest.fn(() => ({ emit }));
    gateway.server = { to } as any;
  });

  it('is part of the auto setup status a joining panel gets', async () => {
    const socket = { join: jest.fn(), emit: jest.fn() };
    await gateway.handleJoinDevices(socket as any);
    expect(socket.emit).toHaveBeenLastCalledWith(
      'autoSetupStatus',
      status(null),
    );

    gateway.setBluetoothState('no_adapter');
    await gateway.handleJoinDevices(socket as any);
    expect(socket.emit).toHaveBeenLastCalledWith(
      'autoSetupStatus',
      status('no_adapter'),
    );
  });

  it('goes out to the devices room only when it changes', () => {
    gateway.setBluetoothState(null);
    expect(emit).not.toHaveBeenCalled();

    gateway.setBluetoothState('no_adapter');
    gateway.setBluetoothState('no_adapter');
    expect(to).toHaveBeenCalledWith('device');
    expect(emit).toHaveBeenCalledTimes(1);
    expect(emit).toHaveBeenLastCalledWith(
      'autoSetupStatus',
      status('no_adapter'),
    );

    gateway.setBluetoothState('ok');
    expect(emit).toHaveBeenCalledTimes(2);
    expect(emit).toHaveBeenLastCalledWith('autoSetupStatus', status('ok'));
  });
});

describe('AppGateway last solve', () => {
  let gateway: AppGateway;
  let emit: jest.Mock;

  const packet = (espId: number) => ({
    espId,
    deviceName: `Station ${espId}`,
    roomId: 'room-1',
    personName: null,
    registrantId: null,
    avatarUrl: null,
    countryIso2: null,
    round: null,
    pendingPenalty: null,
    groupId: null,
    time: null,
    inspection: null,
    timerRunning: null,
    inspectionRunning: null,
    cumulativeLimitCentiseconds: null,
    cumulativeRemainingCentiseconds: null,
    serverReceivedAt: 1000,
  });
  const lastSolve = {
    personName: 'Ada Example',
    value: 1234,
    penalty: 2,
    attemptNumber: 3,
    isExtra: false,
  };

  beforeEach(() => {
    gateway = new AppGateway();
    emit = jest.fn();
    gateway.server = { to: jest.fn(() => ({ emit })) } as any;
  });

  it('sends a station without a last solve until one is entered', () => {
    gateway.broadcastCurrentTimeInfo(packet(1));

    expect(emit).toHaveBeenLastCalledWith('currentTimeInfo', {
      ...packet(1),
      lastSolve: null,
    });
  });

  it('re-sends a known station as soon as its solve is entered', () => {
    gateway.broadcastCurrentTimeInfo(packet(1));
    gateway.recordLastSolve(1, lastSolve);

    expect(emit).toHaveBeenLastCalledWith('currentTimeInfo', {
      ...packet(1),
      lastSolve,
    });
  });

  it('keeps the last solve on later packets', () => {
    gateway.recordLastSolve(1, lastSolve);
    gateway.broadcastCurrentTimeInfo(packet(1));

    expect(emit).toHaveBeenLastCalledWith('currentTimeInfo', {
      ...packet(1),
      lastSolve,
    });
  });

  it('only stores the solve of a station not heard from yet', () => {
    gateway.recordLastSolve(2, lastSolve);

    expect(emit).not.toHaveBeenCalled();
  });
  it('drops a forgotten station from live solving', () => {
    gateway.broadcastCurrentTimeInfo(packet(1));
    gateway.recordLastSolve(1, lastSolve);
    gateway.forgetStation(1);

    expect(emit).toHaveBeenLastCalledWith('stationRemoved', { espId: 1 });
    const socket = { join: jest.fn(), emit: jest.fn() };
    gateway.handleJoinLiveSolving(socket as any);
    expect(socket.emit).toHaveBeenCalledWith('currentStations', []);

    // Its last solve doesn't come back if the station is restored
    gateway.broadcastCurrentTimeInfo(packet(1));
    expect(emit).toHaveBeenLastCalledWith('currentTimeInfo', {
      ...packet(1),
      lastSolve: null,
    });
  });

  it('sends nothing when forgetting a station never heard from', () => {
    gateway.forgetStation(2);

    expect(emit).not.toHaveBeenCalled();
  });
});

describe('AppGateway station incidents (SPEC-017)', () => {
  let gateway: AppGateway;
  let emit: jest.Mock;
  let to: jest.Mock;

  const incident = (deviceName: string) => ({
    espId: 7,
    deviceName,
    attemptId: `attempt-${deviceName}`,
    createdAt: '2026-03-14T10:00:00.000Z',
  });

  beforeEach(() => {
    gateway = new AppGateway();
    emit = jest.fn();
    to = jest.fn(() => ({ emit }));
    gateway.server = { to } as any;
  });

  it('sends the stations with an incident to staff only', () => {
    gateway.setStationIncidents([incident('Station 3')]);

    expect(to).toHaveBeenCalledWith('incidents');
    expect(to).not.toHaveBeenCalledWith('live-solving');
    expect(emit).toHaveBeenCalledWith('stationIncidents', [
      incident('Station 3'),
    ]);
  });

  it('sends nothing when the stations with an incident stay the same', () => {
    gateway.setStationIncidents([incident('Station 3')]);
    gateway.setStationIncidents([incident('Station 3')]);

    expect(emit).toHaveBeenCalledTimes(1);
  });

  it('sends an empty list once the last incident is resolved', () => {
    gateway.setStationIncidents([incident('Station 3')]);
    gateway.setStationIncidents([]);

    expect(emit).toHaveBeenLastCalledWith('stationIncidents', []);
  });

  it('gives whoever joins the incidents room the current list', async () => {
    gateway.setStationIncidents([incident('Station 3')]);
    const socket = { join: jest.fn(), emit: jest.fn() };

    await gateway.handleJoinIncidents(socket as any);

    expect(socket.join).toHaveBeenCalledWith('incidents');
    expect(socket.emit).toHaveBeenCalledWith('stationIncidents', [
      incident('Station 3'),
    ]);
  });

  it('tells listeners when attempts may have changed', () => {
    const listener = jest.fn();
    gateway.onAttemptsChanged(listener);

    gateway.handleAttemptUpdated();
    gateway.handleNewIncident('Station 3', 'Ada Example', 'attempt-1');
    gateway.handleIncidentsChanged();

    expect(listener).toHaveBeenCalledTimes(3);
  });
});
