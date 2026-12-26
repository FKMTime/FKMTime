import { countsInItsGroup } from '../competition/groupChange';
import { StaffActivityStatus, StaffRole } from '../generated/prisma/client';
import { localDate } from '../wcif-helpers';
import { GroupSlot } from './attendanceStatistics';

/** The jobs a replacement can be found for (SPEC-024) */
export const REPLACEMENT_ROLES = [
  StaffRole.SCRAMBLER,
  StaffRole.JUDGE,
] as const;
export type ReplacementRole = (typeof REPLACEMENT_ROLES)[number];

export const isReplacementRole = (role: unknown): role is ReplacementRole =>
  REPLACEMENT_ROLES.some((known) => known === role);

/** Competing this soon after the group, someone may want to warm up instead */
export const COMPETES_SOON_MS = 15 * 60 * 1000;

const MAX_RECOMMENDED = 3;

/** What the rooms and the schedule say about when groups run */
export interface GroupTimes {
  slots: Map<string, GroupSlot>;
  /** In a room's current groups */
  running: Set<string>;
  /** Started by a room at some point, running or not */
  started: Set<string>;
  now: number;
}

const isOver = (groupId: string, times: GroupTimes) =>
  times.started.has(groupId) && !times.running.has(groupId);

/**
 * Whether the group is the one its room starts next and was due by now. The
 * ones after it in the room's queue can't start before it does.
 */
const isAboutToStart = (groupId: string, times: GroupTimes) => {
  const slot = times.slots.get(groupId);
  if (!slot || slot.start > times.now || times.started.has(groupId)) {
    return false;
  }
  let lastStarted = -Infinity;
  let next = Infinity;
  const inRoom = [...times.slots].filter(
    ([, other]) => other.room === slot.room,
  );
  for (const [id, { start }] of inRoom) {
    if (times.started.has(id) || times.running.has(id)) {
      lastStarted = Math.max(lastStarted, start);
    }
  }
  for (const [id, { start }] of inRoom) {
    // One skipped earlier in the day isn't what the room waits for
    if (
      !times.started.has(id) &&
      !times.running.has(id) &&
      start >= lastStarted
    ) {
      next = Math.min(next, start);
    }
  }
  return slot.start === next;
};

/**
 * Whether nobody can be in both groups. Running ones clash whatever the
 * schedule says; planned times count only while one hasn't started.
 */
export const groupsClash = (
  groupId: string,
  otherId: string,
  times: GroupTimes,
) => {
  if (groupId === otherId) return false;
  if (isOver(groupId, times) || isOver(otherId, times)) return false;
  if (times.running.has(groupId) && times.running.has(otherId)) return true;
  const slot = times.slots.get(groupId);
  const other = times.slots.get(otherId);
  if (!slot || !other) return false;
  if (slot.start < other.end && other.start < slot.end) return true;
  // Running past its end, it runs into what another room is about to start.
  // Its own room waits for it, and the rest of the day is as late as it is.
  return (
    times.running.has(groupId) &&
    times.now > slot.end &&
    slot.room !== other.room &&
    other.start >= slot.end &&
    isAboutToStart(otherId, times)
  );
};

/** When the other group starts, if that is right after this one */
export const startsSoonAfter = (
  groupId: string,
  otherId: string,
  times: GroupTimes,
): number | null => {
  const slot = times.slots.get(groupId);
  const other = times.slots.get(otherId);
  if (!slot || !other || groupId === otherId || isOver(otherId, times)) {
    return null;
  }
  return other.start >= slot.end && other.start <= slot.end + COMPETES_SOON_MS
    ? other.start
    : null;
};

export interface ReplacementPerson {
  id: string;
  name: string;
  avatarUrl: string | null;
  registrantId: number | null;
  wcaId: string | null;
}

/** An attendance row, of any group and role */
export interface ReplacementRow {
  personId: string;
  groupId: string;
  role: StaffRole;
  status: StaffActivityStatus;
  isAssigned: boolean;
  noShow: boolean;
  replacedById: string | null;
}

export interface ReplacementPersonalBest {
  type: 'single' | 'average';
  value: number;
}

export interface ReplacementsInput {
  groupId: string;
  role: ReplacementRole;
  times: GroupTimes;
  /** For a group missing from the schedule */
  timeZone: string;
  persons: ReplacementPerson[];
  rows: ReplacementRow[];
  /** Whether a competitor of the group has no attempts left in it */
  isDone: (personId: string, groupId: string) => boolean;
  /** Did the job in attempts here or at an earlier FKMTime competition */
  didTheJob: Set<string>;
  /** Seen on the group's day by anything but attendance */
  seen: Set<string>;
  /** WCA delegates and organizers: free, but maybe needed elsewhere */
  neededElsewhere: Set<string>;
  /** By person, in the group's event; empty for judges */
  personalBests: Map<string, ReplacementPersonalBest>;
}

export interface Replacement {
  person: Pick<ReplacementPerson, 'id' | 'name' | 'avatarUrl' | 'registrantId'>;
  personalBest: ReplacementPersonalBest | null;
  /** Only when it is right after the group */
  competesAt: string | null;
  /** Null for a group on a later day */
  seenToday: boolean | null;
}

export interface Replacements {
  recommended: Replacement[];
  experienced: Replacement[];
  others: Replacement[];
}

interface Candidate {
  replacement: Replacement;
  hasDoneTheJob: boolean;
  isNewcomer: boolean;
  isNeededElsewhere: boolean;
  jobs: number;
}

const isStaffing = (row: ReplacementRow) => row.role !== StaffRole.COMPETITOR;

/** Has the job to do: is coming to it and nobody took it over */
const holdsTheJob = (row: ReplacementRow) =>
  !row.noShow &&
  row.status !== StaffActivityStatus.REPLACED &&
  row.replacedById === null;

const didAttend = (row: ReplacementRow) =>
  row.status === StaffActivityStatus.PRESENT ||
  row.status === StaffActivityStatus.LATE;

/** The venue's local date a group is on; today for one started by hand */
export const dayOfGroup = (
  groupId: string,
  times: GroupTimes,
  timeZone: string,
): string | null =>
  times.slots.get(groupId)?.date ??
  (times.running.has(groupId) ? localDate(times.now, timeZone) : null);

/** Lower goes first; people without a value go last */
const compareValues = (a: number | null, b: number | null) =>
  a === b ? 0 : a === null ? 1 : b === null ? -1 : a - b;

/**
 * Everyone free to do the job in the group, in three sections: recommended,
 * experienced and others. The server's order is final. Someone still
 * competing in the group is never listed (Regulation 1h1).
 */
export const findReplacements = (input: ReplacementsInput): Replacements => {
  const { groupId, role, times } = input;
  const timeZone = times.slots.get(groupId)?.timeZone ?? input.timeZone;
  const dayOf = (id: string) => dayOfGroup(id, times, timeZone);
  const day = dayOf(groupId);
  const isLaterDay = day !== null && day > localDate(times.now, timeZone);

  const rowsByPerson = new Map<string, ReplacementRow[]>();
  for (const row of input.rows) {
    const rows = rowsByPerson.get(row.personId);
    if (rows) rows.push(row);
    else rowsByPerson.set(row.personId, [row]);
  }

  /** Still has attempts to do in the row's group */
  const isCompeting = (row: ReplacementRow) =>
    countsInItsGroup(row) && !input.isDone(row.personId, row.groupId);

  const isFree = (rows: ReplacementRow[]) =>
    !rows.some((row) => {
      if (row.groupId === groupId) {
        // Not coming to compete can still change, so it frees nobody here
        return isStaffing(row) || isCompeting(row);
      }
      if (isStaffing(row) && row.noShow && dayOf(row.groupId) === day) {
        return true;
      }
      if (!groupsClash(groupId, row.groupId, times)) return false;
      return isStaffing(row)
        ? holdsTheJob(row)
        : !(row.noShow && !didAttend(row)) && isCompeting(row);
    });

  const candidateFor = (
    person: ReplacementPerson,
    rows: ReplacementRow[],
  ): Candidate => {
    const today = rows.filter((row) => dayOf(row.groupId) === day);
    const nextStarts = rows.flatMap((row) => {
      if (isStaffing(row) || row.noShow || !isCompeting(row)) return [];
      return startsSoonAfter(groupId, row.groupId, times) ?? [];
    });
    return {
      replacement: {
        person: {
          id: person.id,
          name: person.name,
          avatarUrl: person.avatarUrl,
          registrantId: person.registrantId,
        },
        personalBest: input.personalBests.get(person.id) ?? null,
        competesAt:
          nextStarts.length > 0
            ? new Date(Math.min(...nextStarts)).toISOString()
            : null,
        seenToday: isLaterDay
          ? null
          : input.seen.has(person.id) ||
            today.some((row) => row.status !== StaffActivityStatus.ABSENT),
      },
      hasDoneTheJob:
        input.didTheJob.has(person.id) ||
        rows.some(
          (row) => row.role === role && (row.isAssigned || didAttend(row)),
        ),
      isNewcomer: person.wcaId === null,
      isNeededElsewhere: input.neededElsewhere.has(person.id),
      jobs: today.filter((row) => isStaffing(row) && holdsTheJob(row)).length,
    };
  };

  /** After the rest: warming up soon, then not known to be here */
  const availability = ({ replacement }: Candidate) =>
    replacement.seenToday === false ? 2 : replacement.competesAt ? 1 : 0;

  const level = (a: Candidate, b: Candidate) =>
    role === StaffRole.SCRAMBLER
      ? compareValues(
          a.replacement.personalBest?.value ?? null,
          b.replacement.personalBest?.value ?? null,
        )
      : Number(a.isNewcomer) - Number(b.isNewcomer);

  const candidates = input.persons
    .flatMap((person) => {
      const rows = rowsByPerson.get(person.id) ?? [];
      return isFree(rows) ? [candidateFor(person, rows)] : [];
    })
    .sort(
      (a, b) =>
        availability(a) - availability(b) ||
        level(a, b) ||
        a.jobs - b.jobs ||
        a.replacement.person.name.localeCompare(b.replacement.person.name),
    );

  const recommended = candidates
    .filter(
      (candidate) =>
        candidate.hasDoneTheJob &&
        !candidate.isNeededElsewhere &&
        availability(candidate) === 0 &&
        (role !== StaffRole.SCRAMBLER ||
          candidate.replacement.personalBest !== null),
    )
    .slice(0, MAX_RECOMMENDED);
  const rest = candidates.filter((c) => !recommended.includes(c));
  const replacementsOf = (list: Candidate[]) => list.map((c) => c.replacement);
  return {
    recommended: replacementsOf(recommended),
    experienced: replacementsOf(rest.filter((c) => c.hasDoneTheJob)),
    others: replacementsOf(rest.filter((c) => !c.hasDoneTheJob)),
  };
};
