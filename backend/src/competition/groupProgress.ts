import { DNF_VALUE, DNS_VALUE } from 'src/constants';
import { isH2hRound } from 'src/h2h/h2hRound';
import {
  attemptTimeWithPenalty,
  getCountingAttempts,
} from 'src/result/helpers';
import {
  Competition as Wcif,
  getNumberOfAttemptsForRound,
  getRoundInfoFromWcif,
} from 'wcif-helpers';

import { Attempt } from '../generated/prisma/client';

export interface GroupProgress {
  groupId: string;
  roundId: string;
  /** Competitors assigned to the group */
  competitors: number;
  /** Competitors whose result is complete (every attempt they will do is in) */
  finished: number;
  /** Counting attempts entered for those competitors */
  entered: number;
  /** Attempts the group will have once everyone is done */
  expected: number;
  /**
   * Whether expected is final: in a round with a cutoff, every competitor
   * has done the cutoff attempts, so nobody's total can still grow
   */
  expectedIsFinal: boolean;
  /**
   * When the group's first counting attempt was solved (entered, for one
   * typed in by hand), as an ISO string; null before any. The home page
   * measures the group's pace from it.
   */
  firstAttemptAt: string | null;
}

interface WcifActivity {
  id: number;
  activityCode: string;
  childActivities?: WcifActivity[];
}

/** Registrant IDs of everyone assigned to compete in the group */
export const getGroupCompetitorIds = (wcif: Wcif, groupId: string) => {
  const activityIds = new Set<number>();
  const visit = (activity: WcifActivity) => {
    if (activity.activityCode === groupId) activityIds.add(activity.id);
    activity.childActivities?.forEach(visit);
  };
  wcif.schedule.venues.forEach((venue) =>
    venue.rooms.forEach((room) =>
      (room.activities as unknown as WcifActivity[]).forEach(visit),
    ),
  );
  return wcif.persons
    .filter((person) =>
      person.assignments?.some(
        (assignment) =>
          assignment.assignmentCode === 'competitor' &&
          activityIds.has(assignment.activityId),
      ),
    )
    .map((person) => person.registrantId);
};

interface Cutoff {
  numberOfAttempts: number;
  resultValue: number;
}

const beatsCutoff = (attempt: Attempt, cutoffValue: number) =>
  attempt.penalty !== DNF_VALUE &&
  attempt.penalty !== DNS_VALUE &&
  attemptTimeWithPenalty(attempt) < cutoffValue;

/**
 * How many attempts a competitor will end up with: the full format, unless
 * they have done the cutoff attempts without making the cutoff.
 */
export const getExpectedAttempts = (
  counting: Attempt[],
  maxAttempts: number,
  cutoff?: Cutoff | null,
) => {
  if (!cutoff) return maxAttempts;
  const cutoffAttempts = counting.slice(0, cutoff.numberOfAttempts);
  if (cutoffAttempts.length < cutoff.numberOfAttempts) return maxAttempts;
  return cutoffAttempts.some((a) => beatsCutoff(a, cutoff.resultValue))
    ? maxAttempts
    : cutoff.numberOfAttempts;
};

export const calculateGroupProgress = (
  wcif: Wcif,
  groupId: string,
  attemptsByRegistrantId: Map<number, Attempt[]>,
): GroupProgress => {
  const roundId = groupId.split('-g')[0];
  // A head-to-head competitor does as many attempts as their matches take,
  // so nobody's count says they are done (SPEC-001)
  const isH2h = isH2hRound(roundId, wcif);
  const maxAttempts = isH2h
    ? Infinity
    : getNumberOfAttemptsForRound(roundId, wcif);
  const cutoff = getRoundInfoFromWcif(roundId, wcif)?.cutoff as
    Cutoff | undefined;
  const competitorIds = getGroupCompetitorIds(wcif, groupId);

  let finished = 0;
  let expectedIsFinal = true;
  let entered = 0;
  let expected = 0;
  let firstAttemptAt: number | null = null;
  for (const registrantId of competitorIds) {
    const counting = getCountingAttempts(
      attemptsByRegistrantId.get(registrantId) ?? [],
    );
    const competitorExpected = getExpectedAttempts(
      counting,
      maxAttempts,
      cutoff,
    );
    const competitorEntered = isH2h
      ? counting.length
      : Math.min(counting.length, competitorExpected);
    for (const attempt of counting) {
      const time = (attempt.solvedAt ?? attempt.createdAt).getTime();
      if (firstAttemptAt === null || time < firstAttemptAt) {
        firstAttemptAt = time;
      }
    }
    expected += isH2h ? competitorEntered : competitorExpected;
    entered += competitorEntered;
    if (competitorEntered >= competitorExpected) finished++;
    if (isH2h || (cutoff && counting.length < cutoff.numberOfAttempts)) {
      expectedIsFinal = false;
    }
  }
  return {
    groupId,
    roundId,
    competitors: competitorIds.length,
    finished,
    entered,
    expected,
    expectedIsFinal,
    firstAttemptAt:
      firstAttemptAt === null ? null : new Date(firstAttemptAt).toISOString(),
  };
};
