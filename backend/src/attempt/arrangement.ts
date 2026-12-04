import { HttpException } from '@nestjs/common';
import { getCountingAttempts } from 'src/result/helpers';

import {
  Attempt,
  AttemptStatus,
  AttemptType,
} from '../generated/prisma/client';

/**
 * How a result's attempts should be arranged, as the result page's Reorder
 * view and "Use this" send it (SPEC-019). Each entry of `attempts` is one
 * attempt of the round, in order: its standard attempt, then the extras that
 * redid it in turn. The last one counts, unless it still waits for an extra.
 * `notCounted` holds the extras that count for no attempt.
 */
export interface RequestedArrangement {
  attempts: { chain: string[]; waitsForExtra?: boolean }[];
  notCounted: string[];
}

export interface AttemptChange {
  attempt: Attempt;
  data: Pick<
    Attempt,
    'attemptNumber' | 'replacedBy' | 'status' | 'statusBeforeGrant'
  >;
  log: string;
}

export interface ArrangementPlan {
  changes: AttemptChange[];
  /** Whether a different time now counts somewhere, or in another order */
  countingChanged: boolean;
}

/** What an attempt is redone by: an extra's number, `waiting` for one, or nothing */
type Next = number | 'waiting' | null;

const label = (attempt: Pick<Attempt, 'type' | 'attemptNumber'>) =>
  `${attempt.type === AttemptType.EXTRA_ATTEMPT ? 'Extra' : 'Attempt'} ${
    attempt.attemptNumber
  }`;

const nextOf = (attempt: Attempt): Next =>
  attempt.replacedBy ??
  (attempt.status === AttemptStatus.EXTRA_GIVEN ? 'waiting' : null);

/** Statuses only an incident, a station or the cutoff may change */
const FIXED: Partial<Record<AttemptStatus, string>> = {
  [AttemptStatus.UNRESOLVED]: 'has an open incident. Resolve it first',
  [AttemptStatus.SCRAMBLED]: 'has no time yet',
  [AttemptStatus.VOIDED]: 'is voided',
};

const STALE = new HttpException(
  'The attempts changed since this was opened. Reload and try again.',
  409,
);

/** What an attempt goes back to once nothing redoes it */
const countingStatus = (attempt: Attempt) =>
  attempt.status === AttemptStatus.EXTRA_GIVEN
    ? (attempt.statusBeforeGrant ?? AttemptStatus.STANDARD)
    : attempt.status;

/**
 * The link and status an attempt gets. One that newly waits for or is redone
 * by an extra keeps what it was, so it goes back to it, e.g. RESOLVED, once
 * nothing redoes it any more.
 */
const linkFor = (attempt: Attempt, next: Next) => ({
  replacedBy: typeof next === 'number' ? next : null,
  status: next === null ? countingStatus(attempt) : AttemptStatus.EXTRA_GIVEN,
  statusBeforeGrant:
    next !== null && attempt.status !== AttemptStatus.EXTRA_GIVEN
      ? attempt.status
      : attempt.statusBeforeGrant,
});

const describe = (
  attempt: Attempt,
  data: AttemptChange['data'],
  next: Next,
  position: number | null,
) => {
  const parts: string[] = [];
  if (data.attemptNumber !== attempt.attemptNumber) {
    parts.push(`Moved to attempt ${data.attemptNumber}`);
  }
  if (
    data.replacedBy !== attempt.replacedBy ||
    data.status !== attempt.status
  ) {
    if (typeof next === 'number') parts.push(`Replaced by extra ${next}`);
    else if (position === null) parts.push('Counts for no attempt');
    else parts.push(`Counts for attempt ${position}`);
  }
  return parts.join('. ');
};

const countingIds = (attempts: Attempt[]) =>
  getCountingAttempts(attempts)
    .map((a) => a.id)
    .join();

/**
 * Turns the arrangement into the changes to make, refusing one that leaves
 * out an attempt, adds one that isn't this result's, or changes an attempt
 * whose status isn't the panel's to change.
 */
export const planArrangement = (
  current: Attempt[],
  requested: RequestedArrangement,
): ArrangementPlan => {
  const byId = new Map(current.map((a) => [a.id, a]));
  const get = (id: string) => {
    const attempt = byId.get(id);
    if (!attempt) throw STALE;
    return attempt;
  };
  const listed = [
    ...requested.attempts.flatMap((a) => a.chain),
    ...requested.notCounted,
  ];
  if (
    listed.length !== current.length ||
    new Set(listed).size !== listed.length ||
    listed.some((id) => !byId.has(id))
  ) {
    throw STALE;
  }

  const target = new Map<
    string,
    { data: AttemptChange['data']; next: Next; position: number | null }
  >();
  // Every attempt is listed exactly once, checked above
  const targetOf = (id: string) => {
    const planned = target.get(id);
    if (!planned) throw STALE;
    return planned;
  };
  requested.attempts.forEach(({ chain, waitsForExtra }, index) => {
    const attempts = chain.map(get);
    const [standard, ...extras] = attempts;
    if (!standard || standard.type !== AttemptType.STANDARD_ATTEMPT) {
      throw new HttpException(
        'Each attempt must start with its standard attempt',
        400,
      );
    }
    if (extras.some((a) => a.type !== AttemptType.EXTRA_ATTEMPT)) {
      throw new HttpException('Only extras can redo an attempt', 400);
    }
    const last = attempts[attempts.length - 1];
    if (waitsForExtra && nextOf(last) !== 'waiting') {
      throw new HttpException(
        `${label(last)} isn't waiting for an extra. Use Give extra to give one`,
        400,
      );
    }
    attempts.forEach((attempt, i) => {
      const next: Next =
        i < attempts.length - 1
          ? attempts[i + 1].attemptNumber
          : waitsForExtra
            ? 'waiting'
            : null;
      target.set(attempt.id, {
        next,
        position: index + 1,
        data: {
          attemptNumber:
            attempt.type === AttemptType.STANDARD_ATTEMPT
              ? index + 1
              : attempt.attemptNumber,
          ...linkFor(attempt, next),
        },
      });
    });
  });
  for (const id of requested.notCounted) {
    const attempt = get(id);
    if (attempt.type !== AttemptType.EXTRA_ATTEMPT) {
      throw new HttpException('Every attempt of the round must count', 400);
    }
    target.set(id, {
      next: null,
      position: null,
      data: {
        attemptNumber: attempt.attemptNumber,
        ...linkFor(attempt, null),
      },
    });
  }

  const changes: AttemptChange[] = [];
  for (const attempt of current) {
    const { data, next, position } = targetOf(attempt.id);
    const linkChanged =
      data.replacedBy !== attempt.replacedBy || data.status !== attempt.status;
    if (!linkChanged && data.attemptNumber === attempt.attemptNumber) continue;
    const fixed = FIXED[attempt.status];
    if (linkChanged && fixed) {
      throw new HttpException(`${label(attempt)} ${fixed}`, 409);
    }
    changes.push({
      attempt,
      data,
      log: describe(attempt, data, next, position),
    });
  }

  const after = current.map((a) => ({ ...a, ...targetOf(a.id).data }));
  return {
    changes,
    countingChanged: countingIds(after) !== countingIds(current),
  };
};
