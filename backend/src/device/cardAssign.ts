/**
 * The first station firmware with card mode. It must match the
 * firmware release that ships card mode (the firmware bumps the patch
 * version for features too): stations on an older release show
 * "needs a firmware update" in the panel's card scanner picker.
 */
export const CARD_ASSIGN_MIN_FIRMWARE = '3.5.8';

/** How long a station stays in card mode without hearing from the backend */
export const CARD_ASSIGN_LEASE_SECONDS = 90;
/** How often the backend repeats CardAssignMode while a session is on */
export const CARD_ASSIGN_REFRESH_MS = 30_000;
/** How long a session outlives the panel's socket.io connection */
export const CARD_ASSIGN_DISCONNECT_GRACE_MS = 10_000;
/** A tap repeated this soon with the same card gets the same answer again */
export const CARD_ASSIGN_REPEAT_WINDOW_MS = 60_000;
/** A station not heard from for this long is offline, as on live solving */
export const STATION_OFFLINE_AFTER_MS = 30_000;

export type CardAssignUnavailableReason =
  'offline' | 'firmware' | 'solving' | 'inUse';

/** Whether the panel can pick a station as the card scanner, and why not */
export interface CardAssignAvailability {
  available: boolean;
  reason?: CardAssignUnavailableReason;
  /** Who has the station in card mode, with reason "inUse" */
  usedBy?: string;
}

/** The backend → connector packet that starts, updates or ends card mode */
export interface CardAssignModePacket {
  espId: number;
  enabled: boolean;
  line1: string;
  line2: string;
  leaseSeconds: number;
}

/** A station's tap in card mode, as the connector forwards it */
export interface AssignCardDto {
  espId: number;
  cardId: string;
  /** False when the station couldn't sign the card with secure RFID on */
  signed?: boolean;
}

/** A release version, "3.5.7" or "v3.5.7"; anything else (dev builds) is null */
const parseRelease = (version: string) => {
  const match = /^v?(\d+)\.(\d+)\.(\d+)$/.exec(version.trim());
  return match ? match.slice(1, 4).map(Number) : null;
};

/**
 * Whether the firmware has card mode. A version that isn't a release (a dev
 * build) counts as having it: whoever runs one builds from the latest code.
 * A station that never said its version doesn't.
 */
export const firmwareSupportsCardAssign = (
  version: string | null | undefined,
) => {
  if (!version) return false;
  const release = parseRelease(version);
  if (!release) return true;
  const minimum = parseRelease(CARD_ASSIGN_MIN_FIRMWARE);
  if (!minimum) throw new Error('CARD_ASSIGN_MIN_FIRMWARE is not a release');
  for (let i = 0; i < 3; i++) {
    if (release[i] !== minimum[i]) return release[i] > minimum[i];
  }
  return true;
};
