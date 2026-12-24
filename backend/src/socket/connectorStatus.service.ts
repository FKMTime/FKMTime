import { forwardRef, Inject, Injectable } from '@nestjs/common';
import type * as net from 'net';

import { AppGateway, BluetoothState } from '../app.gateway';
import { ConnectorStatusDto } from './dto/connectorStatus.dto';

const BLUETOOTH_STATES: readonly unknown[] = [
  'ok',
  'no_adapter',
  'disabled',
] satisfies BluetoothState[];

const isBluetoothState = (value: unknown): value is BluetoothState =>
  BLUETOOTH_STATES.includes(value);

/**
 * Whether Bluetooth works on the machine the connector runs on, kept in
 * memory only: the connector sends it again on every connection (SPEC-018)
 */
@Injectable()
export class ConnectorStatusService {
  /** The connection the current state came from */
  private source: net.Socket | null = null;

  constructor(
    @Inject(forwardRef(() => AppGateway))
    private readonly appGateway: AppGateway,
  ) {}

  record(data: ConnectorStatusDto, source: net.Socket) {
    this.source = source;
    // The panel can't explain a state it doesn't know, so that's unknown too
    this.appGateway.setBluetoothState(
      isBluetoothState(data?.bluetooth) ? data.bluetooth : null,
    );
  }

  /**
   * Forgets the state when the connector that sent it goes away. One that
   * already reported on a new connection keeps its state when the old
   * connection closes late.
   */
  disconnected(socket: net.Socket) {
    if (this.source !== socket) return;
    this.source = null;
    this.appGateway.setBluetoothState(null);
  }
}
