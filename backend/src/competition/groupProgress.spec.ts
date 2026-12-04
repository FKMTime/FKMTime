import { Competition as Wcif } from 'wcif-helpers';

import {
  Attempt,
  AttemptStatus,
  AttemptType,
} from '../generated/prisma/client';
import {
  calculateGroupProgress,
  getExpectedAttempts,
  getGroupCompetitorIds,
} from './groupProgress';

let nextId = 0;
const attempt = (overrides: Partial<Attempt> = {}): Attempt =>
  ({
    id: `a${nextId++}`,
    attemptNumber: 1,
    replacedBy: null,
    type: AttemptType.STANDARD_ATTEMPT,
    status: AttemptStatus.STANDARD,
    penalty: 0,
    value: 1000,
    solvedAt: null,
    createdAt: new Date('2026-04-18T08:00:00Z'),
    ...overrides,
  }) as Attempt;

const standard = (count: number, value = 1000) =>
  Array.from({ length: count }, (_, i) =>
    attempt({ attemptNumber: i + 1, value }),
  );

const wcif = {
  events: [
    { id: '333', rounds: [{ id: '333-r1', format: 'a', cutoff: null }] },
    {
      id: '666',
      rounds: [
        {
          id: '666-r1',
          format: 'm',
          cutoff: { numberOfAttempts: 1, resultValue: 18000 },
        },
      ],
    },
  ],
  schedule: {
    venues: [
      {
        rooms: [
          {
            activities: [
              {
                id: 1,
                activityCode: '333-r1',
                childActivities: [
                  { id: 11, activityCode: '333-r1-g1', childActivities: [] },
                  { id: 12, activityCode: '333-r1-g2', childActivities: [] },
                ],
              },
              {
                id: 2,
                activityCode: '666-r1',
                childActivities: [
                  { id: 21, activityCode: '666-r1-g1', childActivities: [] },
                ],
              },
            ],
          },
        ],
      },
    ],
  },
  persons: [
    {
      registrantId: 1,
      assignments: [{ activityId: 11, assignmentCode: 'competitor' }],
    },
    {
      registrantId: 2,
      assignments: [{ activityId: 11, assignmentCode: 'competitor' }],
    },
    {
      registrantId: 3,
      assignments: [{ activityId: 11, assignmentCode: 'staff-judge' }],
    },
    {
      registrantId: 4,
      assignments: [{ activityId: 12, assignmentCode: 'competitor' }],
    },
    {
      registrantId: 5,
      assignments: [{ activityId: 21, assignmentCode: 'competitor' }],
    },
    {
      registrantId: 6,
      assignments: [{ activityId: 21, assignmentCode: 'competitor' }],
    },
  ],
} as unknown as Wcif;

describe('getGroupCompetitorIds', () => {
  it('returns competitors of the group, not its staff or other groups', () => {
    expect(getGroupCompetitorIds(wcif, '333-r1-g1')).toEqual([1, 2]);
  });
});

describe('getExpectedAttempts', () => {
  const cutoff = { numberOfAttempts: 2, resultValue: 1000 };

  it('expects the full format without a cutoff', () => {
    expect(getExpectedAttempts([], 5)).toBe(5);
  });

  it('expects the full format until the cutoff attempts are done', () => {
    expect(getExpectedAttempts(standard(1, 2000), 5, cutoff)).toBe(5);
  });

  it('stops at the cutoff when it was not made', () => {
    expect(getExpectedAttempts(standard(2, 2000), 5, cutoff)).toBe(2);
  });

  it('expects the full format when the cutoff was made', () => {
    const counting = [
      attempt({ attemptNumber: 1, value: 2000 }),
      attempt({ attemptNumber: 2, value: 900 }),
    ];
    expect(getExpectedAttempts(counting, 5, cutoff)).toBe(5);
  });

  it('counts +2 and ignores DNFs when checking the cutoff', () => {
    expect(
      getExpectedAttempts(
        [
          attempt({ attemptNumber: 1, value: 950, penalty: 2 }),
          attempt({ attemptNumber: 2, value: 500, penalty: -1 }),
        ],
        5,
        cutoff,
      ),
    ).toBe(2);
  });
});

describe('calculateGroupProgress', () => {
  it('counts entered and expected attempts for the group', () => {
    const progress = calculateGroupProgress(
      wcif,
      '333-r1-g1',
      new Map([
        [1, standard(5)],
        [2, standard(3)],
        // Not in this group
        [4, standard(5)],
      ]),
    );
    expect(progress).toEqual({
      groupId: '333-r1-g1',
      roundId: '333-r1',
      competitors: 2,
      finished: 1,
      entered: 8,
      expected: 10,
      expectedIsFinal: true,
      firstAttemptAt: '2026-04-18T08:00:00.000Z',
    });
  });

  it("starts the group's clock at its first attempt, solved or typed in", () => {
    const progress = calculateGroupProgress(
      wcif,
      '333-r1-g1',
      new Map([
        [
          1,
          [
            attempt({
              attemptNumber: 1,
              solvedAt: new Date('2026-04-18T09:02:00Z'),
              createdAt: new Date('2026-04-18T09:02:05Z'),
            }),
          ],
        ],
        // Typed in from paper, so only when it was entered
        [2, [attempt({ createdAt: new Date('2026-04-18T09:04:00Z') })]],
        // Another group's competitor solving earlier doesn't count
        [4, [attempt({ solvedAt: new Date('2026-04-18T08:00:00Z') })]],
      ]),
    );
    expect(progress.firstAttemptAt).toBe('2026-04-18T09:02:00.000Z');
  });

  it('has no first attempt before anyone solved', () => {
    expect(
      calculateGroupProgress(wcif, '333-r1-g1', new Map()).firstAttemptAt,
    ).toBeNull();
  });

  it('does not count unresolved or scrambled attempts', () => {
    const progress = calculateGroupProgress(
      wcif,
      '333-r1-g1',
      new Map([
        [
          1,
          [
            attempt({ attemptNumber: 1 }),
            attempt({ attemptNumber: 2, status: AttemptStatus.UNRESOLVED }),
            attempt({ attemptNumber: 3, status: AttemptStatus.SCRAMBLED }),
          ],
        ],
      ]),
    );
    expect(progress.entered).toBe(1);
  });

  it('counts an extra once it replaces the original attempt', () => {
    const withPendingExtra = [
      attempt({
        attemptNumber: 1,
        status: AttemptStatus.EXTRA_GIVEN,
        replacedBy: 1,
      }),
    ];
    const withExtraDone = [
      ...withPendingExtra,
      attempt({ attemptNumber: 1, type: AttemptType.EXTRA_ATTEMPT }),
    ];
    expect(
      calculateGroupProgress(
        wcif,
        '333-r1-g1',
        new Map([[1, withPendingExtra]]),
      ).entered,
    ).toBe(0);
    expect(
      calculateGroupProgress(wcif, '333-r1-g1', new Map([[1, withExtraDone]]))
        .entered,
    ).toBe(1);
  });

  it('shrinks the expected total for competitors who missed the cutoff', () => {
    const progress = calculateGroupProgress(
      wcif,
      '666-r1-g1',
      new Map([
        [5, standard(1, 20000)],
        [6, standard(1, 15000)],
      ]),
    );
    // 5 missed the 1-attempt cutoff (1 expected), 6 made it (3 expected)
    expect(progress).toMatchObject({ entered: 2, expected: 4 });
    // ...so 5 is finished after one attempt, 6 still has two to go
    expect(progress.finished).toBe(1);
    // Both are past the cutoff, so 4 is the final total
    expect(progress.expectedIsFinal).toBe(true);
  });

  it('does not call the total final while someone has not reached the cutoff', () => {
    const progress = calculateGroupProgress(
      wcif,
      '666-r1-g1',
      new Map([[5, standard(1, 20000)]]),
    );
    expect(progress.expectedIsFinal).toBe(false);
  });
});

describe('calculateGroupProgress in a head-to-head round', () => {
  const h2hWcif = {
    ...wcif,
    events: wcif.events.map((event) =>
      event.id === '333'
        ? {
            ...event,
            rounds: [{ id: '333-r1', format: 'h', cutoff: null }],
          }
        : event,
    ),
  } as unknown as Wcif;

  it('counts every attempt and calls nobody finished by count', () => {
    // Points go on past 5 attempts; the bracket says who is done
    const progress = calculateGroupProgress(
      h2hWcif,
      '333-r1-g1',
      new Map([
        [1, standard(7)],
        [2, standard(5)],
      ]),
    );
    expect(progress).toMatchObject({
      finished: 0,
      entered: 12,
      expected: 12,
      expectedIsFinal: false,
    });
  });
});
