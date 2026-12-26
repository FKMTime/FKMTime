import { Activity, Competition as WCIF } from "wcif-helpers";

import { activityCodeToName, getEventIdFromRoundId } from "./activities";
import { GroupProgress, isGroupDone } from "./rooms";
import { getRoundMeta, RoundMeta } from "./roundInfo";
import { getAdvancementText, shortRoundName } from "./utils";

export interface GroupSchedule {
    groupId: string;
    roundId: string;
    /** WCIF room the group is scheduled in */
    roomName: string;
    timezone: string;
    /** The number in the group's code; it runs across rooms */
    groupNumber: number;
    /** The round's groups in this room */
    groupCount: number;
    /** 1-based place among the round's groups in this room, by start time */
    position: number;
    startTime: string;
    endTime: string;
}

/** Where and when a group is scheduled, or undefined if it is not */
export const findGroupSchedule = (
    wcif: WCIF,
    groupId: string,
    roomName?: string
): GroupSchedule | undefined => {
    const roundId = groupId.split("-g")[0];
    for (const venue of wcif.schedule.venues) {
        for (const room of venue.rooms) {
            if (roomName && room.name !== roomName) continue;
            for (const round of room.activities) {
                if (round.activityCode !== roundId) continue;
                const groups = [...(round.childActivities ?? [])].sort(
                    (a, b) =>
                        new Date(a.startTime).getTime() -
                        new Date(b.startTime).getTime()
                );
                const index = groups.findIndex(
                    (group) => group.activityCode === groupId
                );
                if (index === -1) continue;
                return {
                    groupId,
                    roundId,
                    roomName: room.name,
                    timezone: venue.timezone,
                    groupNumber: Number(groupId.split("-g")[1]) || index + 1,
                    groupCount: groups.length,
                    position: index + 1,
                    startTime: groups[index].startTime,
                    endTime: groups[index].endTime,
                };
            }
        }
    }
    return undefined;
};

export const isLastGroupInRoom = (schedule: GroupSchedule) =>
    schedule.position === schedule.groupCount;

/**
 * "Group 3 · 2 of 4 here". Group numbers run across rooms (one room has
 * groups 1, 3, 5, the other 2, 4), so the code's number alone can't say how
 * far the room is through the round.
 */
export const getGroupPlaceLabel = (schedule: GroupSchedule) =>
    schedule.groupCount === 1
        ? `Group ${schedule.groupNumber} · the only one here`
        : `Group ${schedule.groupNumber} · ${schedule.position} of ${schedule.groupCount} here`;

/**
 * Minutes behind (positive) or ahead of (negative) schedule. Behind once the
 * group runs past its scheduled end, ahead while it runs before its
 * scheduled start, otherwise 0.
 */
export const getScheduleOffsetMinutes = (
    startTime: string,
    endTime: string,
    now = new Date()
) => {
    const start = new Date(startTime).getTime();
    const end = new Date(endTime).getTime();
    const current = now.getTime();
    if (current > end) return Math.ceil((current - end) / 60_000);
    if (current < start) return -Math.ceil((start - current) / 60_000);
    return 0;
};

export interface NextActivity {
    name: string;
    startTime: string;
    endTime: string;
}

/**
 * The first group (or break) in the room that starts once the given time has
 * passed. Rounds count by their groups, so a room halfway through a round
 * shows its next group rather than the next round.
 */
export const getNextActivityInRoom = (
    wcif: WCIF,
    roomName: string,
    afterTime: string
): NextActivity | undefined => {
    const after = new Date(afterTime).getTime();
    const candidates: Activity[] = wcif.schedule.venues
        .flatMap((venue) => venue.rooms)
        .filter((room) => room.name === roomName)
        .flatMap((room) => room.activities)
        .flatMap((activity) =>
            activity.childActivities?.length
                ? activity.childActivities
                : [activity]
        )
        .filter((activity) => new Date(activity.startTime).getTime() >= after)
        .sort(
            (a, b) =>
                new Date(a.startTime).getTime() -
                new Date(b.startTime).getTime()
        );
    const next = candidates[0];
    if (!next) return undefined;
    return {
        name: next.activityCode.startsWith("other-")
            ? next.name
            : activityCodeToName(next.activityCode).replace(/, /g, " · "),
        startTime: next.startTime,
        endTime: next.endTime,
    };
};

/** "10:30–12:00" in the venue's timezone */
export const formatTimeRange = (
    startTime: string,
    endTime: string,
    timezone?: string
) => {
    const format = new Intl.DateTimeFormat("en-GB", {
        hour: "2-digit",
        minute: "2-digit",
        timeZone: timezone,
    });
    return `${format.format(new Date(startTime))}–${format.format(new Date(endTime))}`;
};

/** "10:30" in the venue's timezone, or "Sun 10:30" when it isn't today */
export const formatStartTime = (
    startTime: string,
    timezone?: string,
    now = new Date()
) => {
    const day = new Intl.DateTimeFormat("en-CA", { timeZone: timezone });
    const start = new Date(startTime);
    return new Intl.DateTimeFormat("en-GB", {
        ...(day.format(start) !== day.format(now) && { weekday: "short" }),
        hour: "2-digit",
        minute: "2-digit",
        timeZone: timezone,
    }).format(start);
};

/** "45 min", "1 h", "1 h 5 min" */
const formatMinutes = (minutes: number) => {
    if (minutes < 60) return `${minutes} min`;
    const hours = Math.floor(minutes / 60);
    const rest = minutes % 60;
    return rest ? `${hours} h ${rest} min` : `${hours} h`;
};

/** Before this, a group that hasn't started shows its start time instead */
const UPCOMING_THRESHOLD_MINUTES = 15;

/**
 * Below this share of a group's attempts, the pace measured so far is too
 * noisy to go by (stations are still filling up), so the estimate assumes
 * the pace the schedule planned
 */
const MEASURED_PACE_FROM = 0.25;

/** An estimate this close to the scheduled end is on time, so it doesn't flicker */
const ON_TIME_TOLERANCE_MINUTES = 3;

export interface ScheduleStatus {
    label: string;
    tone: "warning" | "neutral" | "success";
}

const formatClock = (time: Date | string, timezone?: string) =>
    new Intl.DateTimeFormat("en-GB", {
        hour: "2-digit",
        minute: "2-digit",
        timeZone: timezone,
    }).format(new Date(time));

/**
 * "12 min behind", "5 min ahead" or "On time"; an estimate reads "~12 min
 * behind" and is on time within a few minutes either way
 */
const describeOffset = (offset: number, isEstimate = false): ScheduleStatus => {
    if (isEstimate && Math.abs(offset) <= ON_TIME_TOLERANCE_MINUTES)
        return { label: "On time", tone: "success" };
    const about = isEstimate ? "~" : "";
    if (offset > 0)
        return {
            label: `${about}${formatMinutes(offset)} behind`,
            tone: "warning",
        };
    if (offset < 0)
        return {
            label: `${about}${formatMinutes(-offset)} ahead`,
            tone: "neutral",
        };
    return { label: "On time", tone: "success" };
};

/**
 * "12 min behind", "5 min ahead", "On time", or "Starts 09:00" while the
 * group's scheduled start is still more than 15 minutes away.
 */
export const getScheduleStatus = (
    startTime: string,
    endTime: string,
    timezone?: string,
    now = new Date(),
    /** A group already running is ahead, never "Starts …" */
    isRunning = false
): ScheduleStatus => {
    const minutesToStart =
        (new Date(startTime).getTime() - now.getTime()) / 60_000;
    if (!isRunning && minutesToStart > UPCOMING_THRESHOLD_MINUTES) {
        return {
            label: `Starts ${formatClock(startTime, timezone)}`,
            tone: "neutral",
        };
    }
    return describeOffset(getScheduleOffsetMinutes(startTime, endTime, now));
};

const isH2hRound = (roundId: string, wcif: WCIF) =>
    wcif.events
        .flatMap((event) => event.rounds)
        .find((round) => round.id === roundId)?.format === "h";

/**
 * When a running group will likely finish, from the attempts it has left:
 * at the pace the schedule planned until a quarter of them are in, then at
 * the pace measured since its first attempt. A finished group finishes now.
 *
 * Undefined when the attempts can't tell: a head-to-head round (nobody
 * knows how many attempts its matches take), and a group left waiting only
 * for competitors who haven't started, as they may never come.
 */
export const estimateGroupEnd = (
    schedule: Pick<GroupSchedule, "roundId" | "startTime" | "endTime">,
    progress: GroupProgress | undefined,
    wcif: WCIF,
    now = new Date()
): Date | undefined => {
    if (!progress || isH2hRound(schedule.roundId, wcif)) return undefined;
    if (isGroupDone(progress)) return now;
    if (progress.wait?.state === "waitingForCompetitors") return undefined;
    const { entered, expected } = progress;
    if (expected <= 0) return undefined;
    const firstAttemptAt = progress.firstAttemptAt
        ? new Date(progress.firstAttemptAt).getTime()
        : null;
    const elapsed =
        firstAttemptAt === null ? 0 : now.getTime() - firstAttemptAt;
    const plannedMsPerAttempt =
        (new Date(schedule.endTime).getTime() -
            new Date(schedule.startTime).getTime()) /
        expected;
    const msPerAttempt =
        entered / expected >= MEASURED_PACE_FROM && elapsed > 0
            ? elapsed / entered
            : plannedMsPerAttempt;
    return new Date(
        now.getTime() + Math.max(expected - entered, 0) * msPerAttempt
    );
};

/** "Finishing about 10:45" while a group is still running, else null */
export const getFinishingLabel = (
    estimatedEnd: Date | undefined,
    now: Date,
    timezone?: string
) =>
    estimatedEnd && estimatedEnd.getTime() > now.getTime()
        ? `Finishing about ${formatClock(estimatedEnd, timezone)}`
        : null;

/**
 * Where a room stands against the schedule.
 *
 * A running room is judged by its group furthest behind and never shows
 * "Starts …". A group's offset is estimated from the attempts it has left
 * (see estimateGroupEnd); without an estimate it is the clock against the
 * scheduled slot.
 *
 * An empty room is judged by the group it starts next: behind by as long as
 * that group is late to start.
 *
 * Null when neither is in the schedule.
 */
export const getRoomScheduleStatus = (
    wcif: WCIF,
    roomName: string,
    currentGroupIds: string[],
    nextGroupIds: string[],
    now = new Date(),
    getProgress: (groupId: string) => GroupProgress | undefined = () =>
        undefined
): ScheduleStatus | null => {
    const isRunning = currentGroupIds.length > 0;
    const schedules = (isRunning ? currentGroupIds : nextGroupIds.slice(0, 1))
        .map((groupId) => findGroupSchedule(wcif, groupId, roomName))
        .filter((schedule) => schedule !== undefined);
    if (schedules.length === 0) return null;

    if (!isRunning) {
        const next = schedules[0];
        const lateBy = Math.ceil(
            (now.getTime() - new Date(next.startTime).getTime()) / 60_000
        );
        if (lateBy > 0) return describeOffset(lateBy);
        return getScheduleStatus(
            next.startTime,
            next.endTime,
            next.timezone,
            now
        );
    }

    const offsets = schedules.map((schedule) => {
        const estimatedEnd = estimateGroupEnd(
            schedule,
            getProgress(schedule.groupId),
            wcif,
            now
        );
        if (!estimatedEnd)
            return {
                offset: getScheduleOffsetMinutes(
                    schedule.startTime,
                    schedule.endTime,
                    now
                ),
                isEstimate: false,
            };
        return {
            offset: Math.round(
                (estimatedEnd.getTime() -
                    new Date(schedule.endTime).getTime()) /
                    60_000
            ),
            isEstimate: true,
        };
    });
    const furthestBehind = offsets.reduce((a, b) =>
        b.offset > a.offset ? b : a
    );
    return describeOffset(furthestBehind.offset, furthestBehind.isEstimate);
};

/**
 * "Start group 3", the next round's name when the round changes, or "Start
 * next groups" when the room moves to several at once
 */
export const getStartLabel = (currentGroupIds: string[], next: string[]) => {
    const nextGroupId = next[0];
    if (!nextGroupId) return null;
    if (next.length > 1) return "Start next groups";
    const nextRoundId = nextGroupId.split("-g")[0];
    const groupNumber = nextGroupId.split("-g")[1];
    const isSameRound = currentGroupIds.some((id) =>
        id.startsWith(`${nextRoundId}-g`)
    );
    if (isSameRound) return `Start group ${groupNumber}`;
    return `Start ${shortRoundName(nextRoundId)} · Group ${groupNumber}`;
};

export interface ScheduleRoom {
    /** "venueId:roomId", the value of the room switch */
    key: string;
    venueId: number;
    roomId: number;
    /** Room name, prefixed with the venue when there are several */
    label: string;
    timezone: string;
}

/** Every room in the schedule, in WCIF order */
export const getScheduleRooms = (wcif: WCIF): ScheduleRoom[] => {
    const { venues } = wcif.schedule;
    return venues.flatMap((venue) =>
        venue.rooms.map((room) => ({
            key: `${venue.id}:${room.id}`,
            venueId: venue.id,
            roomId: room.id,
            label:
                venues.length > 1 ? `${venue.name} · ${room.name}` : room.name,
            timezone: venue.timezone,
        }))
    );
};

/**
 * Rooms in the order the schedule lists them, so they keep their places
 * however the backend returns them. Rooms the schedule doesn't name go last,
 * by name.
 */
export const sortRoomsBySchedule = <T extends { name: string }>(
    rooms: T[],
    wcif: WCIF
): T[] => {
    const order = wcif.schedule.venues.flatMap((venue) =>
        venue.rooms.map((room) => room.name)
    );
    const position = (room: T) => {
        const index = order.indexOf(room.name);
        return index === -1 ? order.length : index;
    };
    return [...rooms].sort(
        (a, b) => position(a) - position(b) || a.name.localeCompare(b.name)
    );
};

/** Competition days as "YYYY-MM-DD", from the WCIF start date */
export const getCompetitionDays = (startDate: string, numberOfDays: number) => {
    const [year, month, day] = startDate.split("-").map(Number);
    return Array.from({ length: numberOfDays }, (_, index) =>
        new Date(Date.UTC(year, month - 1, day + index))
            .toISOString()
            .slice(0, 10)
    );
};

/** Today when the competition runs, otherwise its first day */
export const getDefaultCompetitionDay = (
    days: string[],
    today = new Date()
) => {
    const pad = (value: number) => String(value).padStart(2, "0");
    const todayKey = `${today.getFullYear()}-${pad(today.getMonth() + 1)}-${pad(today.getDate())}`;
    return days.includes(todayKey) ? todayKey : days[0];
};

/** "Sat 18 Apr" */
export const formatCompetitionDay = (day: string) =>
    new Intl.DateTimeFormat("en-GB", {
        weekday: "short",
        day: "numeric",
        month: "short",
        timeZone: "UTC",
    }).format(new Date(`${day}T12:00:00Z`));

/**
 * The moment to ask the backend about a day. It compares calendar days in its
 * own timezone, so noon UTC lands on the right day wherever it runs.
 */
export const competitionDayToQueryDate = (day: string) =>
    new Date(`${day}T12:00:00Z`);

/** "10:32–11:48", "Started 10:32", or null before the first device attempt */
export const formatRealTime = (
    realStartTime?: Date | string | null,
    realEndTime?: Date | string | null,
    timezone?: string
) => {
    if (!realStartTime) return null;
    const start = new Date(realStartTime).toISOString();
    if (realEndTime)
        return formatTimeRange(
            start,
            new Date(realEndTime).toISOString(),
            timezone
        );
    const time = new Intl.DateTimeFormat("en-GB", {
        hour: "2-digit",
        minute: "2-digit",
        timeZone: timezone,
    }).format(new Date(start));
    return `Started ${time}`;
};

export interface ScheduleRoundDetails extends RoundMeta {
    /** "Top 16", "Top 75%", "Dual Round", or undefined for a final */
    proceeds?: string;
}

/** Format, limits and advancement of a round; null for breaks and other activities */
export const getScheduleRoundDetails = (
    activityCode: string,
    wcif: WCIF
): ScheduleRoundDetails | null => {
    if (activityCode.startsWith("other")) return null;
    const meta = getRoundMeta(activityCode, wcif);
    if (!meta) return null;
    const event = wcif.events.find(
        (e) => e.id === getEventIdFromRoundId(activityCode)
    );
    return {
        ...meta,
        proceeds: getAdvancementText(activityCode, event) ?? undefined,
    };
};
