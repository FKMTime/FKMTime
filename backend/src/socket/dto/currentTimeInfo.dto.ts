export interface CurrentTimeInfoDto {
  espId: number;
  time?: number;
  inspection?: number;
  competitor?: number;
  groupId?: string;
  /** Whether the solve timer is running; absent from older firmware */
  timerRunning?: boolean | null;
  /** Whether inspection is running; absent from older firmware */
  inspectionRunning?: boolean | null;
  /** The station's Wi-Fi RSSI in dBm; absent or null when unknown (SPEC-008) */
  rssi?: number | null;
  /**
   * The penalty the judge has picked on the station before submitting: 0,
   * 2 (+2) or -1 (DNF). Absent from firmware that doesn't send it (SPEC-017)
   */
  penalty?: number | null;
}
