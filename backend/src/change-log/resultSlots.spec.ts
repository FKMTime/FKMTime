import { AttemptStatus, AttemptType } from '../generated/prisma/client';
import { averageOf5Or3, bestOf, resultSlots, SlotRound } from './resultSlots';

let nextId = 0;

const attempt = (
  number: number,
  value: number,
  overrides: Partial<{
    type: AttemptType;
    status: AttemptStatus;
    penalty: number | null;
    replacedBy: number | null;
  }> = {},
) => ({
  id: `attempt-${nextId++}`,
  attemptNumber: number,
  value,
  type: AttemptType.STANDARD_ATTEMPT,
  status: AttemptStatus.STANDARD,
  penalty: 0,
  replacedBy: null,
  ...overrides,
});

const extra = (
  number: number,
  value: number,
  overrides: Parameters<typeof attempt>[2] = {},
) => attempt(number, value, { type: AttemptType.EXTRA_ATTEMPT, ...overrides });

const DNF = { penalty: -1 };
const DNS = { penalty: -2 };

const ao5: SlotRound = { format: 'a', cutoff: null };
const mo3: SlotRound = { format: 'm', cutoff: null };

describe('resultSlots', () => {
  it('has a slot per attempt of the format, null until done', () => {
    expect(resultSlots([], ao5, '333')).toEqual({
      slots: [null, null, null, null, null],
      best: null,
      average: null,
    });
    expect(resultSlots([attempt(1, 1123)], mo3, '666').slots).toEqual([
      1123,
      null,
      null,
    ]);
    for (const [format, length] of [
      ['1', 1],
      ['2', 2],
      ['3', 3],
      ['5', 5],
    ] as const) {
      expect(
        resultSlots([], { format, cutoff: null }, '333bf').slots,
      ).toHaveLength(length);
    }
  });

  it('adds +2 and encodes DNF and DNS', () => {
    const { slots } = resultSlots(
      [
        attempt(1, 1123),
        attempt(2, 987, { penalty: 2 }),
        attempt(3, 1500, DNF),
        attempt(4, 0, DNS),
        attempt(5, 1000, { penalty: null }),
      ],
      ao5,
      '333',
    );
    expect(slots).toEqual([1123, 1187, -1, -2, 1000]);
  });

  it('keeps each attempt in its own slot, whatever came in first', () => {
    const { slots } = resultSlots(
      [attempt(3, 1050), attempt(1, 1123)],
      ao5,
      '333',
    );
    expect(slots).toEqual([1123, null, 1050, null, null]);
  });

  it('leaves out attempts that are scrambled or unresolved', () => {
    const { slots, best } = resultSlots(
      [
        attempt(1, 1123, { status: AttemptStatus.UNRESOLVED }),
        attempt(2, 0, { status: AttemptStatus.SCRAMBLED }),
        attempt(3, 1050),
      ],
      ao5,
      '333',
    );
    expect(slots).toEqual([null, null, 1050, null, null]);
    expect(best).toBe(1050);
  });

  it('counts a resolved attempt as it now stands', () => {
    const { slots } = resultSlots(
      [attempt(1, 1123, { status: AttemptStatus.RESOLVED, penalty: 2 })],
      mo3,
      '333',
    );
    expect(slots).toEqual([1323, null, null]);
  });

  it('puts the extra that replaced an attempt in its slot', () => {
    const { slots } = resultSlots(
      [
        attempt(1, 1123),
        attempt(2, 3000, {
          status: AttemptStatus.EXTRA_GIVEN,
          replacedBy: 1,
        }),
        attempt(3, 1050),
        extra(1, 990),
      ],
      ao5,
      '333',
    );
    expect(slots).toEqual([1123, 990, 1050, null, null]);
  });

  it('follows extras that were themselves replaced', () => {
    const { slots } = resultSlots(
      [
        attempt(1, 1123, {
          status: AttemptStatus.EXTRA_GIVEN,
          replacedBy: 1,
        }),
        extra(1, 1400, { status: AttemptStatus.EXTRA_GIVEN, replacedBy: 2 }),
        extra(2, 1200, DNF),
      ],
      mo3,
      '333',
    );
    expect(slots).toEqual([-1, null, null]);
  });

  it('leaves a slot open while its extra is not done or unresolved', () => {
    const waiting = resultSlots(
      [
        attempt(1, 1123, {
          status: AttemptStatus.EXTRA_GIVEN,
          replacedBy: null,
        }),
        attempt(2, 1000),
      ],
      mo3,
      '333',
    );
    expect(waiting.slots).toEqual([null, 1000, null]);

    const unresolvedExtra = resultSlots(
      [
        attempt(1, 1123, { status: AttemptStatus.EXTRA_GIVEN, replacedBy: 1 }),
        extra(1, 1300, { status: AttemptStatus.UNRESOLVED }),
      ],
      mo3,
      '333',
    );
    expect(unresolvedExtra.slots).toEqual([null, null, null]);

    const extraWaitingForAnother = resultSlots(
      [
        attempt(1, 1123, { status: AttemptStatus.EXTRA_GIVEN, replacedBy: 1 }),
        extra(1, 1300, { status: AttemptStatus.EXTRA_GIVEN, replacedBy: null }),
      ],
      mo3,
      '333',
    );
    expect(extraWaitingForAnother.slots).toEqual([null, null, null]);
  });

  it('never fills a slot from an extra that replaced nothing', () => {
    const { slots } = resultSlots(
      [attempt(1, 1123), extra(1, 900)],
      mo3,
      '333',
    );
    expect(slots).toEqual([1123, null, null]);
  });

  it('skips a voided attempt', () => {
    const { slots } = resultSlots(
      [
        attempt(1, 1123, { status: AttemptStatus.EXTRA_GIVEN, replacedBy: 1 }),
        extra(1, 0, { status: AttemptStatus.VOIDED }),
      ],
      mo3,
      '333',
    );
    expect(slots).toEqual([0, null, null]);
  });

  describe('with a cutoff', () => {
    const round: SlotRound = {
      format: 'a',
      cutoff: { numberOfAttempts: 2, attemptResult: 6000 },
    };

    it('skips the rest once the attempts before it missed', () => {
      const result = resultSlots(
        [attempt(1, 6500), attempt(2, 7000, DNF)],
        round,
        '444',
      );
      expect(result).toEqual({
        slots: [6500, -1, 0, 0, 0],
        best: 6500,
        average: 0,
      });
    });

    it('needs a result better than the cutoff, not equal to it', () => {
      const { slots } = resultSlots(
        [attempt(1, 6000), attempt(2, 6100)],
        round,
        '444',
      );
      expect(slots).toEqual([6000, 6100, 0, 0, 0]);
    });

    it('counts +2 against the cutoff', () => {
      const { slots } = resultSlots(
        [attempt(1, 5900, { penalty: 2 }), attempt(2, 6100)],
        round,
        '444',
      );
      expect(slots).toEqual([6100, 6100, 0, 0, 0]);
    });

    it('opens the rest once one attempt made it', () => {
      const result = resultSlots(
        [attempt(1, 6500), attempt(2, 5900)],
        round,
        '444',
      );
      expect(result.slots).toEqual([6500, 5900, null, null, null]);
      expect(result.average).toBeNull();
    });

    it('waits while an attempt before it is open', () => {
      const { slots } = resultSlots(
        [
          attempt(1, 6500),
          attempt(2, 7000, { status: AttemptStatus.UNRESOLVED }),
        ],
        round,
        '444',
      );
      expect(slots).toEqual([6500, null, null, null, null]);
    });

    it('reads the value under either WCIF name', () => {
      const { slots } = resultSlots(
        [attempt(1, 6500)],
        { format: 'm', cutoff: { numberOfAttempts: 1, resultValue: 6000 } },
        '666',
      );
      expect(slots).toEqual([6500, 0, 0]);
    });
  });

  it('has no slots in a head-to-head round or one missing from the WCIF', () => {
    const attempts = [attempt(1, 1123), attempt(2, 1000)];
    const none = { slots: [], best: null, average: null };
    expect(resultSlots(attempts, { format: 'h', cutoff: null }, '333')).toEqual(
      none,
    );
    expect(resultSlots(attempts, null, '333')).toEqual(none);
  });

  it('computes a complete average of 5', () => {
    expect(
      resultSlots(
        [
          attempt(1, 1123),
          attempt(2, 987, { penalty: 2 }),
          attempt(3, 1050),
          attempt(4, 1500),
          attempt(5, 900),
        ],
        ao5,
        '333',
      ),
    ).toEqual({
      slots: [1123, 1187, 1050, 1500, 900],
      best: 900,
      // (1050 + 1123 + 1187) / 3
      average: 1120,
    });
  });
});

describe('bestOf', () => {
  it('is null until an attempt is known', () => {
    expect(bestOf([null, null, null])).toBeNull();
  });

  it('is the fastest solve', () => {
    expect(bestOf([1200, -1, null, 1100, -2])).toBe(1100);
  });

  it('is DNF without a solve, DNS when every attempt was one', () => {
    expect(bestOf([-1, -2, null])).toBe(-1);
    expect(bestOf([-2, -2, null])).toBe(-2);
  });

  it('ignores skipped slots', () => {
    expect(bestOf([-1, 6500, 0, 0, 0])).toBe(6500);
    expect(bestOf([-1, -1, 0, 0, 0])).toBe(-1);
  });
});

describe('averageOf5Or3', () => {
  it('is null until every slot is known', () => {
    expect(averageOf5Or3([1000, 1100, 1200, 1300, null], '333')).toBeNull();
    expect(averageOf5Or3([1000, null, 1200], '333')).toBeNull();
  });

  it('drops the best and the worst of 5', () => {
    expect(averageOf5Or3([1000, 1100, 1200, 1300, 5000], '333')).toBe(1200);
  });

  it('drops one DNF or DNS as the worst, is DNF with two', () => {
    expect(averageOf5Or3([1000, 1100, 1200, 1300, -1], '333')).toBe(1200);
    expect(averageOf5Or3([1000, 1100, 1200, -2, 1300], '333')).toBe(1200);
    expect(averageOf5Or3([1000, -1, 1200, -2, 1300], '333')).toBe(-1);
  });

  it('is DNF for a mean of 3 with any unsolved attempt', () => {
    expect(averageOf5Or3([1000, 1100, -1], '333')).toBe(-1);
    expect(averageOf5Or3([1000, 1100, -2], '666')).toBe(-1);
  });

  it('rounds to the centisecond, half up', () => {
    // 3001 / 3 = 1000.33
    expect(averageOf5Or3([1000, 1000, 1001], '333')).toBe(1000);
    // 3002 / 3 = 1000.67
    expect(averageOf5Or3([1000, 1001, 1001], '333')).toBe(1001);
    // (1001 + 1001 + 1002) / 3 = 1001.33
    expect(averageOf5Or3([999, 1001, 1001, 1002, 1500], '333')).toBe(1001);
  });

  it('rounds averages over 10 minutes to the second', () => {
    expect(averageOf5Or3([60040, 60070, 60100], '666')).toBe(60100);
    expect(averageOf5Or3([60010, 60020, 60030], '777')).toBe(60000);
  });

  it('rounds the exact average once, not to the centisecond first', () => {
    // 180149 / 3 = 60049.67: 600 s, where 60050 would round up to 601 s
    expect(averageOf5Or3([59950, 59999, 60200], '666')).toBe(60000);
    expect(averageOf5Or3([59950, 59999, 60200, 59000, 61000], '666')).toBe(
      60000,
    );
  });

  it('computes the mean of a best-of-3 round, as for blindfolded', () => {
    expect(
      resultSlots(
        [attempt(1, 3000), attempt(2, 3300), attempt(3, 3600)],
        { format: '3', cutoff: null },
        '333bf',
      ).average,
    ).toBe(3300);
  });

  it('has no average for one or two attempts, encoded as skipped', () => {
    expect(averageOf5Or3([1000], '333bf')).toBe(0);
    expect(averageOf5Or3([null, null], '333bf')).toBe(0);
  });

  it('scales the fewest moves mean by 100, without rounding to the second', () => {
    expect(averageOf5Or3([28, 30, 31], '333fm')).toBe(2967);
    expect(averageOf5Or3([28, -1, 31], '333fm')).toBe(-1);
  });

  it('has no average for multi-blind, encoded as skipped', () => {
    expect(averageOf5Or3([1000, 1100, 1200], '333mbf')).toBe(0);
  });

  it('is skipped when the cutoff was missed', () => {
    expect(averageOf5Or3([6500, -1, 0, 0, 0], '444')).toBe(0);
  });
});
