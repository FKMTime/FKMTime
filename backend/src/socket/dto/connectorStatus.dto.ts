/** What the connector says about itself (SPEC-018) */
export interface ConnectorStatusDto {
  /** A `BluetoothState`, or a value only a newer connector knows */
  bluetooth?: unknown;
}
