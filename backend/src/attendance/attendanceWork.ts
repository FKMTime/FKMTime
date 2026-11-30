import { AttemptStatus, StaffActivityStatus } from '../generated/prisma/client';

export type WorkRole = 'JUDGE' | 'SCRAMBLER';

export interface WorkAttempt {
  judgeId: string | null;
  scramblerId: string | null;
  status: AttemptStatus;
  /** Centiseconds, except in events whose result isn't a time */
  value: number;
  originalTime: number | null;
  solvedAt: Date | null;
  scrambledAt: Date | null;
  result: { personId: string; roundId: string };
}

/** What one person did in one role in one group, from the attempts entered */
export interface GroupWork {
  personId: string;
  groupId: string;
  role: WorkRole;
  entries: number;
  /** From the start of their first attempt to their last entry */
  ms: number;
}

export interface WorkActivity {
  personId: string;
  person: { name: string };
  groupId: string;
  role: string;
  status: StaffActivityStatus;
  isAssigned: boolean;
}

export type WorkMismatchKind =
  /** Assigned, marked absent or replaced, but has entries */
  | 'absentButWorked'
  /** Assigned and marked present, but others entered attempts and they none */
  | 'presentWithoutEntries'
  /** Has entries in a group they aren't on the attendance list for */
  | 'notOnList';

export interface WorkMismatch {
  kind: WorkMismatchKind;
  personId: string;
  personName: string;
  groupId: string;
  role: WorkRole;
  /** Only for marked absent or replaced */
  status: StaffActivityStatus | null;
  entries: number;
  minutes: number;
}

/** Results that aren't a time: moves in FMC, a score in multi-blind */
const UNTIMED_EVENTS = ['333fm', '333mbf'];

/** How long the solve took, so judging starts when it did, not at the entry */
const solveMs = (attempt: WorkAttempt) => {
  if (UNTIMED_EVENTS.includes(attempt.result.roundId.split('-')[0])) return 0;
  // A DNF keeps the time the competitor spent in originalTime
  const centiseconds =
    attempt.value > 0 ? attempt.value : (attempt.originalTime ?? 0);
  return Math.max(0, centiseconds) * 10;
};

const isCovered = (status: StaffActivityStatus) =>
  status === StaffActivityStatus.PRESENT || status === StaffActivityStatus.LATE;

/**
 * Time each person spent judging and scrambling in each group, measured from
 * when attempts were entered, not how many: two 10-minute 7x7 solves take as
 * long to judge as ten 2-minute ones. A judge's span runs from the start of
 * the first solve they judged to their last entry; a scrambler's from their
 * first scramble to their last, so a single scramble counts as an entry with
 * no time.
 */
export const groupWork = (
  attempts: WorkAttempt[],
  groupFor: (attempt: WorkAttempt) => string | undefined,
): GroupWork[] => {
  const spans = new Map<string, GroupWork & { start: number; end: number }>();
  const add = (
    personId: string,
    groupId: string,
    role: WorkRole,
    start: number,
    end: number,
  ) => {
    const key = `${personId}|${groupId}|${role}`;
    const span = spans.get(key) ?? {
      personId,
      groupId,
      role,
      entries: 0,
      ms: 0,
      start,
      end,
    };
    spans.set(key, span);
    span.entries++;
    span.start = Math.min(span.start, start);
    span.end = Math.max(span.end, end);
  };
  for (const attempt of attempts) {
    const groupId = groupFor(attempt);
    if (!groupId) continue;
    if (
      attempt.judgeId &&
      attempt.solvedAt &&
      attempt.status !== AttemptStatus.SCRAMBLED
    ) {
      const end = attempt.solvedAt.getTime();
      add(attempt.judgeId, groupId, 'JUDGE', end - solveMs(attempt), end);
    }
    if (attempt.scramblerId && attempt.scrambledAt) {
      const at = attempt.scrambledAt.getTime();
      add(attempt.scramblerId, groupId, 'SCRAMBLER', at, at);
    }
  }
  return [...spans.values()].map(({ start, end, ...work }) => ({
    ...work,
    ms: end - start,
  }));
};

const minutes = (ms: number) => Math.round(ms / 60_000);

/**
 * Attendance that disagrees with the attempts entered. Judges are marked
 * present when they judge on a station, so for them this mostly catches a
 * status changed by hand later; scramblers aren't, so a scrambler missing
 * from the list shows up here. "Present without entries" counts only in a
 * group where someone entered attempts in that role, so a competition that
 * doesn't record scramblers flags nobody.
 */
export const workMismatches = (
  activities: WorkActivity[],
  work: GroupWork[],
  names: Map<string, string>,
): WorkMismatch[] => {
  const key = (personId: string, groupId: string, role: string) =>
    `${personId}|${groupId}|${role}`;
  const byKey = new Map(
    work.map((item) => [key(item.personId, item.groupId, item.role), item]),
  );
  const groupsWithEntries = new Set(
    work.map((item) => `${item.groupId}|${item.role}`),
  );
  const listed = new Set(
    activities.map((activity) =>
      key(activity.personId, activity.groupId, activity.role),
    ),
  );
  const mismatches: WorkMismatch[] = [];
  for (const activity of activities) {
    if (
      !activity.isAssigned ||
      (activity.role !== 'JUDGE' && activity.role !== 'SCRAMBLER')
    )
      continue;
    const role: WorkRole = activity.role;
    const done = byKey.get(key(activity.personId, activity.groupId, role));
    const base = {
      personId: activity.personId,
      personName: activity.person.name,
      groupId: activity.groupId,
      role,
    };
    if (done && !isCovered(activity.status)) {
      mismatches.push({
        ...base,
        kind: 'absentButWorked',
        status: activity.status,
        entries: done.entries,
        minutes: minutes(done.ms),
      });
    } else if (
      !done &&
      isCovered(activity.status) &&
      groupsWithEntries.has(`${activity.groupId}|${role}`)
    ) {
      mismatches.push({
        ...base,
        kind: 'presentWithoutEntries',
        status: null,
        entries: 0,
        minutes: 0,
      });
    }
  }
  for (const item of work) {
    if (listed.has(key(item.personId, item.groupId, item.role))) continue;
    mismatches.push({
      kind: 'notOnList',
      personId: item.personId,
      personName: names.get(item.personId) ?? '',
      groupId: item.groupId,
      role: item.role,
      status: null,
      entries: item.entries,
      minutes: minutes(item.ms),
    });
  }
  return mismatches.sort(
    (a, b) =>
      a.personName.localeCompare(b.personName) ||
      a.groupId.localeCompare(b.groupId),
  );
};
