import { Competition as WCIF } from "wcif-helpers";

import {
    AttendanceStatistics,
    MissedAssignments,
    Person,
    Room,
    StaffActivity,
    StaffActivityStatus,
} from "./interfaces";
import { venueDay } from "./personSchedule";
import { queryFamily } from "./queryCache";
import { backendQuery, backendRequest } from "./request";
import { findGroupSchedule } from "./schedule";

export const getRoundStaffing = async (
    roundId: string
): Promise<{ hasAssignedRunners: boolean }> => {
    const response = await backendRequest(
        `attendance/round/${roundId}/staffing`,
        "GET",
        true
    );
    return await response.json();
};

/** Whether a round has runners assigned, so the runner card shows */
export const roundStaffingQuery = queryFamily((roundId) =>
    backendQuery<{ hasAssignedRunners: boolean }>(
        `attendance/round/${roundId}/staffing`
    )
);

/** The group Attendance opens automatically, after filtering by scope. */
export const getAutoSelectedGroup = (rooms: Room[]) => {
    const running = rooms.filter((room) => room.currentGroupIds.length === 1);
    return running.length === 1 ? running[0].currentGroupIds[0] : undefined;
};

/** Which groups the user takes attendance for (SPEC-016) */
export interface AttendanceScope {
    allRooms: boolean;
    rooms: { id: string; name: string }[];
    groupIds: string[];
}

export const attendanceScopeQuery =
    backendQuery<AttendanceScope>("attendance/scope");

/** Everyone assigned to a group, with their attendance */
export const groupAttendanceQuery = queryFamily((groupId) =>
    backendQuery<StaffActivity[]>(`attendance/group/${groupId}`)
);

/** Whether a room runs the group now, ran it already, or hasn't yet */
export type GroupPhase = "ahead" | "running" | "over";

export const getGroupPhase = (groupId: string, rooms: Room[]): GroupPhase => {
    if (rooms.some((room) => room.currentGroupIds.includes(groupId)))
        return "running";
    return rooms.some((room) => room.startedGroupIds?.includes(groupId))
        ? "over"
        : "ahead";
};

/** The jobs a replacement can be found for (SPEC-024) */
export type ReplacementRole = "SCRAMBLER" | "JUDGE";

/** Someone free to do the job in a group */
export interface Replacement {
    person: Pick<Person, "id" | "name"> & {
        avatarUrl: string | null;
        registrantId: number | null;
    };
    /** Scramblers only, in the group's event */
    personalBest: { type: "single" | "average"; value: number } | null;
    /** Only when they compete right after the group */
    competesAt: string | null;
    /** Null for a group on a later day */
    seenToday: boolean | null;
}

/** In the order to show them */
export interface Replacements {
    recommended: Replacement[];
    experienced: Replacement[];
    others: Replacement[];
}

const replacementsByPath = queryFamily((path) =>
    backendQuery<Replacements>(path)
);

/** Who is free to scramble or judge in a group (SPEC-024) */
export const replacementsQuery = (groupId: string, role: ReplacementRole) =>
    replacementsByPath(`attendance/group/${groupId}/replacements?role=${role}`);

/**
 * Whoever a new replacement should cover for: the first person assigned who
 * is absent without cover, those marked as not coming first. Before the
 * group starts everyone is absent, so only not coming counts.
 */
export const firstNeedingCover = (
    activities: StaffActivity[],
    phase: GroupPhase
) => {
    const uncovered = activities.filter(
        (activity) =>
            activity.isAssigned &&
            activity.status === StaffActivityStatus.ABSENT &&
            !activity.replacedById
    );
    return (
        uncovered.find((activity) => activity.noShow) ??
        (phase === "running" ? uncovered[0] : undefined)
    );
};

export const getAttendanceByGroupId = async (groupId: string) => {
    const response = await backendRequest(
        `attendance/group/${groupId}`,
        "GET",
        true
    );
    return await response.json();
};

/** A person's staffing assignments and attendance */
export const personStaffActivitiesQuery = queryFamily((id) =>
    backendQuery<StaffActivity[]>(`attendance/person/${id}`)
);

export const getStaffActivitiesByPersonId = async (id: string) => {
    const response = await backendRequest(
        `attendance/person/${id}`,
        "GET",
        true
    );
    return await response.json();
};

export const markAsPresent = async (id: string) => {
    const response = await backendRequest(
        `attendance/present/${id}`,
        "POST",
        true
    );
    return response.status;
};

export const markAsAbsent = async (id: string) => {
    const response = await backendRequest(
        `attendance/absent/${id}`,
        "POST",
        true
    );
    return response.status;
};

export const markAsLate = async (id: string) => {
    const response = await backendRequest(
        `attendance/late/${id}`,
        "POST",
        true
    );
    return response.status;
};

/**
 * Someone else did the job, whether or not the person was here. In a group
 * still ahead the replacement is `expected`, not present yet.
 */
export const markAsReplaced = async (
    id: string,
    wasPresent: boolean,
    replacedById?: string,
    expected?: boolean
) => {
    const response = await backendRequest(
        `attendance/replaced/${id}`,
        "POST",
        true,
        { wasPresent, replacedById, expected }
    );
    return response.status;
};

export const setLeftEarly = async (id: string, leftEarly: boolean) => {
    const response = await backendRequest(
        `attendance/left-early/${id}`,
        "PUT",
        true,
        { leftEarly }
    );
    return response.status;
};

/**
 * Tags the person as not coming to these groups: their absent staffing, or
 * with `competitor` their absent competitor rows
 */
export const setNoShow = async (
    personId: string,
    groupIds: string[],
    noShow: boolean,
    competitor = false
) => {
    const response = await backendRequest("attendance/no-show", "POST", true, {
        personId,
        groupIds,
        noShow,
        ...(competitor && { role: "COMPETITOR" }),
    });
    return response.status;
};

export type AttendanceState = Pick<
    StaffActivity,
    "status" | "leftEarly" | "noShow" | "replacedById"
>;

export const attendanceState = (activity: StaffActivity): AttendanceState => ({
    status: activity.status,
    leftEarly: activity.leftEarly,
    noShow: activity.noShow,
    replacedById: activity.replacedById ?? null,
});

/** Puts a row back as it was, for undo */
export const restoreAttendance = async (id: string, state: AttendanceState) => {
    const response = await backendRequest(
        `attendance/restore/${id}`,
        "PUT",
        true,
        state
    );
    return response.status;
};

/**
 * Groups a person is not coming to if they are out for the rest of `day`:
 * their staffing that day in groups that haven't ended. Only absent rows get
 * tagged, so groups they were at can be included.
 */
export const noShowGroupIds = (
    wcif: WCIF,
    staffActivities: StaffActivity[],
    day: string,
    now = new Date()
) => {
    const groupIds = staffActivities
        .filter((activity) => activity.role !== "COMPETITOR")
        .filter((activity) => {
            const schedule = findGroupSchedule(wcif, activity.groupId);
            return (
                schedule &&
                venueDay(schedule.startTime, schedule.timezone) === day &&
                new Date(schedule.endTime) > now
            );
        })
        .map((activity) => activity.groupId);
    return [...new Set(groupIds)];
};

/** Venue day a group is scheduled on, or undefined if it isn't */
export const groupDay = (wcif: WCIF, groupId: string) => {
    const schedule = findGroupSchedule(wcif, groupId);
    return schedule && venueDay(schedule.startTime, schedule.timezone);
};

export const attendanceStatisticsQuery = backendQuery<AttendanceStatistics>(
    "attendance/statistics"
);

export const mostMissedAssignmentsQuery =
    backendQuery<MissedAssignments[]>("attendance/missed");

export const prettyStaffActivityStatus = (status: StaffActivityStatus) => {
    switch (status) {
        case StaffActivityStatus.PRESENT:
            return "Present";
        case StaffActivityStatus.ABSENT:
            return "Absent";
        case StaffActivityStatus.LATE:
            return "Late";
        case StaffActivityStatus.REPLACED:
            return "Replaced";
        default:
            return "Unknown";
    }
};

export const updateComment = async (id: string, comment: string) => {
    const response = await backendRequest(
        `attendance/comment/${id}`,
        "PUT",
        true,
        { comment }
    );
    return response.status;
};

export const addUnassignedPerson = async (
    groupId: string,
    personId: string,
    role: string,
    expected?: boolean
) => {
    const response = await backendRequest(
        `attendance/unassigned/${groupId}`,
        "POST",
        true,
        { personId, role, expected }
    );
    const message: string | undefined = response.ok
        ? undefined
        : (await response.json()).message;
    return { status: response.status, message };
};
