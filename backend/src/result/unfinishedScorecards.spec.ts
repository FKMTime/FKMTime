import { DNF_VALUE } from 'src/constants';

import {
  Attempt,
  AttemptStatus,
  AttemptType,
} from '../generated/prisma/client';
import {
  classifyResult,
  getMissingAttemptNumbers,
  isCompetitorGroupRunning,
} from './unfinishedScorecards';

const attempt = (
  attemptNumber: number,
  extra: Partial<Attempt> = {},
): Attempt =>
  ({
    id: `a${attemptNumber}`,
    attemptNumber,
    value: 1500,
    penalty: 0,
    replacedBy: null,
    type: AttemptType.STANDARD_ATTEMPT,
    status: AttemptStatus.STANDARD,
    ...extra,
  }) as Attempt;

const cutoff = { numberOfAttempts: 2, resultValue: 1000 };

describe('getMissingAttemptNumbers', () => {
  it('fills up to the format once the cutoff is made', () => {
    expect(
      getMissingAttemptNumbers([attempt(1, { value: 900 })], 5, cutoff),
    ).toEqual([2, 3, 4, 5]);
  });

  it('fills only the cutoff attempts while it is not made', () => {
    expect(getMissingAttemptNumbers([attempt(1)], 5, cutoff)).toEqual([2]);
  });

  it('has nothing to fill once the cutoff is missed', () => {
    expect(
      getMissingAttemptNumbers(
        [attempt(1), attempt(2, { penalty: DNF_VALUE })],
        5,
        cutoff,
      ),
    ).toEqual([]);
  });
});

describe('getMissingAttemptNumbers with an attempt scrambled and never solved', () => {
  it('fills its number too', () => {
    expect(
      getMissingAttemptNumbers(
        [attempt(1), attempt(2, { status: AttemptStatus.SCRAMBLED })],
        3,
      ),
    ).toEqual([2, 3]);
  });

  it('fills its number before a missed cutoff', () => {
    expect(
      getMissingAttemptNumbers(
        [
          attempt(1, { penalty: DNF_VALUE }),
          attempt(2, { status: AttemptStatus.SCRAMBLED }),
        ],
        5,
        cutoff,
      ),
    ).toEqual([2]);
  });
});

describe('classifyResult', () => {
  const context = { maxAttempts: 3, isGroupRunning: false };

  it('leaves a result with no attempt out: a no-show, not a scorecard', () => {
    expect(classifyResult([], context)).toBeNull();
  });

  it('leaves a finished result out', () => {
    expect(
      classifyResult(
        [1, 2, 3].map((n) => attempt(n)),
        context,
      ),
    ).toBeNull();
  });

  it('leaves a result that missed the cutoff out', () => {
    expect(
      classifyResult([attempt(1), attempt(2)], {
        ...context,
        maxAttempts: 5,
        cutoff,
      }),
    ).toBeNull();
  });

  it('marks a scorecard with attempts missing', () => {
    expect(classifyResult([attempt(1)], context)).toBe('missing');
    expect(
      classifyResult([attempt(1)], { ...context, isGroupRunning: true }),
    ).toBe('groupRunning');
  });

  it('puts an open incident before a waiting extra', () => {
    expect(
      classifyResult(
        [
          attempt(1, { status: AttemptStatus.EXTRA_GIVEN }),
          attempt(2, { status: AttemptStatus.UNRESOLVED }),
        ],
        context,
      ),
    ).toBe('unresolved');
  });
});

describe('isCompetitorGroupRunning', () => {
  const running = new Set(['333bf-r1-g2']);

  it('looks at the competitor own group', () => {
    expect(isCompetitorGroupRunning('333bf-r1', '333bf-r1-g1', running)).toBe(
      false,
    );
    expect(isCompetitorGroupRunning('333bf-r1', '333bf-r1-g2', running)).toBe(
      true,
    );
  });

  it('with no group known, takes any group of the round', () => {
    expect(isCompetitorGroupRunning('333bf-r1', null, running)).toBe(true);
    expect(isCompetitorGroupRunning('444bf-r1', null, running)).toBe(false);
  });
});
