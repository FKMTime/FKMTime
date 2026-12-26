import { getEventShortName } from 'src/events';

import { StaffActivityStatus, StaffRole } from '../generated/prisma/client';
import { localDate } from '../wcif-helpers';
import { GroupWork, WorkMismatch } from './attendanceWork';

export type StaffingRole = Exclude<StaffRole, 'COMPETITOR'>;

export interface AttendanceSummary {
  /** covered / expected × 100; null while nothing assigned has happened */
  attendancePct: number | null;
  /** Assigned slots the person did themselves: present or late */
  covered: number;
  /** Assigned slots in groups that happened */
  expected: number;
  /** Covered, but late; already counted in covered */
  late: number;
  /** Came, but someone else did the job */
  replaced: number;
  absent: number;
  /** Covered, but left before the group ended */
  leftEarly: number;
  /** Absent and not coming for the rest of the day; already counted in absent */
  noShows: number;
  /** Present or late without an assignment; outside the percentage */
  extraHelp: number;
}

export interface PersonAttendance {
  personId: string;
  personName: string;
  /** Every staffing role they had or helped with in groups that happened */
  roles: StaffingRole[];
  assigned: number;
  /** Present or late, so late is part of it */
  present: number;
  late: number;
  absent: number;
  replaced: number;
  leftEarly: number;
  noShow: number;
  extraHelp: number;
  attendancePct: number | null;
  /** Time spent judging, from the attempts entered; see groupWork */
  judgingMinutes: number;
  scramblingMinutes: number;
}

export interface RoundAttendance {
  roundId: string;
  roundName: string;
  expected: number;
  covered: number;
  attendancePct: number | null;
}

export interface CoveredShare {
  expected: number;
  covered: number;
  attendancePct: number | null;
}

export interface DayAttendance extends CoveredShare {
  /** "2026-11-14", the venue's local date */
  date: string;
  /** Only each room's first group that day */
  firstGroups: CoveredShare;
}

/** Someone who did more than their own assignments */
export interface Helper {
  personId: string;
  personName: string;
  /** Assigned slots they did for the person assigned */
  steppedIn: number;
  /** How many different people those slots were for */
  steppedInFor: number;
  /** Present without an assignment; a replacement usually counts here too */
  extraHelp: number;
}

export interface AttendanceStatisticsView {
  summary: AttendanceSummary;
  /** Only people with an assignment or extra help in a group that happened */
  persons: PersonAttendance[];
  /** Rounds with assigned staffing that happened, in schedule order */
  rounds: RoundAttendance[];
  /** Days with assigned staffing that happened, in order; scheduled groups only */
  days: DayAttendance[];
  /** Most stepped in first, then most extra help */
  helpers: Helper[];
  /** Attendance that disagrees with the attempts entered */
  mismatches: WorkMismatch[];
}

export interface AttendanceStatistics extends AttendanceStatisticsView {
  /** The same statistics for one role at a time, for roles that have any */
  byRole: Partial<Record<StaffingRole, AttendanceStatisticsView>>;
}

export interface StatisticsActivity {
  personId: string;
  person: { name: string };
  groupId: string;
  role: StaffRole;
  status: StaffActivityStatus;
  isAssigned: boolean;
  leftEarly: boolean;
  noShow: boolean;
  replacedById?: string | null;
  replacedBy?: { name: string } | null;
}

interface ScheduleActivity {
  activityCode: string;
  startTime: string;
  endTime?: string;
  childActivities?: ScheduleActivity[];
}

export interface ScheduleWcif {
  schedule?: {
    venues?: {
      timezone?: string;
      rooms?: { id?: number; name?: string; activities?: ScheduleActivity[] }[];
    }[];
  };
}

/** When and where a group was scheduled */
export interface GroupSlot {
  start: number;
  /** The start again when the schedule gives no end */
  end: number;
  /** The venue's local date */
  date: string;
  timeZone: string;
  room: string;
}

const STAFFING_ROLES: StaffingRole[] = [
  StaffRole.JUDGE,
  StaffRole.SCRAMBLER,
  StaffRole.RUNNER,
  StaffRole.DELEGATE,
  StaffRole.STAFF_OTHER,
];

const roundIdOf = (groupId: string) => groupId.split('-g')[0];

const isCovered = (status: StaffActivityStatus) =>
  status === StaffActivityStatus.PRESENT || status === StaffActivityStatus.LATE;

const percentage = (covered: number, expected: number) =>
  expected > 0 ? (covered / expected) * 100 : null;

/** "333-r2" → "3x3 - R2", like the competition statistics */
export const attendanceRoundName = (roundId: string) => {
  const [eventId, round] = roundId.split('-r');
  return `${getEventShortName(eventId) ?? eventId} - R${round}`;
};

/**
 * Rounds by the earliest start of the round in any room; rounds missing from
 * the schedule come last, by id
 */
export const scheduleOrder = (wcif: ScheduleWcif | null | undefined) => {
  const starts = new Map<string, number>();
  for (const venue of wcif?.schedule?.venues ?? []) {
    for (const room of venue.rooms ?? []) {
      for (const activity of room.activities ?? []) {
        const start = new Date(activity.startTime).getTime();
        const known = starts.get(activity.activityCode);
        if (known === undefined || start < known)
          starts.set(activity.activityCode, start);
      }
    }
  }
  return (a: string, b: string) => {
    const left = starts.get(a) ?? Infinity;
    const right = starts.get(b) ?? Infinity;
    return left === right ? a.localeCompare(b) : left - right;
  };
};

/**
 * Whether a group actually happened, so its assignments count.
 *
 * A group counts once a room started it (startedGroupIds, or currentGroupIds
 * for the one running now), or once anyone in it was recorded present or
 * late: a competitor's attempt marks them present in their group, and staff
 * scan in for the room's current groups. The second signal covers groups
 * started before startedGroupIds existed and groups the automatic group
 * change moved to, which only sets currentGroupIds. A round having results
 * is not enough: its later groups may not have run yet.
 */
export const happenedGroups = (
  rooms: { startedGroupIds: string[]; currentGroupIds: string[] }[],
  attendedGroupIds: string[],
) =>
  new Set([
    ...rooms.flatMap((room) => [
      ...room.startedGroupIds,
      ...room.currentGroupIds,
    ]),
    ...attendedGroupIds,
  ]);

/**
 * Each group's scheduled slot. A group listed in several rooms takes the
 * earliest; one missing from the schedule has none.
 */
export const groupSlots = (wcif: ScheduleWcif | null | undefined) => {
  const slots = new Map<string, GroupSlot>();
  (wcif?.schedule?.venues ?? []).forEach((venue, venueIndex) => {
    for (const room of venue.rooms ?? []) {
      const roomKey = `${venueIndex}/${room.id ?? room.name}`;
      for (const round of room.activities ?? []) {
        for (const group of round.childActivities ?? []) {
          const start = new Date(group.startTime).getTime();
          if (Number.isNaN(start)) continue;
          const known = slots.get(group.activityCode);
          if (known && known.start <= start) continue;
          const end = new Date(group.endTime ?? group.startTime).getTime();
          const timeZone = venue.timezone ?? 'UTC';
          slots.set(group.activityCode, {
            start,
            end: Number.isNaN(end) ? start : end,
            date: localDate(start, timeZone),
            timeZone,
            room: roomKey,
          });
        }
      }
    }
  });
  return slots;
};

const share = (expected: number, covered: number): CoveredShare => ({
  expected,
  covered,
  attendancePct: percentage(covered, expected),
});

/**
 * Attendance per day, and apart in each room's first group of the day, where
 * staff who arrive late show up as missing. Only groups that had assigned
 * staffing count, so a room's first group is its first staffed one.
 */
const buildDays = (
  assigned: StatisticsActivity[],
  slots: Map<string, GroupSlot>,
): DayAttendance[] => {
  const scheduled = assigned.flatMap((activity) => {
    const slot = slots.get(activity.groupId);
    return slot ? [{ activity, slot }] : [];
  });
  const firstStart = new Map<string, number>();
  for (const { slot } of scheduled) {
    const key = `${slot.date}|${slot.room}`;
    firstStart.set(key, Math.min(firstStart.get(key) ?? Infinity, slot.start));
  }
  const days = new Map<
    string,
    { expected: number; covered: number; first: [number, number] }
  >();
  for (const { activity, slot } of scheduled) {
    const day = days.get(slot.date) ?? {
      expected: 0,
      covered: 0,
      first: [0, 0],
    };
    days.set(slot.date, day);
    const covered = isCovered(activity.status) ? 1 : 0;
    day.expected++;
    day.covered += covered;
    if (firstStart.get(`${slot.date}|${slot.room}`) === slot.start) {
      day.first[0]++;
      day.first[1] += covered;
    }
  }
  return [...days.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([date, day]) => ({
      date,
      ...share(day.expected, day.covered),
      firstGroups: share(...day.first),
    }));
};

const emptySummary = (): AttendanceSummary => ({
  attendancePct: null,
  covered: 0,
  expected: 0,
  late: 0,
  replaced: 0,
  absent: 0,
  leftEarly: 0,
  noShows: 0,
  extraHelp: 0,
});

const buildView = (
  activities: StatisticsActivity[],
  compareRounds: (a: string, b: string) => number,
  slots: Map<string, GroupSlot>,
): AttendanceStatisticsView => {
  const summary = emptySummary();
  const persons = new Map<
    string,
    PersonAttendance & { roleSet: Set<StaffingRole> }
  >();
  const rounds = new Map<string, { expected: number; covered: number }>();
  const steppedIn = new Map<
    string,
    { personName: string; slots: number; for: Set<string> }
  >();

  for (const activity of activities) {
    const role = activity.role as StaffingRole;
    const person = persons.get(activity.personId) ?? {
      personId: activity.personId,
      personName: activity.person.name,
      roles: [],
      roleSet: new Set<StaffingRole>(),
      assigned: 0,
      present: 0,
      late: 0,
      absent: 0,
      replaced: 0,
      leftEarly: 0,
      noShow: 0,
      extraHelp: 0,
      attendancePct: null,
      judgingMinutes: 0,
      scramblingMinutes: 0,
    };
    persons.set(activity.personId, person);

    if (!activity.isAssigned) {
      // Unassigned rows are only ever help on top of the plan
      if (isCovered(activity.status)) {
        summary.extraHelp++;
        person.extraHelp++;
        person.roleSet.add(role);
      }
      continue;
    }

    person.roleSet.add(role);
    const roundId = roundIdOf(activity.groupId);
    const round = rounds.get(roundId) ?? { expected: 0, covered: 0 };
    rounds.set(roundId, round);

    summary.expected++;
    person.assigned++;
    round.expected++;
    if (isCovered(activity.status)) {
      summary.covered++;
      person.present++;
      round.covered++;
      if (activity.leftEarly) {
        summary.leftEarly++;
        person.leftEarly++;
      }
    }
    if (activity.status === StaffActivityStatus.LATE) {
      summary.late++;
      person.late++;
    }
    if (activity.status === StaffActivityStatus.REPLACED) {
      summary.replaced++;
      person.replaced++;
    }
    if (activity.replacedById && activity.replacedBy) {
      const replacement = steppedIn.get(activity.replacedById) ?? {
        personName: activity.replacedBy.name,
        slots: 0,
        for: new Set<string>(),
      };
      steppedIn.set(activity.replacedById, replacement);
      replacement.slots++;
      replacement.for.add(activity.personId);
    }
    if (activity.status === StaffActivityStatus.ABSENT) {
      summary.absent++;
      person.absent++;
      if (activity.noShow) {
        summary.noShows++;
        person.noShow++;
      }
    }
  }

  summary.attendancePct = percentage(summary.covered, summary.expected);
  const helperIds = new Set([
    ...steppedIn.keys(),
    ...[...persons.values()]
      .filter((person) => person.extraHelp > 0)
      .map((person) => person.personId),
  ]);
  const helpers = [...helperIds]
    .map((personId): Helper => {
      const replacement = steppedIn.get(personId);
      const person = persons.get(personId);
      return {
        personId,
        personName: replacement?.personName ?? person?.personName ?? '',
        steppedIn: replacement?.slots ?? 0,
        steppedInFor: replacement?.for.size ?? 0,
        extraHelp: person?.extraHelp ?? 0,
      };
    })
    .sort(
      (a, b) =>
        b.steppedIn - a.steppedIn ||
        b.extraHelp - a.extraHelp ||
        a.personName.localeCompare(b.personName),
    );
  return {
    summary,
    persons: [...persons.values()]
      .filter((person) => person.assigned > 0 || person.extraHelp > 0)
      .map(({ roleSet, ...person }) => ({
        ...person,
        roles: STAFFING_ROLES.filter((role) => roleSet.has(role)),
        attendancePct: percentage(person.present, person.assigned),
      }))
      .sort((a, b) => a.personName.localeCompare(b.personName)),
    rounds: [...rounds.entries()]
      .sort(([a], [b]) => compareRounds(a, b))
      .map(([roundId, round]) => ({
        roundId,
        roundName: attendanceRoundName(roundId),
        expected: round.expected,
        covered: round.covered,
        attendancePct: percentage(round.covered, round.expected),
      })),
    days: buildDays(
      activities.filter((activity) => activity.isAssigned),
      slots,
    ),
    helpers,
    mismatches: [],
  };
};

/** Adds what the attempts say, to one role's view or all of them */
const withWork = (
  view: AttendanceStatisticsView,
  work: GroupWork[],
  mismatches: WorkMismatch[],
  role?: StaffingRole,
): AttendanceStatisticsView => {
  const ms = new Map<string, { JUDGE: number; SCRAMBLER: number }>();
  for (const item of work) {
    const person = ms.get(item.personId) ?? { JUDGE: 0, SCRAMBLER: 0 };
    person[item.role] += item.ms;
    ms.set(item.personId, person);
  }
  return {
    ...view,
    persons: view.persons.map((person) => ({
      ...person,
      judgingMinutes: Math.round(
        (ms.get(person.personId)?.JUDGE ?? 0) / 60_000,
      ),
      scramblingMinutes: Math.round(
        (ms.get(person.personId)?.SCRAMBLER ?? 0) / 60_000,
      ),
    })),
    mismatches: role
      ? mismatches.filter((mismatch) => mismatch.role === role)
      : mismatches,
  };
};

/**
 * Staffing attendance over groups that happened. The percentage is covered
 * over assigned slots only; unassigned presence is extra help, counted apart
 * so it can't push anyone past 100%. Competing is not staffing.
 */
export const computeAttendanceStatistics = (
  activities: StatisticsActivity[],
  happened: Set<string>,
  wcif?: ScheduleWcif | null,
  work: { items: GroupWork[]; mismatches: WorkMismatch[] } = {
    items: [],
    mismatches: [],
  },
): AttendanceStatistics => {
  const compareRounds = scheduleOrder(wcif);
  const slots = groupSlots(wcif);
  const counted = activities.filter(
    (activity) =>
      activity.role !== StaffRole.COMPETITOR && happened.has(activity.groupId),
  );
  const byRole: AttendanceStatistics['byRole'] = {};
  for (const role of STAFFING_ROLES) {
    const ofRole = counted.filter((activity) => activity.role === role);
    if (ofRole.length > 0) {
      const view = buildView(ofRole, compareRounds, slots);
      if (view.persons.length > 0)
        byRole[role] = withWork(view, work.items, work.mismatches, role);
    }
  }
  return {
    ...withWork(
      buildView(counted, compareRounds, slots),
      work.items,
      work.mismatches,
    ),
    byRole,
  };
};
