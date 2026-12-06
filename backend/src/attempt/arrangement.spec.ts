import { HttpException } from '@nestjs/common';

import {
  Attempt,
  AttemptStatus,
  AttemptType,
} from '../generated/prisma/client';
import { planArrangement, RequestedArrangement } from './arrangement';

const standard = (n: number, overrides: Partial<Attempt> = {}): Attempt =>
  ({
    id: `s${n}`,
    attemptNumber: n,
    type: AttemptType.STANDARD_ATTEMPT,
    status: AttemptStatus.STANDARD,
    replacedBy: null,
    statusBeforeGrant: null,
    penalty: 0,
    value: 1000 + n,
    ...overrides,
  }) as Attempt;

const extra = (n: number, overrides: Partial<Attempt> = {}): Attempt =>
  standard(n, { id: `e${n}`, type: AttemptType.EXTRA_ATTEMPT, ...overrides });

const redoneBy = (
  n: number,
  before: AttemptStatus = AttemptStatus.STANDARD,
) => ({
  replacedBy: n,
  status: AttemptStatus.EXTRA_GIVEN,
  statusBeforeGrant: before,
});

const waiting = { status: AttemptStatus.EXTRA_GIVEN, replacedBy: null };

const rounds = (...chains: string[][]): RequestedArrangement['attempts'] =>
  chains.map((chain) => ({ chain }));

const changesOf = (attempts: Attempt[], requested: RequestedArrangement) =>
  Object.fromEntries(
    planArrangement(attempts, requested).changes.map((c) => [
      c.attempt.id,
      { ...c.data, log: c.log },
    ]),
  );

const refusal = (attempts: Attempt[], requested: RequestedArrangement) => {
  try {
    planArrangement(attempts, requested);
  } catch (error) {
    if (error instanceof HttpException) {
      return { status: error.getStatus(), message: error.message };
    }
    throw error;
  }
  throw new Error('The arrangement was accepted');
};

describe('planArrangement', () => {
  it('changes nothing when the arrangement is the current one', () => {
    const attempts = [
      standard(1, redoneBy(1)),
      standard(2),
      extra(1, redoneBy(2)),
      extra(2),
    ];
    expect(
      planArrangement(attempts, {
        attempts: rounds(['s1', 'e1', 'e2'], ['s2']),
        notCounted: [],
      }),
    ).toEqual({ changes: [], countingChanged: false });
  });

  it('renumbers standard attempts moved to another position', () => {
    const attempts = [standard(1), standard(2), standard(3)];
    const requested = {
      attempts: rounds(['s2'], ['s1'], ['s3']),
      notCounted: [],
    };
    expect(planArrangement(attempts, requested).countingChanged).toBe(true);
    expect(changesOf(attempts, requested)).toEqual({
      s1: expect.objectContaining({
        attemptNumber: 2,
        log: 'Moved to attempt 2',
      }),
      s2: expect.objectContaining({
        attemptNumber: 1,
        log: 'Moved to attempt 1',
      }),
    });
  });

  it('swaps the order of extras within an attempt', () => {
    const attempts = [
      standard(1, redoneBy(1)),
      extra(1, redoneBy(2)),
      extra(2),
    ];
    const requested = { attempts: rounds(['s1', 'e2', 'e1']), notCounted: [] };
    expect(planArrangement(attempts, requested).countingChanged).toBe(true);
    expect(changesOf(attempts, requested)).toEqual({
      s1: expect.objectContaining({
        replacedBy: 2,
        log: 'Replaced by extra 2',
      }),
      e1: {
        attemptNumber: 1,
        replacedBy: null,
        status: AttemptStatus.STANDARD,
        statusBeforeGrant: AttemptStatus.STANDARD,
        log: 'Counts for attempt 1',
      },
      e2: {
        attemptNumber: 2,
        replacedBy: 1,
        status: AttemptStatus.EXTRA_GIVEN,
        statusBeforeGrant: AttemptStatus.STANDARD,
        log: 'Replaced by extra 1',
      },
    });
  });

  it('moves an extra to redo another attempt, keeping what that attempt was', () => {
    const attempts = [
      standard(1, redoneBy(1)),
      standard(2, { status: AttemptStatus.RESOLVED }),
      extra(1),
    ];
    expect(
      changesOf(attempts, {
        attempts: rounds(['s1'], ['s2', 'e1']),
        notCounted: [],
      }),
    ).toEqual({
      s1: {
        attemptNumber: 1,
        replacedBy: null,
        status: AttemptStatus.STANDARD,
        statusBeforeGrant: AttemptStatus.STANDARD,
        log: 'Counts for attempt 1',
      },
      s2: {
        attemptNumber: 2,
        replacedBy: 1,
        status: AttemptStatus.EXTRA_GIVEN,
        statusBeforeGrant: AttemptStatus.RESOLVED,
        log: 'Replaced by extra 1',
      },
    });
  });

  it('uses an earlier solve, so the later redos count for no attempt', () => {
    const attempts = [
      standard(1, redoneBy(1, AttemptStatus.RESOLVED)),
      extra(1, redoneBy(2)),
      extra(2),
    ];
    const requested = { attempts: rounds(['s1']), notCounted: ['e1', 'e2'] };
    expect(planArrangement(attempts, requested).countingChanged).toBe(true);
    expect(changesOf(attempts, requested)).toEqual({
      s1: expect.objectContaining({
        replacedBy: null,
        status: AttemptStatus.RESOLVED,
        log: 'Counts for attempt 1',
      }),
      e1: expect.objectContaining({
        replacedBy: null,
        status: AttemptStatus.STANDARD,
        log: 'Counts for no attempt',
      }),
    });
  });

  it('stops a redo that waits for an extra from waiting once it is not used', () => {
    const attempts = [standard(1, redoneBy(1)), extra(1, waiting)];
    expect(
      changesOf(attempts, { attempts: rounds(['s1']), notCounted: ['e1'] }),
    ).toEqual({
      s1: expect.objectContaining({ status: AttemptStatus.STANDARD }),
      e1: expect.objectContaining({
        replacedBy: null,
        status: AttemptStatus.STANDARD,
        log: 'Counts for no attempt',
      }),
    });
  });

  it('keeps an attempt waiting for its extra', () => {
    const attempts = [standard(1, waiting), standard(2)];
    const plan = planArrangement(attempts, {
      attempts: [{ chain: ['s2'] }, { chain: ['s1'], waitsForExtra: true }],
      notCounted: [],
    });
    expect(plan.changes.map((c) => [c.attempt.id, c.data])).toEqual([
      [
        's1',
        expect.objectContaining({
          attemptNumber: 2,
          status: AttemptStatus.EXTRA_GIVEN,
          replacedBy: null,
        }),
      ],
      ['s2', expect.objectContaining({ attemptNumber: 1 })],
    ]);
  });

  it('cancels a wait for an extra', () => {
    const attempts = [
      standard(1, { ...waiting, statusBeforeGrant: AttemptStatus.RESOLVED }),
    ];
    expect(
      changesOf(attempts, { attempts: rounds(['s1']), notCounted: [] }),
    ).toEqual({
      s1: expect.objectContaining({
        status: AttemptStatus.RESOLVED,
        log: 'Counts for attempt 1',
      }),
    });
  });

  it('refuses to make an attempt wait for an extra nobody gave', () => {
    expect(
      refusal([standard(1)], {
        attempts: [{ chain: ['s1'], waitsForExtra: true }],
        notCounted: [],
      }),
    ).toEqual({
      status: 400,
      message:
        "Attempt 1 isn't waiting for an extra. Use Give extra to give one",
    });
  });

  it.each([
    ['leaves out an attempt', { attempts: rounds(['s1']), notCounted: [] }],
    [
      'lists an attempt twice',
      { attempts: rounds(['s1'], ['s2']), notCounted: ['e1', 'e1'] },
    ],
    [
      'lists an attempt of another result',
      { attempts: rounds(['s1'], ['s2']), notCounted: ['other'] },
    ],
  ])('refuses an arrangement that %s', (_, requested) => {
    expect(
      refusal([standard(1), standard(2), extra(1)], requested).status,
    ).toBe(409);
  });

  it('refuses an attempt that starts with an extra', () => {
    expect(
      refusal([standard(1), extra(1)], {
        attempts: rounds(['e1', 's1']),
        notCounted: [],
      }),
    ).toEqual({
      status: 400,
      message: 'Each attempt must start with its standard attempt',
    });
  });

  it('refuses a standard attempt that counts for no attempt', () => {
    expect(
      refusal([standard(1), standard(2)], {
        attempts: rounds(['s1']),
        notCounted: ['s2'],
      }),
    ).toEqual({
      status: 400,
      message: 'Every attempt of the round must count',
    });
  });

  it.each([
    [
      AttemptStatus.UNRESOLVED,
      'Attempt 1 has an open incident. Resolve it first',
    ],
    [AttemptStatus.SCRAMBLED, 'Attempt 1 has no time yet'],
    [AttemptStatus.VOIDED, 'Attempt 1 is voided'],
  ])('refuses to give a %s attempt an extra', (status, message) => {
    expect(
      refusal([standard(1, { status }), extra(1)], {
        attempts: rounds(['s1', 'e1']),
        notCounted: [],
      }),
    ).toEqual({ status: 409, message });
  });

  it('moves an attempt with an open incident to another position', () => {
    const attempts = [
      standard(1, { status: AttemptStatus.UNRESOLVED }),
      standard(2),
    ];
    expect(
      Object.keys(
        changesOf(attempts, {
          attempts: rounds(['s2'], ['s1']),
          notCounted: [],
        }),
      ),
    ).toEqual(['s1', 's2']);
  });

  it('notices when two attempts trade their extras', () => {
    const attempts = [
      standard(1, redoneBy(1)),
      standard(2, redoneBy(2)),
      extra(1),
      extra(2),
    ];
    expect(
      planArrangement(attempts, {
        attempts: rounds(['s1', 'e2'], ['s2', 'e1']),
        notCounted: [],
      }).countingChanged,
    ).toBe(true);
  });
});
