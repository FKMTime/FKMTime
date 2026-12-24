import { Logger } from '@nestjs/common';
import * as fs from 'fs';
import * as net from 'net';

import * as wasm from '../wasm/hil_processor_wasm.js';
import { RequestDto } from './dto/request.dto';
import { ResponseDto } from './dto/response.dto';
import { SocketService } from './socket.service';

/** First wait before sending the init data again, doubled on each failure */
export const INIT_DATA_RETRY_BASE_MS = 1000;
export const INIT_DATA_RETRY_MAX_MS = 10000;

/**
 * JSON.parse, but an integer too big for a JS number stays its exact
 * decimal string: card ids, phone ids among them, can reach 2^64.
 */
export const parseStationJson = (text: string) =>
  JSON.parse(text, (_key, value, context?: { source?: string }) =>
    typeof value === 'number' &&
    !Number.isSafeInteger(value) &&
    context?.source !== undefined &&
    /^\d+$/.test(context.source)
      ? context.source
      : value,
  );

export class SocketServer {
  private server: net.Server;
  private logger = new Logger('socket-server');
  private connectedSockets = new Set<net.Socket>();

  hilRunning: boolean = false;
  private hilProcessor: any;
  private hilInterval: any | null = null;

  constructor(
    private readonly path: string,
    private readonly socketService: SocketService,
  ) {
    this.server = net.createServer();
  }

  start(callback: () => void) {
    if (process.env.NODE_ENV === 'test') {
      return;
    }
    if (fs.existsSync(this.path)) {
      fs.unlinkSync(this.path);
    }

    this.server.listen(this.path, () => {
      fs.chmodSync(this.path, '777');
      this.logger.log('Unix socket server started at ' + this.path);
      callback();
    });

    this.server.on('connection', (socket) => this.handleConnection(socket));
  }

  async handleConnection(socket: net.Socket) {
    let buffer = Buffer.alloc(0);

    this.logger.log('Client connected');
    this.connectedSockets.add(socket);
    // Registered before the init data, which can wait out a database outage:
    // a connector that gives up and reconnects meanwhile must not stay behind
    // as a dead entry that every broadcast writes to. Without an 'error'
    // listener, a reset connection would also crash the whole backend.
    socket.on('error', (e) => {
      this.logger.warn(`Client connection error: ${e.message}`);
      this.forgetSocket(socket);
    });
    socket.on('close', () => {
      this.logger.log('Client disconnected');
      this.forgetSocket(socket);
    });
    await this.sendInitDataWithRetry(socket);
    socket.on('data', async (data) => {
      buffer = Buffer.concat([buffer, Buffer.from(data)]);

      let nullIdx = buffer.indexOf(0x00);
      while (nullIdx !== -1) {
        const packet = buffer.subarray(0, nullIdx);
        // Drop the packet before handling it, so one that fails cannot
        // block every packet after it on this connection
        buffer = buffer.subarray(nullIdx + 1);
        nullIdx = buffer.indexOf(0x00);

        if (this.hilRunning) {
          this.hilProcessor.feed_packet(packet.toString());
          continue;
        }
        let request: RequestDto<any>;
        try {
          request = parseStationJson(packet.toString());
        } catch {
          this.logger.warn(`Dropped malformed packet: ${packet.toString()}`);
          continue;
        }
        this.parsePacket(socket, request).catch((e) => {
          // An unhandled rejection would take the whole backend down, and
          // the station would wait for an answer that never comes
          this.logger.error(
            `Failed to handle request of type ${request.type}, tag ${request.tag}`,
            e instanceof Error ? e.stack : e,
          );
          this.socketService.recordInternalError(
            request.data?.espId,
            'Internal server error',
          );
          this.sendResponseWithTag(socket, {
            type: request.type,
            tag: request.tag,
            data: {
              message: 'Internal server error',
              status: 500,
              error: true,
              shouldResetTime: false,
            },
          });
        });
      }
    });
  }

  private forgetSocket(socket: net.Socket) {
    this.connectedSockets.delete(socket);
    this.socketService.handleConnectorDisconnected(socket);
  }

  stop(callback: () => void) {
    this.server.close(() => {
      this.logger.log('Unix socket server stopped');
      callback();
    });
  }

  private sendResponseWithTag<T>(
    socket: net.Socket,
    request: RequestDto<T>,
    log: boolean = true,
  ) {
    if (this.hilRunning) return;

    if (log) {
      this.logger.log(
        `Sending response of type ${request.type} to socket, tag ${request.tag}, data ${JSON.stringify(request.data)}`,
      );
    }
    this.write(socket, JSON.stringify(this.parseResponse(request)) + '\0');
  }

  private sendResponse<T>(socket: net.Socket, response: ResponseDto<T>) {
    if (this.hilRunning) return;

    this.logger.log(
      `Sending response of type ${response.type} to socket, data ${JSON.stringify(response.data)}`,
    );
    this.write(socket, JSON.stringify(response) + '\0');
  }

  /**
   * Writes to one connector without ever throwing: a broadcast must reach
   * the other connectors even when this one has just gone away.
   */
  private write(socket: net.Socket, payload: string) {
    if (socket.destroyed) return;
    try {
      socket.write(payload);
    } catch (e) {
      this.logger.warn(
        `Socket write failed: ${e instanceof Error ? e.message : e}`,
      );
    }
  }

  sendToAll<T>(response: ResponseDto<T>) {
    if (this.hilRunning) return;

    this.logger.log(
      `Sending ${response.type} to all connected sockets, data ${JSON.stringify(response.data)}`,
    );
    const payload = JSON.stringify(response) + '\0';
    this.connectedSockets.forEach((socket) => this.write(socket, payload));
  }

  async sendInitData(socket: net.Socket) {
    if (this.hilRunning) return;

    this.logger.log('Sending init data to socket');
    const serverStatus = await this.socketService.getServerStatus();
    this.sendResponse(socket, {
      type: 'ServerStatus',
      data: serverStatus,
    });
  }

  /**
   * Sends the init data, trying again while it fails, e.g. while the
   * database is unreachable. A rejection here would take the whole backend
   * down, and every station with it. Stops once the connector disconnects.
   */
  async sendInitDataWithRetry(socket: net.Socket) {
    for (let attempt = 0; !socket.destroyed; attempt++) {
      try {
        await this.sendInitData(socket);
        return;
      } catch (e) {
        const delayMs = Math.min(
          INIT_DATA_RETRY_BASE_MS * 2 ** attempt,
          INIT_DATA_RETRY_MAX_MS,
        );
        this.logger.error(
          `Failed to send init data to socket, retrying in ${delayMs} ms`,
          e instanceof Error ? e.stack : e,
        );
        await new Promise((resolve) => setTimeout(resolve, delayMs));
      }
    }
    this.logger.warn('Client disconnected before init data was sent');
  }

  async sendServerStatus() {
    const serverStatus = await this.socketService.getServerStatus();
    if (this.hilRunning) {
      this.hilProcessor.set_status(JSON.stringify(serverStatus));
    }

    this.sendToAll({
      type: 'ServerStatus',
      data: serverStatus,
    });
  }

  async sendAutoSetupStatus() {
    const autoSetupStatus = await this.socketService.getAutoSetupSettings();
    this.sendToAll({
      type: 'AutoSetupSettings',
      data: autoSetupStatus,
    });
  }

  async sendFirmware(fileName: string, fileData: string) {
    this.sendToAll({
      type: 'UploadFirmware',
      data: {
        fileName,
        fileData,
      },
    });
  }

  sendDeviceSettings(espIds: number[], volume: number) {
    this.sendToAll({
      type: 'SetDeviceSettings',
      data: {
        devices: espIds,
        volume,
      },
    });
  }

  async toggleHil(state: boolean) {
    this.logger.log('HIL testing state change: ' + state);
    if (this.hilInterval != null) clearInterval(this.hilInterval);
    this.hilInterval = null;

    if (state) {
      try {
        const status = await this.socketService.getServerStatus();
        this.hilProcessor = wasm.init((tag, msg) => {
          this.logger.log(`[HIL] [${tag}] ${msg}`);
        }, JSON.stringify(status));
      } catch (e) {
        // Callers don't wait for this, so a rejection would go unhandled and
        // take the whole backend down, e.g. while the database is
        // unreachable. Stations keep being served normally instead.
        this.logger.error(
          'Failed to start HIL testing',
          e instanceof Error ? e.stack : e,
        );
        this.hilRunning = false;
        return;
      }

      this.hilRunning = true;
      this.hilInterval = setInterval(() => {
        const res = this.hilProcessor.generate_output();
        if (res.length > 0) {
          this.connectedSockets.forEach((cs) => this.write(cs, res));
        }
      }, 50);
    } else {
      this.hilRunning = false;
    }
  }

  private async parsePacket(socket: net.Socket, request: RequestDto<any>) {
    // Live packets arrive every few seconds per station: too many to log
    if (request.type !== 'CurrentTimeInfo' && request.type !== 'StationLink') {
      this.logger.log(
        `Received request of type ${request.type}, tag ${request.tag}, data ${JSON.stringify(request.data)}`,
      );
    }

    if (request.type === 'EnterAttempt') {
      const responseData = await this.socketService.enterAttempt(request.data);
      this.sendResponseWithTag(socket, {
        type: 'EnterAttempt',
        tag: request.tag,
        data: responseData,
      });
    } else if (request.type === 'RequestToConnectDevice') {
      const responseData = await this.socketService.requestToConnectDevice(
        request.data,
      );
      this.sendResponseWithTag(socket, {
        type: 'RequestToConnectDevice',
        tag: request.tag,
        data: responseData,
      });
    } else if (request.type === 'UpdateBatteryPercentage') {
      const responseData = await this.socketService.updateBatteryPercentage(
        request.data,
      );
      this.sendResponseWithTag(socket, {
        type: 'UpdateBatteryPercentage',
        tag: request.tag,
        data: responseData,
      });
    } else if (request.type === 'DeviceConnected') {
      const responseData = await this.socketService.deviceConnected(
        request.data,
      );
      this.sendResponseWithTag(socket, {
        type: 'DeviceConnected',
        tag: request.tag,
        data: responseData,
      });
    } else if (request.type === 'CreateAttendance') {
      const responseData = await this.socketService.createAttendance(
        request.data,
      );
      this.sendResponseWithTag(socket, {
        type: 'CreateAttendance',
        tag: request.tag,
        data: responseData,
      });
    } else if (request.type === 'ServerStatus') {
      const responseData = await this.socketService.getServerStatus();
      this.sendResponseWithTag(socket, {
        type: 'ServerStatus',
        tag: request.tag,
        data: responseData,
      });
    } else if (request.type === 'AutoSetupSettings') {
      const responseData = await this.socketService.getAutoSetupSettings();
      this.sendResponseWithTag(socket, {
        type: 'AutoSetupSettings',
        tag: request.tag,
        data: responseData,
      });
    } else if (request.type === 'PersonInfo') {
      const responseData = await this.socketService.getPersonInfo(
        request.data.cardId,
        request.data.espId,
        request.data.isCompetitor,
        request.data.phone,
      );
      this.sendResponseWithTag(socket, {
        type: 'PersonInfo',
        tag: request.tag,
        data: responseData,
      });
    } else if (request.type === 'AssignCard') {
      // A tap on a station in card mode
      const responseData = await this.socketService.assignCard(request.data);
      this.sendResponseWithTag(socket, {
        type: 'AssignCard',
        tag: request.tag,
        data: responseData,
      });
    } else if (request.type === 'CheckTimeEntry') {
      const responseData = await this.socketService.checkIfAttemptEntered(
        request.data,
      );
      this.sendResponseWithTag(socket, {
        type: 'CheckTimeEntry',
        tag: request.tag,
        data: responseData,
      });
    } else if (request.type === 'CurrentTimeInfo') {
      this.sendResponseWithTag(
        socket,
        {
          type: 'Empty',
          tag: request.tag,
          data: {
            error: false,
          },
        },
        false,
      );
      this.socketService.handleCurrentTimeInfo(request.data).catch(() => {});
    } else if (request.type === 'StationLink') {
      // The connector doesn't wait for this answer; older ones don't send it
      this.sendResponseWithTag(
        socket,
        {
          type: 'Empty',
          tag: request.tag,
          data: {
            error: false,
          },
        },
        false,
      );
      this.socketService.handleStationLink(request.data);
    } else if (request.type === 'ConnectorStatus') {
      // Not waited for either (SPEC-018)
      this.sendResponseWithTag(
        socket,
        {
          type: 'Empty',
          tag: request.tag,
          data: {
            error: false,
          },
        },
        false,
      );
      this.socketService.handleConnectorStatus(request.data, socket);
    } else {
      this.logger.error('Unknown request type');
    }
  }

  private parseResponse(response: RequestDto<any>) {
    return {
      type: response.data.error ? 'Error' : response.type + 'Resp',
      data: response.data,
      tag: response.tag,
      error: response.data.error,
    };
  }
}
