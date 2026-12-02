import { DNF_VALUE, DNS_VALUE } from 'src/constants';

import {
  Attempt,
  AttemptStatus,
  AttemptType,
} from '../generated/prisma/client';
import {
  attemptTimeWithPenalty,
  checkCutoff,
  getAttemptPosition,
  getAttemptsToVoid,
  getAttemptsWaitingForExtra,
  getCountingAttempts,
  getFinalExtraAttempt,
  getNextExtraNumber,
  getRoundResultText,
  getSingleAndAverage,
  isRedoNotStarted,
  isSameAttemptResent,
  sortByPosition,
} from './helpers';

const attempt = (overrides: Partial<Attempt>): Attempt =>
  ({
    replacedBy: null,
    type: AttemptType.STANDARD_ATTEMPT,
    status: AttemptStatus.STANDARD,
    penalty: 0,
    value: 1000,
    ...overrides,
  }) as Attempt;

describe('getFinalExtraAttempt', () => {
  it('follows a chain of extras to the last one', () => {
    const attempts = [
      attempt({
        id: 's1',
        attemptNumber: 1,
        replacedBy: 1,
        status: AttemptStatus.EXTRA_GIVEN,
      }),
      attempt({
        id: 'e1',
        attemptNumber: 1,
        type: AttemptType.EXTRA_ATTEMPT,
        replacedBy: 2,
        status: AttemptStatus.EXTRA_GIVEN,
      }),
      attempt({ id: 'e2', attemptNumber: 2, type: AttemptType.EXTRA_ATTEMPT }),
    ];
    expect(getFinalExtraAttempt('s1', attempts)?.id).toBe('e2');
  });
});

describe('getCountingAttempts', () => {
  it('keeps standard attempts in order and swaps in extras', () => {
    const attempts = [
      attempt({
        id: 's2',
        attemptNumber: 2,
        replacedBy: 1,
        status: AttemptStatus.EXTRA_GIVEN,
      }),
      attempt({ id: 's1', attemptNumber: 1 }),
      attempt({ id: 's3', attemptNumber: 3, status: AttemptStatus.RESOLVED }),
      attempt({ id: 'e1', attemptNumber: 1, type: AttemptType.EXTRA_ATTEMPT }),
      attempt({ id: 's4', attemptNumber: 4, status: AttemptStatus.UNRESOLVED }),
      attempt({ id: 's5', attemptNumber: 5, status: AttemptStatus.SCRAMBLED }),
    ];
    expect(getCountingAttempts(attempts).map((a) => a.id)).toEqual([
      's1',
      'e1',
      's3',
    ]);
  });

  it('leaves out an extra that is itself waiting for an extra', () => {
    const attempts = [
      attempt({
        id: 's1',
        attemptNumber: 1,
        replacedBy: 1,
        status: AttemptStatus.EXTRA_GIVEN,
      }),
      attempt({
        id: 'e1',
        attemptNumber: 1,
        type: AttemptType.EXTRA_ATTEMPT,
        status: AttemptStatus.EXTRA_GIVEN,
      }),
      attempt({ id: 's2', attemptNumber: 2 }),
    ];
    expect(getCountingAttempts(attempts).map((a) => a.id)).toEqual(['s2']);
  });
});

describe('getCountingAttempts with a voided attempt', () => {
  it('leaves out a voided standard attempt', () => {
    const attempts = [
      attempt({ id: 's1', attemptNumber: 1 }),
      attempt({ id: 's2', attemptNumber: 2, status: AttemptStatus.VOIDED }),
    ];
    expect(getCountingAttempts(attempts).map((a) => a.id)).toEqual(['s1']);
  });

  it('leaves out a voided extra at the end of a chain', () => {
    const attempts = [
      attempt({
        id: 's1',
        attemptNumber: 1,
        replacedBy: 1,
        status: AttemptStatus.EXTRA_GIVEN,
      }),
      attempt({
        id: 'e1',
        attemptNumber: 1,
        type: AttemptType.EXTRA_ATTEMPT,
        status: AttemptStatus.VOIDED,
      }),
    ];
    expect(getCountingAttempts(attempts)).toEqual([]);
  });
});

describe('getAttemptsToVoid', () => {
  const cutoff = { numberOfAttempts: 2, resultValue: 1200 };
  const replaced = (id: string, attemptNumber: number) =>
    attempt({
      id,
      attemptNumber,
      value: 1000,
      replacedBy: attemptNumber,
      status: AttemptStatus.EXTRA_GIVEN,
    });
  const extra = (id: string, attemptNumber: number, value: number) =>
    attempt({
      id,
      attemptNumber,
      value,
      type: AttemptType.EXTRA_ATTEMPT,
    });
  const waiting = attempt({
    id: 's3',
    attemptNumber: 3,
    value: 1000,
    status: AttemptStatus.EXTRA_GIVEN,
  });

  it('voids what is waiting once the new attempts miss the cutoff', () => {
    const attempts = [
      replaced('s1', 1),
      replaced('s2', 2),
      waiting,
      extra('e1', 1, 1500),
      extra('e2', 2, 1500),
    ];
    expect(getAttemptsToVoid(attempts, cutoff).map((a) => a.id)).toEqual([
      's3',
    ]);
  });

  it('keeps what is waiting when a new attempt meets the cutoff', () => {
    const attempts = [
      replaced('s1', 1),
      replaced('s2', 2),
      waiting,
      extra('e1', 1, 1500),
      extra('e2', 2, 1100),
    ];
    expect(getAttemptsToVoid(attempts, cutoff)).toEqual([]);
  });

  it('waits until the cutoff attempts are done', () => {
    const attempts = [
      replaced('s1', 1),
      attempt({
        id: 's2',
        attemptNumber: 2,
        status: AttemptStatus.EXTRA_GIVEN,
      }),
      waiting,
      extra('e1', 1, 1500),
    ];
    expect(getAttemptsToVoid(attempts, cutoff)).toEqual([]);
  });

  it('waits while an attempt is an open incident', () => {
    const attempts = [
      replaced('s1', 1),
      replaced('s2', 2),
      waiting,
      extra('e1', 1, 1500),
      attempt({
        id: 'e2',
        attemptNumber: 2,
        value: 1500,
        type: AttemptType.EXTRA_ATTEMPT,
        status: AttemptStatus.UNRESOLVED,
      }),
    ];
    expect(getAttemptsToVoid(attempts, cutoff)).toEqual([]);
  });

  it('does nothing in a round without a cutoff', () => {
    expect(getAttemptsToVoid([waiting], null)).toEqual([]);
  });
});

describe('getAttemptsWaitingForExtra', () => {
  const waiting = (id: string, attemptNumber: number) =>
    attempt({ id, attemptNumber, status: AttemptStatus.EXTRA_GIVEN });

  it('returns nothing when no attempt is waiting', () => {
    expect(
      getAttemptsWaitingForExtra([
        attempt({ id: 's1', attemptNumber: 1 }),
        attempt({
          id: 's2',
          attemptNumber: 2,
          replacedBy: 1,
          status: AttemptStatus.EXTRA_GIVEN,
        }),
        attempt({
          id: 'e1',
          attemptNumber: 1,
          type: AttemptType.EXTRA_ATTEMPT,
        }),
      ]),
    ).toEqual([]);
  });

  it('orders attempts by position, whatever order they come in', () => {
    const attempts = [waiting('s3', 3), waiting('s1', 1), waiting('s2', 2)];
    expect(getAttemptsWaitingForExtra(attempts).map((a) => a.id)).toEqual([
      's1',
      's2',
      's3',
    ]);
  });

  it('puts a waiting extra at the position it counts for', () => {
    const attempts = [
      waiting('s3', 3),
      attempt({
        id: 'e1',
        attemptNumber: 1,
        type: AttemptType.EXTRA_ATTEMPT,
        status: AttemptStatus.EXTRA_GIVEN,
      }),
      attempt({
        id: 's2',
        attemptNumber: 2,
        replacedBy: 1,
        status: AttemptStatus.EXTRA_GIVEN,
      }),
      waiting('s1', 1),
    ];
    expect(getAttemptsWaitingForExtra(attempts).map((a) => a.id)).toEqual([
      's1',
      'e1',
      's3',
    ]);
  });

  it('treats replacedBy 0 as waiting', () => {
    const attempts = [
      attempt({
        id: 's1',
        attemptNumber: 1,
        replacedBy: 0,
        status: AttemptStatus.EXTRA_GIVEN,
      }),
    ];
    expect(getAttemptsWaitingForExtra(attempts).map((a) => a.id)).toEqual([
      's1',
    ]);
  });

  it('keeps a waiting extra no attempt links to', () => {
    const attempts = [
      attempt({
        id: 'e1',
        attemptNumber: 1,
        type: AttemptType.EXTRA_ATTEMPT,
        status: AttemptStatus.EXTRA_GIVEN,
      }),
    ];
    expect(getAttemptsWaitingForExtra(attempts).map((a) => a.id)).toEqual([
      'e1',
    ]);
  });
});

describe('getNextExtraNumber', () => {
  const extra = (attemptNumber: number) =>
    attempt({ attemptNumber, type: AttemptType.EXTRA_ATTEMPT });

  it('starts at 1', () => {
    expect(getNextExtraNumber([attempt({ attemptNumber: 1 })])).toBe(1);
  });

  it('follows the highest extra, even with a gap', () => {
    expect(getNextExtraNumber([extra(2)])).toBe(3);
    expect(getNextExtraNumber([extra(1), extra(3)])).toBe(4);
  });
});

describe('sortByPosition', () => {
  it('sorts attempts and extras by the position they count for', () => {
    const e1 = attempt({
      id: 'e1',
      attemptNumber: 1,
      type: AttemptType.EXTRA_ATTEMPT,
    });
    const s1 = attempt({ id: 's1', attemptNumber: 1, replacedBy: 2 });
    const s2 = attempt({ id: 's2', attemptNumber: 2, replacedBy: 1 });
    const s3 = attempt({ id: 's3', attemptNumber: 3 });
    const e2 = attempt({
      id: 'e2',
      attemptNumber: 2,
      type: AttemptType.EXTRA_ATTEMPT,
    });

    expect(
      sortByPosition([s3, e1, s1], [s1, s2, s3, e1, e2]).map((a) => a.id),
    ).toEqual(['s1', 'e1', 's3']);
  });
});

describe('getAttemptPosition', () => {
  it('finds the position an extra in a chain counts for', () => {
    const e1 = attempt({
      id: 'e1',
      attemptNumber: 1,
      type: AttemptType.EXTRA_ATTEMPT,
      status: AttemptStatus.EXTRA_GIVEN,
    });
    const attempts = [
      attempt({ id: 's1', attemptNumber: 1 }),
      attempt({
        id: 's2',
        attemptNumber: 2,
        replacedBy: 1,
        status: AttemptStatus.EXTRA_GIVEN,
      }),
      e1,
    ];
    expect(getAttemptPosition(e1, attempts)).toBe(2);
  });
});

describe('isRedoNotStarted', () => {
  const granted = (
    id: string,
    attemptNumber: number,
    replacedBy: number | null = null,
  ) =>
    attempt({
      id,
      attemptNumber,
      replacedBy,
      status: AttemptStatus.EXTRA_GIVEN,
      extraGrantId: 'fresh',
    });

  it('is true while every attempt of the grant is waiting', () => {
    const attempts = [granted('s1', 1), granted('s2', 2)];
    expect(isRedoNotStarted(attempts, ['fresh'])).toBe(true);
  });

  it('is false once the first redo attempt is in', () => {
    const attempts = [granted('s1', 1, 1), granted('s2', 2)];
    expect(isRedoNotStarted(attempts, ['fresh'])).toBe(false);
  });

  it('is false for a redo on extras', () => {
    const attempts = [granted('s1', 1), granted('s2', 2)];
    expect(isRedoNotStarted(attempts, [])).toBe(false);
  });
});

describe('attemptTimeWithPenalty', () => {
  it('adds +2 penalties', () => {
    expect(attemptTimeWithPenalty({ value: 1000, penalty: 2 })).toBe(1200);
  });

  it('counts the time a DNF took', () => {
    expect(attemptTimeWithPenalty({ value: 1500, penalty: DNF_VALUE })).toBe(
      1500,
    );
  });

  it('counts nothing for a DNS', () => {
    expect(attemptTimeWithPenalty({ value: 0, penalty: DNS_VALUE })).toBe(0);
  });
});

describe('checkCutoff', () => {
  const cutoff = 6000;

  it('is not made by DNS attempts', () => {
    const attempts = [
      attempt({ attemptNumber: 1, value: 0, penalty: DNS_VALUE }),
      attempt({ attemptNumber: 2, value: 0, penalty: DNS_VALUE }),
    ];
    expect(checkCutoff(attempts, cutoff, 2)).toBe(false);
  });

  it('is made by an attempt under the cutoff', () => {
    const attempts = [
      attempt({ attemptNumber: 1, value: 0, penalty: DNS_VALUE }),
      attempt({ attemptNumber: 2, value: 5000, penalty: 2 }),
    ];
    expect(checkCutoff(attempts, cutoff, 2)).toBe(true);
  });
});

describe('getRoundResultText', () => {
  const times = (...values: [number, number?][]) =>
    values.map(([value, penalty = 0]) => ({ value, penalty }));

  it('averages the middle three of five', () => {
    expect(
      getRoundResultText(
        times([1100], [1250], [1300], [900], [1500, DNF_VALUE]),
        'a',
      ),
    ).toBe('Ao5: 12.17');
  });

  it('counts +2 into the average', () => {
    expect(
      getRoundResultText(times([1000, 2], [1000], [1000], [800], [1500]), 'a'),
    ).toBe('Ao5: 10.67');
  });

  it('is a DNF average with two unsolved attempts', () => {
    expect(
      getRoundResultText(
        times([1000], [0, DNS_VALUE], [1000], [1000], [1500, DNF_VALUE]),
        'a',
      ),
    ).toBe('Ao5: DNF');
  });

  it('rounds averages over ten minutes to the second', () => {
    expect(
      getRoundResultText(
        times([60040], [60080], [60090], [50000], [70000]),
        'a',
      ),
    ).toBe('Ao5: 10:01.00');
  });

  it('is a DNF mean with any unsolved attempt', () => {
    expect(
      getRoundResultText(times([1000], [1100], [1200, DNF_VALUE]), 'm'),
    ).toBe('Mo3: DNF');
    expect(getRoundResultText(times([1000], [1100], [1220]), 'm')).toBe(
      'Mo3: 11.07',
    );
  });

  it('shows the best single for best-of formats', () => {
    expect(
      getRoundResultText(times([2500, DNF_VALUE], [2137], [2200]), '3'),
    ).toBe('Best: 21.37');
    expect(getRoundResultText(times([0, DNS_VALUE]), '1')).toBe('Best: DNF');
  });

  it('shows the best single when the cutoff stopped the average', () => {
    expect(getRoundResultText(times([1500], [1600]), 'a')).toBe('Best: 15.00');
  });
});

describe('isSameAttemptResent', () => {
  const stored = {
    status: AttemptStatus.STANDARD,
    updatedById: null,
    value: 1234,
    originalTime: 12345,
    inspectionTime: 8000,
    penalty: 0,
    judgeId: 'judge-1',
    result: { personId: 'competitor-1' },
  };
  const sent = {
    value: 1234,
    valueMs: 12345,
    inspectionTime: 8000,
    penalty: 0,
    competitorId: 'competitor-1',
    judgeId: 'judge-1',
  };

  it('is true for the attempt sent again unchanged', () => {
    expect(isSameAttemptResent(stored, sent)).toBe(true);
  });

  it('is true when the server turned it into a DNF for the time limit', () => {
    expect(isSameAttemptResent({ ...stored, penalty: DNF_VALUE }, sent)).toBe(
      true,
    );
  });

  it.each([
    ['time', { value: 1235 }],
    ['exact time', { valueMs: 12346 }],
    ['inspection', { inspectionTime: 9000 }],
    ['penalty', { penalty: 2 }],
    ['competitor', { competitorId: 'competitor-2' }],
    ['judge', { judgeId: 'judge-2' }],
    ['missing judge', { judgeId: null }],
  ])('is false for another %s', (_, change) => {
    expect(isSameAttemptResent(stored, { ...sent, ...change })).toBe(false);
  });

  it('is false once someone edited it', () => {
    expect(
      isSameAttemptResent({ ...stored, updatedById: 'user-1' }, sent),
    ).toBe(false);
  });

  it('is false for an attempt waiting for a delegate', () => {
    expect(
      isSameAttemptResent(
        { ...stored, status: AttemptStatus.UNRESOLVED },
        sent,
      ),
    ).toBe(false);
  });
});

describe('getSingleAndAverage (SPEC-017)', () => {
  it('gives the best single and the Ao5 once five attempts are in', () => {
    expect(getSingleAndAverage([1210, 1030, 990, 1105, 1400], 'a')).toEqual({
      single: 990,
      average: 1115,
    });
  });

  it('has no average before the last attempt', () => {
    expect(getSingleAndAverage([1210, 1030, 990], 'a')).toEqual({
      single: 990,
      average: null,
    });
  });

  it('gives a Mo3 and a DNF single when nothing was solved', () => {
    expect(getSingleAndAverage([3010, 2950, 3100], 'm').average).toBe(3020);
    expect(getSingleAndAverage([DNF_VALUE, DNS_VALUE], '3').single).toBe(
      DNF_VALUE,
    );
  });
});
