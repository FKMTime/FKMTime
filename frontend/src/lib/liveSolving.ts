import { DNF_VALUE, DNS_VALUE } from "@/lib/constants";
import { BACKEND_ORIGIN } from "@/lib/request";
import { resultToString } from "@/lib/resultFormatters";

/** The last attempt a station entered, kept to show after it resets */
export interface LastSolve {
    personName: string;
    // Centiseconds, before the penalty
    value: number;
    // Seconds added, as stored on attempts; -1 for DNF
    penalty: number;
    /** Which solve of the round it was; an extra counts its own */
    attemptNumber: number;
    isExtra: boolean;
}

/** The competitor's round so far, for the solves and forecast (SPEC-017) */
export interface LiveRound {
    eventId: string;
    /** The WCIF round format: "a", "m", "1", "2", "3" */
    format: string;
    /** Counted attempts in order, as WCA encodes them; -1 DNF, -2 DNS */
    attempts: number[];
    /**
     * The competitor's best single and average in the event before this
     * round, for PR tags; null where they have none. Missing from a backend
     * older than the PR tags.
     */
    personalBest?: { single: number | null; average: number | null };
}

export interface StationInfo {
    espId: number;
    deviceName: string;
    /** The device's room; null for a station deleted since */
    roomId: string | null;
    personName: string | null;
    registrantId: number | null;
    // SPEC-017, sent by the backend; the board starts using them in the
    // layout PRs, so they're optional until then
    /** The competitor's WCA avatar thumbnail; null without one */
    avatarUrl?: string | null;
    /** National and continental records follow it */
    countryIso2?: string | null;
    round?: LiveRound | null;
    /**
     * The judge's pick before submitting: seconds added (0, 2, 4, … up to
     * the event's maximum) or -1 for DNF
     */
    pendingPenalty?: number | null;
    groupId: string | null;
    // Milliseconds, as reported by the station
    time: number | null;
    inspection: number | null;
    // Whether the timer is running, as reported by the station; null from
    // older firmware, which doesn't say
    timerRunning: boolean | null;
    inspectionRunning: boolean | null;
    cumulativeLimitCentiseconds: number | null;
    cumulativeRemainingCentiseconds: number | null;
    serverReceivedAt: number;
    lastSolve: LastSolve | null;
}

/**
 * Where the boards load the competitor's avatar from: the backend's copy,
 * so it shows at a venue without internet; the backend sends the browser
 * to the WCA until it has one. Null without an avatar (SPEC-017)
 */
export const liveAvatarSrc = ({
    avatarUrl,
    registrantId,
}: Pick<StationInfo, "avatarUrl" | "registrantId">) =>
    avatarUrl && registrantId != null
        ? `${BACKEND_ORIGIN}/avatars/${registrantId}`
        : null;

/** "12.34", "14.34" for a +2, "DNF" */
export const formatLastSolveTime = ({ value, penalty }: LastSolve) => {
    if (penalty === DNF_VALUE) return "DNF";
    if (penalty === DNS_VALUE) return "DNS";
    return resultToString(value + Math.max(0, penalty) * 100);
};

/**
 * How the board shows the penalty the judge picked before submitting
 * (SPEC-017): "+2", "+4"… with the centiseconds to add to the stopped time,
 * "DNF", or nothing for no penalty
 */
export const describePendingPenalty = (
    penalty: number | null | undefined
): { label: string; addCentiseconds: number; isDnf: boolean } | null => {
    if (penalty === DNF_VALUE) {
        return { label: "DNF", addCentiseconds: 0, isDnf: true };
    }
    if (penalty == null || penalty <= 0) return null;
    return {
        label: `+${penalty}`,
        addCentiseconds: penalty * 100,
        isDnf: false,
    };
};

/** "Solve 3", or "Extra 1" for an extra attempt */
export const formatLastSolveAttempt = ({ attemptNumber, isExtra }: LastSolve) =>
    `${isExtra ? "Extra" : "Solve"} ${attemptNumber}`;

export type StationPhase =
    | "offline"
    | "idle"
    | "inspection"
    | "solving"
    | "finished";

export interface StationTimer {
    phase: StationPhase;
    // Centiseconds
    displayTime: number | null;
    displayInspection: number | null;
    isRunning: boolean;
}

// Stations send a packet every second; older than this, stop counting up.
export const LIVE_PACKET_MAX_AGE_MS = 2_500;
// No packet for this long means the station is asleep or disconnected, and
// its last reported values are no longer meaningful.
export const STATION_OFFLINE_AFTER_MS = 30_000;

// Older firmware doesn't say whether the timer runs, and keeps reporting its
// last time and inspection values after they stop changing (stackmat stopped
// or switched off), so there a value is live only while it grows between
// consecutive packets.
const isGrowing = (
    current: number | null,
    previous: StationInfo | null,
    key: "time" | "inspection"
) => previous != null && current != null && current > (previous[key] ?? 0);

// WCA regulations truncate (not round) to centiseconds.
const toCentiseconds = (ms: number) => Math.floor(ms / 10);

// Inspection over 17 s is a DNF (WCA A3d1): the station ends it there, so the
// board never counts past it, not even between packets or for older firmware.
export const INSPECTION_LIMIT_MS = 17_000;

export const getStationTimer = (
    station: StationInfo,
    previous: StationInfo | null,
    now: number
): StationTimer => {
    const sincePacket = Math.max(0, now - station.serverReceivedAt);
    const isFresh = sincePacket < LIVE_PACKET_MAX_AGE_MS;

    const isTimeRunning =
        isFresh &&
        (station.timerRunning ?? isGrowing(station.time, previous, "time"));
    const isInspectionRunning =
        isFresh &&
        !isTimeRunning &&
        (station.inspectionRunning ??
            isGrowing(station.inspection, previous, "inspection"));

    const displayTime =
        station.time != null
            ? toCentiseconds(station.time + (isTimeRunning ? sincePacket : 0))
            : null;
    const displayInspection =
        station.inspection != null
            ? toCentiseconds(
                  Math.min(
                      station.inspection +
                          (isInspectionRunning ? sincePacket : 0),
                      INSPECTION_LIMIT_MS
                  )
              )
            : null;

    const phase: StationPhase = isTimeRunning
        ? "solving"
        : sincePacket >= STATION_OFFLINE_AFTER_MS
          ? "offline"
          : displayTime != null && displayTime > 0
            ? "finished"
            : displayInspection != null
              ? "inspection"
              : "idle";

    return {
        phase,
        displayTime,
        displayInspection,
        isRunning: isTimeRunning || isInspectionRunning,
    };
};

/**
 * A station whose attempt waits for a delegate (SPEC-017): the staff-only
 * `stationIncidents` event lists one per station until it's resolved
 */
export interface StationIncident {
    espId: number | null;
    deviceName: string;
    attemptId: string;
    /** When the attempt was entered, ISO 8601 */
    createdAt: string;
}

/** Sent when a station is retired or deleted, to take it off the board */
export interface StationRemoved {
    espId: number;
}

/** The stations without the one just retired or deleted */
export const withoutStation = (
    stations: Map<number, StationInfo>,
    espId: number
) => {
    if (!stations.has(espId)) return stations;
    const next = new Map(stations);
    next.delete(espId);
    return next;
};

export interface StationRoom {
    id: string;
    name: string;
    currentGroupIds: string[];
}

export interface StationRoomGroup {
    id: string;
    name: string;
    /** Round ids in progress in the room, e.g. ["333-r1"] */
    roundIds: string[];
    stations: StationInfo[];
}

export const OTHER_STATIONS_ID = "other";

/** A station a delegate pointed at a group of a round its room isn't running (SPEC-007) */
export const isOnAnotherRound = (station: StationInfo, roundIds: string[]) =>
    !!station.groupId && !roundIds.includes(station.groupId.split("-g")[0]);

const toRoundIds = (groupIds: string[]) => [
    ...new Set(groupIds.map((groupId) => groupId.split("-g")[0])),
];

// "Station 2" before "Station 10"
const byDeviceName = (a: StationInfo, b: StationInfo) =>
    a.deviceName.localeCompare(b.deviceName, undefined, { numeric: true }) ||
    a.espId - b.espId;

/**
 * Stations grouped by the room their device belongs to, in room order and by
 * device name within a room. Stations without a known room (a device deleted since
 * its last packet) go last, under "Other stations".
 */
export const groupStationsByRoom = (
    stations: StationInfo[],
    rooms: StationRoom[]
): StationRoomGroup[] => {
    const sorted = [...stations].sort(byDeviceName);
    const roomIds = new Set(rooms.map((room) => room.id));
    const groups: StationRoomGroup[] = rooms.map((room) => ({
        id: room.id,
        name: room.name,
        roundIds: toRoundIds(room.currentGroupIds),
        stations: sorted.filter((station) => station.roomId === room.id),
    }));
    const other = sorted.filter(
        (station) => !roomIds.has(station.roomId ?? "")
    );
    if (other.length)
        groups.push({
            id: OTHER_STATIONS_ID,
            name: "Other stations",
            roundIds: [],
            stations: other,
        });
    return groups.filter((group) => group.stations.length);
};
