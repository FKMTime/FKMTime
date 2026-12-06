import { DNF_VALUE, DNS_VALUE } from 'src/constants';
import { Competition as Wcif } from 'wcif-helpers';

import { Attempt, AttemptStatus } from '../generated/prisma/client';
import {
  attemptTimeWithPenalty,
  getCountingAttempts,
  getSortedStandardAttempts,
} from './helpers';

/**
 * Why a scorecard isn't finished (SPEC-020). Only `missing` and
 * `groupRunning` can have their remaining attempts filled with DNS.
 */
export type UnfinishedReason =
  'missing' | 'groupRunning' | 'extraWaiting' | 'unresolved';

interface Cutoff {
  numberOfAttempts: number;
  resultValue: number;
}

const beatsCutoff = (attempt: Attempt, cutoffValue: number) =>
  attempt.penalty !== DNF_VALUE &&
  attempt.penalty !== DNS_VALUE &&
  attemptTimeWithPenalty(attempt) < cutoffValue;

/**
 * How many counting attempts finish a result: the cutoff's attempts while
 * none of the counting ones has made the cutoff, otherwise the whole format.
 * A DNS never makes the cutoff, so filling up to this number finishes it.
 */
export const getAttemptsToFinish = (
  counting: Attempt[],
  maxAttempts: number,
  cutoff?: Cutoff | null,
) =>
  cutoff && !counting.some((a) => beatsCutoff(a, cutoff.resultValue))
    ? cutoff.numberOfAttempts
    : maxAttempts;

/**
 * A standard attempt that holds its number for good. A scrambled attempt
 * never solved, or a voided one, doesn't: its number can still become DNS.
 */
export const holdsItsNumber = (attempt: Attempt) =>
  attempt.status !== AttemptStatus.SCRAMBLED &&
  attempt.status !== AttemptStatus.VOIDED;

/**
 * The attempt numbers that would become DNS to finish the result: every
 * number up to what finishes it that no attempt holds yet
 */
export const getMissingAttemptNumbers = (
  attempts: Attempt[],
  maxAttempts: number,
  cutoff?: Cutoff | null,
) => {
  const toFinish = getAttemptsToFinish(
    getCountingAttempts(attempts),
    maxAttempts,
    cutoff,
  );
  const held = new Set(
    getSortedStandardAttempts(attempts)
      .filter(holdsItsNumber)
      .map((a) => a.attemptNumber),
  );
  const missing: number[] = [];
  for (let number = 1; number <= toFinish; number++) {
    if (!held.has(number)) missing.push(number);
  }
  return missing;
};

export interface ClassifyContext {
  maxAttempts: number;
  cutoff?: Cutoff | null;
  /** The competitor's group is running in a room or on a station */
  isGroupRunning: boolean;
}

/**
 * Why the result can't be double-checked yet, or null when it can (finished)
 * or isn't a scorecard yet (no counting attempt: a no-show leaves the round
 * through the quit list, not with an all-DNS result)
 */
export const classifyResult = (
  attempts: Attempt[],
  { maxAttempts, cutoff, isGroupRunning }: ClassifyContext,
): UnfinishedReason | null => {
  if (attempts.some((a) => a.status === AttemptStatus.UNRESOLVED)) {
    return 'unresolved';
  }
  if (
    attempts.some(
      (a) => a.status === AttemptStatus.EXTRA_GIVEN && !a.replacedBy,
    )
  ) {
    return 'extraWaiting';
  }
  const counting = getCountingAttempts(attempts);
  if (counting.length === 0) return null;
  if (counting.length >= getAttemptsToFinish(counting, maxAttempts, cutoff)) {
    return null;
  }
  // A scrambled attempt left once the group is over was never started: it
  // becomes DNS with the rest
  return isGroupRunning ? 'groupRunning' : 'missing';
};

interface ScheduleActivity {
  id: number;
  activityCode: string;
  childActivities?: ScheduleActivity[];
}

const roundActivities = (roundId: string, wcif: Wcif) =>
  wcif.schedule.venues
    .flatMap((venue) => venue.rooms)
    .flatMap((room) => room.activities as unknown as ScheduleActivity[])
    .filter((activity) => activity.activityCode === roundId);

/** The round's groups in the schedule, across every room */
export const getRoundGroupIds = (roundId: string, wcif: Wcif) => [
  ...new Set(
    roundActivities(roundId, wcif)
      .flatMap((round) => round.childActivities ?? [])
      .map((group) => group.activityCode),
  ),
];

/** Each competitor's group in the round, by registrant ID */
export const getCompetitorGroups = (roundId: string, wcif: Wcif) => {
  const groupByActivityId = new Map<number, string>();
  roundActivities(roundId, wcif)
    .flatMap((round) => round.childActivities ?? [])
    .forEach((group) => groupByActivityId.set(group.id, group.activityCode));
  const groups = new Map<number, string>();
  wcif.persons.forEach((person) => {
    const assignment = person.assignments?.find(
      (a) =>
        a.assignmentCode === 'competitor' &&
        groupByActivityId.has(a.activityId),
    );
    if (assignment) {
      groups.set(
        person.registrantId,
        groupByActivityId.get(assignment.activityId)!,
      );
    }
  });
  return groups;
};

/**
 * Whether a competitor's group may still be solving: their group runs in a
 * room or on a station. With no group known, any group of the round counts.
 */
export const isCompetitorGroupRunning = (
  roundId: string,
  groupId: string | null,
  runningGroupIds: Set<string>,
) =>
  groupId
    ? runningGroupIds.has(groupId)
    : [...runningGroupIds].some((g) => g.split('-g')[0] === roundId);

/**
 * A round is over once every group of it has been started in a room and none
 * is running anywhere. A round paused between groups isn't over.
 */
export const isRoundOver = (
  roundId: string,
  wcif: Wcif,
  startedGroupIds: Set<string>,
  runningGroupIds: Set<string>,
) => {
  const groups = getRoundGroupIds(roundId, wcif);
  return (
    groups.length > 0 &&
    groups.every((g) => startedGroupIds.has(g)) &&
    !groups.some((g) => runningGroupIds.has(g))
  );
};
