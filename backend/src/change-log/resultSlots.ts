import { RoundFormat } from 'wcif-helpers';

import { DNF_VALUE, DNS_VALUE, SKIPPED_VALUE } from '../constants';
import {
  Attempt,
  AttemptStatus,
  AttemptType,
} from '../generated/prisma/client';
import { getFinalExtraAttempt, toAttemptResult } from '../result/helpers';
import { getMaxAttempts } from '../wcif-helpers';

/** A WCA-encoded attempt result, or null while it isn't known yet */
export type Slot = number | null;

export interface SlotsAndResult {
  slots: Slot[];
  best: Slot;
  average: Slot;
}

type SlotAttempt = Pick<
  Attempt,
  | 'id'
  | 'attemptNumber'
  | 'type'
  | 'status'
  | 'value'
  | 'penalty'
  | 'replacedBy'
>;

/** The round as a result needs it: null when the WCIF doesn't have it */
export interface SlotRound {
  format: RoundFormat | string;
  cutoff: WcifCutoff | null;
}

/**
 * The WCIF names the cutoff's value attemptResult; wcif-helpers' type, and
 * the venue's code after it, resultValue. Either is read.
 */
type WcifCutoff = {
  numberOfAttempts: number;
  attemptResult?: number;
  resultValue?: number;
};

const isSolved = (result: number) => result > 0;

/** What an attempt that has been done counts as, or null while it is open */
const attemptSlot = (attempt: SlotAttempt): Slot => {
  switch (attempt.status) {
    case AttemptStatus.STANDARD:
    case AttemptStatus.RESOLVED:
      return toAttemptResult(attempt);
    case AttemptStatus.VOIDED:
      return SKIPPED_VALUE;
    default:
      // Scrambled, unresolved, or given an extra not done yet
      return null;
  }
};

/**
 * Slot n of a result: standard attempt n, or the last extra that replaced it.
 * Null while the attempt or its extra isn't done or is still unresolved.
 */
const positionSlot = (
  standard: SlotAttempt | undefined,
  attempts: SlotAttempt[],
): Slot => {
  if (!standard) return null;
  if (standard.status !== AttemptStatus.EXTRA_GIVEN) {
    return attemptSlot(standard);
  }
  if (standard.replacedBy === null) return null;
  const extra = getFinalExtraAttempt(standard.id, attempts as Attempt[]);
  if (!extra) return null;
  if (extra.status === AttemptStatus.EXTRA_GIVEN) return null;
  return attemptSlot(extra);
};

/**
 * Whether the attempts before the cutoff are all in and none of them made
 * it, so the rest will never be done (Regulation 9g). The cutoff is met by a
 * result better than its value.
 */
const missedCutoff = (slots: Slot[], cutoff: SlotRound['cutoff']) => {
  if (!cutoff || cutoff.numberOfAttempts >= slots.length) return false;
  const limit = cutoff.attemptResult ?? cutoff.resultValue;
  if (limit === undefined) return false;
  const beforeCutoff = slots.slice(0, cutoff.numberOfAttempts);
  if (beforeCutoff.some((slot) => slot === null)) return false;
  return !beforeCutoff.some(
    (slot) => slot !== null && isSolved(slot) && slot < limit,
  );
};

/**
 * The best known attempt: the fastest solve, else DNF (DNS when every
 * attempt was one). Null while no attempt is known.
 */
export const bestOf = (slots: Slot[]): Slot => {
  const known = slots.filter((slot): slot is number => slot !== null);
  if (known.length === 0) return null;
  const done = known.filter((slot) => slot !== SKIPPED_VALUE);
  if (done.length === 0) return SKIPPED_VALUE;
  const solved = done.filter(isSolved);
  if (solved.length > 0) return Math.min(...solved);
  return done.includes(DNF_VALUE) ? DNF_VALUE : DNS_VALUE;
};

/**
 * Rounds an exact average once: to the second over 10 minutes (Regulation
 * 9f2), else to the centisecond (9f1), as the venue's own results do.
 * Fewest moves means stay in hundredths of a move (9f3).
 */
const roundAverage = (mean: number, eventId: string) =>
  eventId !== '333fm' && mean > 60000
    ? Math.round(mean / 100) * 100
    : Math.round(mean);

/**
 * The mean of three or the average of five, as the WCA computes it: Ao5
 * drops the best and the worst and is DNF with two unsolved attempts, Mo3 is
 * DNF with one. Fewest moves is the mean of the move counts times 100.
 */
const averageOf = (results: number[], eventId: string): number => {
  const scaled =
    eventId === '333fm'
      ? results.map((r) => (isSolved(r) ? r * 100 : r))
      : results;
  const unsolved = scaled.filter((r) => !isSolved(r)).length;
  if (scaled.length === 5) {
    if (unsolved > 1) return DNF_VALUE;
    // Unsolved counts as the worst, so it is the one dropped
    const solved = scaled.filter(isSolved).sort((a, b) => a - b);
    const counting = unsolved === 1 ? solved.slice(1) : solved.slice(1, 4);
    return roundAverage(counting.reduce((sum, r) => sum + r, 0) / 3, eventId);
  }
  if (unsolved > 0) return DNF_VALUE;
  return roundAverage(scaled.reduce((sum, r) => sum + r, 0) / 3, eventId);
};

/**
 * The average of a round of three or five attempts. Skipped (0) for a round
 * that has none (one or two attempts, multi-blind) and when the cutoff was
 * missed; otherwise null until every slot is known.
 */
export const averageOf5Or3 = (slots: Slot[], eventId: string): Slot => {
  if (eventId === '333mbf') return SKIPPED_VALUE;
  if (slots.length !== 3 && slots.length !== 5) return SKIPPED_VALUE;
  if (slots.some((slot) => slot === SKIPPED_VALUE)) return SKIPPED_VALUE;
  if (slots.some((slot) => slot === null)) return null;
  return averageOf(slots as number[], eventId);
};

/**
 * A result's attempts by position, and its best and average as the WCA
 * encodes them. One slot per attempt of the round's format; a head-to-head
 * round or one missing from the WCIF has none.
 */
export const resultSlots = (
  attempts: SlotAttempt[],
  round: SlotRound | null,
  eventId: string,
): SlotsAndResult => {
  if (!round || round.format === 'h') {
    return { slots: [], best: null, average: null };
  }
  const standard = attempts.filter(
    (attempt) => attempt.type === AttemptType.STANDARD_ATTEMPT,
  );
  const slots = Array.from({ length: getMaxAttempts(round.format) }, (_, i) =>
    positionSlot(
      standard.find((attempt) => attempt.attemptNumber === i + 1),
      attempts,
    ),
  );
  if (missedCutoff(slots, round.cutoff)) {
    for (let i = round.cutoff?.numberOfAttempts ?? 0; i < slots.length; i++) {
      slots[i] = SKIPPED_VALUE;
    }
  }
  return {
    slots,
    best: bestOf(slots),
    average: averageOf5Or3(slots, eventId),
  };
};
