import { Logger } from '@nestjs/common';
import { EventEmitter } from 'events';
import * as net from 'net';

import { AppGateway } from '../app.gateway';
import { ConnectorStatusService } from './connectorStatus.service';
import {
  INIT_DATA_RETRY_BASE_MS,
  parseStationJson,
  SocketServer,
} from './socket.server';
import { SocketService } from './socket.service';

jest.mock('../wasm/hil_processor_wasm.js', () => ({ init: jest.fn() }));

describe('SocketServer', () => {
  describe('sendInitDataWithRetry', () => {
    const serverStatus = {
      devices: [{ espId: 101, type: 'STATION', signKey: 4242 }],
      wifiSsid: 'example-wifi',
    };

    let socket: { destroyed: boolean; write: jest.Mock };
    let getServerStatus: jest.Mock;
    let server: SocketServer;
    let unhandled: jest.Mock;

    beforeEach(() => {
      jest.useFakeTimers();
      jest.spyOn(Logger.prototype, 'log').mockImplementation();
      jest.spyOn(Logger.prototype, 'warn').mockImplementation();
      jest.spyOn(Logger.prototype, 'error').mockImplementation();
      unhandled = jest.fn();
      process.on('unhandledRejection', unhandled);

      socket = { destroyed: false, write: jest.fn() };
      getServerStatus = jest.fn();
      server = new SocketServer('/tmp/unused.sock', {
        getServerStatus,
      } as unknown as SocketService);
    });

    afterEach(() => {
      process.off('unhandledRejection', unhandled);
      jest.useRealTimers();
      jest.restoreAllMocks();
    });

    // Gives Node the chance to report a rejection nobody handled
    const flushUnhandled = async () => {
      jest.useRealTimers();
      await new Promise((resolve) => setImmediate(resolve));
    };

    it('sends the init data after the database comes back', async () => {
      getServerStatus
        .mockRejectedValueOnce(new Error("Can't reach database server"))
        .mockResolvedValueOnce(serverStatus);

      const sent = server.sendInitDataWithRetry(
        socket as unknown as net.Socket,
      );
      await jest.advanceTimersByTimeAsync(INIT_DATA_RETRY_BASE_MS);
      await sent;
      await flushUnhandled();

      expect(getServerStatus).toHaveBeenCalledTimes(2);
      expect(socket.write).toHaveBeenCalledTimes(1);
      expect(socket.write).toHaveBeenCalledWith(
        JSON.stringify({ type: 'ServerStatus', data: serverStatus }) + '\0',
      );
      expect(Logger.prototype.error).toHaveBeenCalledTimes(1);
      expect(unhandled).not.toHaveBeenCalled();
    });

    it('waits longer after each failure', async () => {
      getServerStatus
        .mockRejectedValueOnce(new Error("Can't reach database server"))
        .mockRejectedValueOnce(new Error("Can't reach database server"))
        .mockResolvedValueOnce(serverStatus);

      const sent = server.sendInitDataWithRetry(
        socket as unknown as net.Socket,
      );
      await jest.advanceTimersByTimeAsync(INIT_DATA_RETRY_BASE_MS);
      expect(getServerStatus).toHaveBeenCalledTimes(2);
      await jest.advanceTimersByTimeAsync(INIT_DATA_RETRY_BASE_MS);
      expect(socket.write).not.toHaveBeenCalled();
      await jest.advanceTimersByTimeAsync(INIT_DATA_RETRY_BASE_MS);
      await sent;

      expect(getServerStatus).toHaveBeenCalledTimes(3);
      expect(socket.write).toHaveBeenCalledTimes(1);
    });

    it('stops trying once the connector disconnects', async () => {
      getServerStatus.mockRejectedValue(
        new Error("Can't reach database server"),
      );

      const sent = server.sendInitDataWithRetry(
        socket as unknown as net.Socket,
      );
      await jest.advanceTimersByTimeAsync(0);
      socket.destroyed = true;
      await jest.advanceTimersByTimeAsync(INIT_DATA_RETRY_BASE_MS);
      await sent;
      await flushUnhandled();

      expect(getServerStatus).toHaveBeenCalledTimes(1);
      expect(socket.write).not.toHaveBeenCalled();
      expect(unhandled).not.toHaveBeenCalled();
    });
  });

  describe('toggleHil', () => {
    let getServerStatus: jest.Mock;
    let server: SocketServer;
    let unhandled: jest.Mock;

    beforeEach(() => {
      jest.spyOn(Logger.prototype, 'log').mockImplementation();
      jest.spyOn(Logger.prototype, 'error').mockImplementation();
      unhandled = jest.fn();
      process.on('unhandledRejection', unhandled);

      getServerStatus = jest.fn();
      server = new SocketServer('/tmp/unused.sock', {
        getServerStatus,
      } as unknown as SocketService);
    });

    afterEach(() => {
      process.off('unhandledRejection', unhandled);
      jest.restoreAllMocks();
    });

    it('logs and stays off when the database is unreachable', async () => {
      getServerStatus.mockRejectedValue(
        new Error("Can't reach database server"),
      );

      // Called without await, the way the competition settings call it
      void server.toggleHil(true);
      await new Promise((resolve) => setImmediate(resolve));

      expect(getServerStatus).toHaveBeenCalledTimes(1);
      expect(Logger.prototype.error).toHaveBeenCalledWith(
        expect.stringContaining('Failed to start HIL testing'),
        expect.stringContaining("Can't reach database server"),
      );
      expect(server.hilRunning).toBe(false);
      expect(unhandled).not.toHaveBeenCalled();
    });
  });

  describe('connected sockets', () => {
    class FakeSocket extends EventEmitter {
      destroyed = false;
      write = jest.fn();
    }

    let server: SocketServer;
    let assignCard: jest.Mock;
    let setBluetoothState: jest.Mock;

    beforeEach(() => {
      jest.spyOn(Logger.prototype, 'log').mockImplementation();
      jest.spyOn(Logger.prototype, 'warn').mockImplementation();
      assignCard = jest.fn();
      setBluetoothState = jest.fn();
      const connectorStatus = new ConnectorStatusService({
        setBluetoothState,
      } as unknown as AppGateway);
      server = new SocketServer('/tmp/unused.sock', {
        getServerStatus: jest.fn().mockResolvedValue({ devices: [] }),
        assignCard,
        handleConnectorStatus: connectorStatus.record.bind(connectorStatus),
        handleConnectorDisconnected:
          connectorStatus.disconnected.bind(connectorStatus),
      } as unknown as SocketService);
    });

    afterEach(() => {
      jest.restoreAllMocks();
    });

    const connect = async () => {
      const socket = new FakeSocket();
      await server.handleConnection(socket as unknown as net.Socket);
      socket.write.mockClear();
      return socket;
    };

    const broadcast = { type: 'SetDeviceSettings', data: { volume: 7 } };

    it('stops writing to a connector once it closes', async () => {
      const closed = await connect();
      const open = await connect();

      closed.destroyed = true;
      closed.emit('close', false);
      server.sendToAll(broadcast);

      expect(closed.write).not.toHaveBeenCalled();
      expect(open.write).toHaveBeenCalledWith(JSON.stringify(broadcast) + '\0');
    });

    it('forgets a connector that errors, without crashing', async () => {
      const failed = await connect();
      const open = await connect();

      // Emitting 'error' with no listener would throw here
      failed.emit('error', new Error('read ECONNRESET'));
      server.sendToAll(broadcast);

      expect(failed.write).not.toHaveBeenCalled();
      expect(open.write).toHaveBeenCalledTimes(1);
    });

    it('still reaches the other connectors when a write throws', async () => {
      const broken = await connect();
      const open = await connect();
      broken.write.mockImplementation(() => {
        throw new Error('This socket has been ended by the other party');
      });

      expect(() => server.sendToAll(broadcast)).not.toThrow();
      expect(open.write).toHaveBeenCalledTimes(1);
    });

    describe('the connector status (SPEC-018)', () => {
      const report = async (socket: FakeSocket, data: unknown) => {
        socket.emit(
          'data',
          Buffer.from(
            JSON.stringify({ type: 'ConnectorStatus', tag: 3, data }) + '\0',
          ),
        );
        await new Promise((resolve) => setImmediate(resolve));
      };

      it('reassembles a packet split across two data events', async () => {
        const socket = await connect();
        socket.emit('data', Buffer.from('{"type":"ConnectorStatus","tag":3,'));
        expect(setBluetoothState).not.toHaveBeenCalled();
        socket.emit(
          'data',
          Buffer.from('"data":{"bluetooth":"no_adapter"}}\0'),
        );
        await new Promise((resolve) => setImmediate(resolve));
        expect(setBluetoothState.mock.calls).toEqual([['no_adapter']]);
        expect(socket.write).toHaveBeenCalledTimes(1);
      });

      it('is stored and answered with Empty', async () => {
        const socket = await connect();

        await report(socket, { bluetooth: 'no_adapter' });

        expect(setBluetoothState.mock.calls).toEqual([['no_adapter']]);
        expect(socket.write).toHaveBeenCalledTimes(1);
        expect(
          JSON.parse(socket.write.mock.calls[0][0].replace(/\0$/, '')),
        ).toMatchObject({ type: 'EmptyResp', tag: 3, data: { error: false } });
      });

      it('is read without a tag, the way the connector sends it', async () => {
        const socket = await connect();

        socket.emit(
          'data',
          Buffer.from(
            '{"type":"ConnectorStatus","data":{"bluetooth":"disabled"}}\0',
          ),
        );
        await new Promise((resolve) => setImmediate(resolve));

        expect(setBluetoothState).toHaveBeenLastCalledWith('disabled');
      });

      it.each([
        ['a state from a newer connector', { bluetooth: 'powered_off' }],
        ['no state', {}],
        ['a state of the wrong type', { bluetooth: 1 }],
        ['no data', null],
      ])('stores %s as unknown', async (_name, data) => {
        const socket = await connect();

        await report(socket, { bluetooth: 'no_adapter' });
        await report(socket, data);

        expect(setBluetoothState).toHaveBeenLastCalledWith(null);
        expect(socket.write).toHaveBeenCalledTimes(2);
      });

      it.each([
        ['closes', 'close', false],
        ['errors', 'error', new Error('read ECONNRESET')],
      ])(
        'is unknown again once its connection %s',
        async (_name, event, arg) => {
          const socket = await connect();
          await report(socket, { bluetooth: 'no_adapter' });

          socket.emit(event, arg);

          expect(setBluetoothState).toHaveBeenLastCalledWith(null);
        },
      );

      it('outlives an old connection that closes after the new one reported', async () => {
        const old = await connect();
        await report(old, { bluetooth: 'no_adapter' });
        const current = await connect();
        await report(current, { bluetooth: 'ok' });

        old.emit('close', false);

        expect(setBluetoothState).toHaveBeenLastCalledWith('ok');
      });
    });

    describe('a tap on a station in card mode', () => {
      const tap = {
        type: 'AssignCard',
        tag: 7,
        data: { espId: 1, cardId: '3735928559', signed: true },
      };
      const answer = async (socket: FakeSocket) => {
        socket.emit('data', Buffer.from(JSON.stringify(tap) + '\0'));
        await new Promise((resolve) => setImmediate(resolve));
        return JSON.parse(socket.write.mock.calls[0][0].replace(/\0$/, ''));
      };

      it('answers AssignCardResp with the lines to show', async () => {
        assignCard.mockResolvedValue({
          error: false,
          line1: 'Card assigned',
          line2: 'Tobin Ashgrove',
        });
        const socket = await connect();

        const response = await answer(socket);

        expect(assignCard).toHaveBeenCalledWith(tap.data);
        expect(response).toMatchObject({
          type: 'AssignCardResp',
          tag: 7,
          data: { line1: 'Card assigned', line2: 'Tobin Ashgrove' },
        });
      });

      it('answers Error when the card is refused', async () => {
        assignCard.mockResolvedValue({
          error: true,
          status: 409,
          message: 'Card taken by Tobin Ashgrove',
          line1: 'Card taken by',
          line2: 'Tobin Ashgrove',
          shouldResetTime: false,
        });
        const socket = await connect();

        const response = await answer(socket);

        expect(response).toMatchObject({
          type: 'Error',
          tag: 7,
          error: true,
          data: { message: 'Card taken by Tobin Ashgrove' },
        });
      });
    });
  });
});

describe('parseStationJson', () => {
  it('keeps an integer too big for a number as its exact digits', () => {
    expect(
      parseStationJson('{"competitorId":12345678901234567890,"value":1234}'),
    ).toEqual({ competitorId: '12345678901234567890', value: 1234 });
  });

  it('leaves safe integers, decimals and strings alone', () => {
    expect(parseStationJson('{"a":9007199254740991,"b":1.5,"c":"7"}')).toEqual({
      a: 9007199254740991,
      b: 1.5,
      c: '7',
    });
  });
});
