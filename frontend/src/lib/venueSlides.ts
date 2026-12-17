import { Activity, Competition as WCIF } from "wcif-helpers";

import { activityCodeToName } from "./activities";
import { Room } from "./interfaces";
import { Query, QueryError, queryFamily } from "./queryCache";
import { BACKEND_ORIGIN, backendQuery } from "./request";
import { getScheduleOffsetMinutes } from "./schedule";
import { SCREEN_TOKEN_KEY } from "./screens";

/** The slides added with the venue screens (SPEC-022) beyond results and live solving */

const byStart = (a: Activity, b: Activity) =>
    new Date(a.startTime).getTime() - new Date(b.startTime).getTime();

const wcifRooms = (wcif: WCIF) =>
    wcif.schedule.venues.flatMap((venue) =>
        venue.rooms.map((room) => ({ room, timezone: venue.timezone }))
    );

/** Every group the room has on the schedule, earliest first */
const roomGroups = (wcif: WCIF, roomName: string) =>
    wcifRooms(wcif)
        .filter(({ room }) => room.name === roomName)
        .flatMap(({ room }) => room.activities)
        .filter((activity) => !activity.activityCode.startsWith("other-"))
        .flatMap((activity) => activity.childActivities ?? [])
        .sort(byStart);

export interface NextGroup {
    groupId: string;
    startTime: string;
    /** The scheduled start moved by how far the room runs behind or ahead */
    estimatedStart: string;
}

export interface RoomNowNext {
    room: Room;
    /** The groups running now */
    current: string[];
    next: NextGroup | null;
}

/**
 * What a room runs now and the group after it. The next group's start is
 * the schedule's, moved by how far behind or ahead the group running now
 * is; with nothing running, the room's next group that hasn't ended yet.
 */
export const roomNowNext = (wcif: WCIF, room: Room, now: Date): RoomNowNext => {
    const groups = roomGroups(wcif, room.name);
    const running = groups.filter((group) =>
        room.currentGroupIds.includes(group.activityCode)
    );
    const last = running[running.length - 1];
    const lastIndex = last ? groups.indexOf(last) : -1;
    const next = last
        ? groups
              .slice(lastIndex + 1)
              .find((g) => !room.currentGroupIds.includes(g.activityCode))
        : groups.find((g) => new Date(g.endTime) > now);
    const offsetMinutes = last
        ? getScheduleOffsetMinutes(last.startTime, last.endTime, now)
        : 0;
    return {
        room,
        current: room.currentGroupIds,
        next: next
            ? {
                  groupId: next.activityCode,
                  startTime: next.startTime,
                  estimatedStart: new Date(
                      new Date(next.startTime).getTime() +
                          offsetMinutes * 60_000
                  ).toISOString(),
              }
            : null,
    };
};

export interface ScheduleItem {
    id: string;
    name: string;
    roomName: string;
    roomColor: string;
    startTime: string;
    endTime: string;
    timezone: string;
    /** Running now: a room runs one of its groups, or a break is on */
    isRunning: boolean;
}

const dayIn = (date: Date | string, timezone: string) =>
    new Intl.DateTimeFormat("en-CA", { timeZone: timezone }).format(
        new Date(date)
    );

/**
 * The rest of today's schedule in the given rooms (by name), or in every
 * room: rounds and breaks that haven't ended, earliest first
 */
export const restOfToday = (
    wcif: WCIF,
    rooms: Room[],
    now: Date,
    roomNames: string[] | null = null
): ScheduleItem[] =>
    wcifRooms(wcif)
        .filter(({ room }) => !roomNames || roomNames.includes(room.name))
        .flatMap(({ room, timezone }) => {
            const live = rooms.find((r) => r.name === room.name);
            return room.activities
                .filter(
                    (activity) =>
                        dayIn(activity.startTime, timezone) ===
                            dayIn(now, timezone) &&
                        new Date(activity.endTime) > now
                )
                .map((activity) => {
                    const isOther = activity.activityCode.startsWith("other-");
                    const isRunning = isOther
                        ? new Date(activity.startTime) <= now
                        : (live?.currentGroupIds ?? []).some(
                              (groupId) =>
                                  groupId.split("-g")[0] ===
                                  activity.activityCode
                          );
                    return {
                        id: `${room.id}-${activity.id}`,
                        name: isOther
                            ? activity.name
                            : activityCodeToName(activity.activityCode),
                        roomName: room.name,
                        roomColor: room.color,
                        startTime: activity.startTime,
                        endTime: activity.endTime,
                        timezone,
                        isRunning,
                    };
                });
        })
        .sort(
            (a, b) =>
                new Date(a.startTime).getTime() -
                new Date(b.startTime).getTime()
        );

export type VolunteerRole = "judges" | "scramblers" | "runners";

export const VOLUNTEER_ROLE_LABELS: Record<VolunteerRole, string> = {
    judges: "Judges",
    scramblers: "Scramblers",
    runners: "Runners",
};

export interface MissingInGroup {
    roomId: string;
    roomName: string;
    roomColor: string;
    groupId: string;
    roles: {
        role: VolunteerRole;
        total: number;
        missing: { name: string; station: string | null }[];
    }[];
}

/** What a paired screen asks for with its own token, not a sign-in */
const fetchAsScreen = async <T>(path: string): Promise<T> => {
    const headers = new Headers();
    const token = localStorage.getItem(SCREEN_TOKEN_KEY);
    if (token) headers.append("X-Screen-Token", token);
    const response = await fetch(`${BACKEND_ORIGIN}${path}`, { headers });
    if (!response.ok) throw new QueryError(response.status);
    return await response.json();
};

/** GET /screen/missing-volunteers */
export const missingVolunteersQuery: Query<{ groups: MissingInGroup[] }> = {
    key: "screen/missing-volunteers",
    fetch: () => fetchAsScreen("/screen/missing-volunteers"),
};

/**
 * GET /screens/:id/missing-volunteers: the same slide for a screen's live
 * view in the panel, with the organiser's sign-in
 */
export const screenMissingVolunteersQuery = queryFamily((screenId) =>
    backendQuery<{ groups: MissingInGroup[] }>(
        `screens/${screenId}/missing-volunteers`
    )
);

/** GET /screen/waiting-area: the line under a "starting soon" card */
export const waitingAreaQuery: Query<{ text: string }> = {
    key: "screen/waiting-area",
    fetch: () => fetchAsScreen("/screen/waiting-area"),
};

/** How many of the groups' volunteers are missing */
export const missingCount = (groups: MissingInGroup[] | undefined) =>
    (groups ?? []).reduce(
        (sum, group) =>
            sum + group.roles.reduce((n, role) => n + role.missing.length, 0),
        0
    );
