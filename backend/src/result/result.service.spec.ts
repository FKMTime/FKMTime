import { AppGateway } from 'src/app.gateway';
import { AttemptEditLogService } from 'src/attempt-edit-log/attempt-edit-log.service';
import { CompetitionService } from 'src/competition/competition.service';
import { DbService } from 'src/db/db.service';
import { H2hMatchService } from 'src/h2h/h2hMatch.service';
import { PersonService } from 'src/person/person.service';
import { WcaService } from 'src/wca/wca.service';

import { logChanges } from '../change-log/changeLog';
import {
  AttemptStatus,
  AttemptType,
  SendingResultsFrequency,
  StaffActivityStatus,
  StaffRole,
} from '../generated/prisma/client';
import { storedWcifFrom, storedWcifOf } from '../test-utils/stored-wcif';
import { unusedDependency } from '../test-utils/unused-dependency';
import { getFinalExtraAttempt } from './helpers';
import { ResultService } from './result.service';

jest.mock('../change-log/changeLog', () => ({
  ...jest.requireActual('../change-log/changeLog'),
  logChanges: jest.fn(),
}));
jest.mock('../change-log/cascades', () => ({
  ...jest.requireActual('../change-log/cascades'),
  resultDeletionChanges: jest.fn(async (_db, ids: string[]) => ({
    result: ids,
  })),
}));

const competitionStub = {
  requestGroupChangeCheck: jest.fn(),
} as unknown as CompetitionService;

/** No attempt here was raced on a head-to-head point */
const noH2hPoints = () =>
  ({ assertNotRaced: jest.fn() }) as unknown as H2hMatchService;

describe('ResultService staffing checks', () => {
  const competed = {
    id: 'competed',
    resultId: 'alice-result',
    attemptNumber: 1,
    type: AttemptType.STANDARD_ATTEMPT,
    status: AttemptStatus.STANDARD,
    penalty: 0,
    solvedAt: new Date('2026-09-30T12:10:00Z'),
    result: { personId: 'alice', roundId: '333-r1', person: { name: 'Alice' } },
  };
  const staffed = {
    ...competed,
    id: 'staffed',
    resultId: 'bob-result',
    judgeId: 'alice',
    solvedAt: new Date('2026-09-30T12:05:00Z'),
    result: { personId: 'bob', roundId: '333-r1', person: { name: 'Bob' } },
  };
  let service: ResultService;
  let prisma: {
    attempt: { findMany: jest.Mock };
    result: { findUnique: jest.Mock };
    competition: { findFirstOrThrow: jest.Mock };
    staffActivity: { findMany: jest.Mock };
  };

  beforeEach(() => {
    prisma = {
      attempt: { findMany: jest.fn().mockResolvedValue([competed, staffed]) },
      result: {
        findUnique: jest.fn().mockResolvedValue({
          id: competed.resultId,
          roundId: '333-r1',
          attempts: [competed],
        }),
      },
      competition: {
        findFirstOrThrow: jest.fn().mockResolvedValue({ wcif: { events: [] } }),
      },
      staffActivity: {
        findMany: jest.fn().mockResolvedValue(
          ['alice', 'bob'].map((personId) => ({
            personId,
            groupId: '333-r1-g1',
            role: StaffRole.COMPETITOR,
            status: StaffActivityStatus.PRESENT,
          })),
        ),
      },
    };
    service = new ResultService(
      prisma as unknown as DbService,
      unusedDependency(),
      unusedDependency(),
      unusedDependency(),
      unusedDependency(),
      unusedDependency(),
      unusedDependency(),
      unusedDependency(),
      competitionStub,
      storedWcifFrom(prisma),
      noH2hPoints(),
    );
  });

  it.each([false, true])(
    'includes staffing checks without duplicating existing checks (existing: %s)',
    async (alreadyFlagged) => {
      prisma.attempt.findMany
        .mockResolvedValueOnce(
          alreadyFlagged ? [{ ...competed, inspectionTime: 16000 }] : [],
        )
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([]);
      const checks = await service.getResultsChecks('333-r1');
      expect(checks).toHaveLength(1);
      expect(checks[0]).toMatchObject({
        id: 'competed',
        staffingWarnings: [
          expect.objectContaining({
            role: 'JUDGE',
            staffedAttemptId: 'staffed',
          }),
        ],
        ...(alreadyFlagged ? { inspectionTime: 16000 } : {}),
      });
      expect(prisma.attempt.findMany).toHaveBeenLastCalledWith(
        expect.objectContaining({
          where: { result: { roundId: '333-r1' } },
        }),
      );
      expect(prisma.staffActivity.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            role: StaffRole.COMPETITOR,
            status: StaffActivityStatus.PRESENT,
            groupId: { startsWith: '333-r1-g' },
          },
        }),
      );
    },
  );

  it.each([
    ['a', 1],
    ['h', 0],
  ])(
    'flags inspection over 15 seconds only outside head-to-head rounds (format %s)',
    async (format, flagged) => {
      prisma.competition.findFirstOrThrow.mockResolvedValue({
        wcif: {
          events: [{ id: '333oh', rounds: [{ id: '333oh-r2', format }] }],
        },
      });
      // No inspection penalties in a head-to-head round (I4c6)
      const slow = {
        ...competed,
        inspectionTime: 16000,
        result: { ...competed.result, roundId: '333oh-r2' },
      };
      prisma.attempt.findMany
        .mockResolvedValue([])
        .mockResolvedValueOnce([slow]);
      const checks = await service.getResultsChecks('333oh-r2');
      expect(checks).toHaveLength(flagged);
    },
  );

  it('adds the same warning to the competitor result page', async () => {
    jest
      .spyOn(service, 'getRemainingAndUsedCumulativeLimit')
      .mockResolvedValue({ remaining: null, used: null });
    const result = await service.getResultById('alice-result');
    expect(result.attempts[0].staffingWarnings).toEqual([
      expect.objectContaining({ role: 'JUDGE', staffedAttemptId: 'staffed' }),
    ]);
  });
});

describe('ResultService submitted attempts', () => {
  const standard = (id: string, attemptNumber: number, value: number) => ({
    id,
    attemptNumber,
    value,
    penalty: 0,
    replacedBy: null,
    type: AttemptType.STANDARD_ATTEMPT,
    status: AttemptStatus.STANDARD,
  });
  const extra = (id: string, attemptNumber: number, value: number) => ({
    ...standard(id, attemptNumber, value),
    type: AttemptType.EXTRA_ATTEMPT,
  });
  const extraGiven = (attempt: object, replacedBy: number) => ({
    ...attempt,
    replacedBy,
    status: AttemptStatus.EXTRA_GIVEN,
  });

  let findMany: jest.Mock;
  let service: ResultService;

  const submittedIds = async (attempts: object[]) => {
    findMany.mockResolvedValue(attempts);
    const submitted = await service.getSubmittedAttempts('333bf-r1', 'person');
    return submitted.map((attempt) => attempt.id);
  };

  beforeEach(() => {
    findMany = jest.fn();
    service = new ResultService(
      { attempt: { findMany } } as unknown as DbService,
      unusedDependency(),
      unusedDependency(),
      { getExtra: getFinalExtraAttempt } as unknown as WcaService,
      unusedDependency(),
      unusedDependency(),
      unusedDependency(),
      unusedDependency(),
      competitionStub,
      unusedDependency(),
      noH2hPoints(),
    );
  });

  it('counts a resolved standard attempt', async () => {
    const ids = await submittedIds([
      standard('s1', 1, 1000),
      { ...standard('s2', 2, 2000), status: AttemptStatus.RESOLVED },
    ]);
    expect(ids).toEqual(['s1', 's2']);
  });

  it('counts a resolved extra that replaced an attempt', async () => {
    const ids = await submittedIds([
      extraGiven(standard('s1', 1, 1000), 1),
      { ...extra('e1', 1, 2000), status: AttemptStatus.RESOLVED },
    ]);
    expect(ids).toEqual(['e1']);
  });

  it('counts the resolved extra at the end of a chain', async () => {
    const ids = await submittedIds([
      extraGiven(standard('s1', 1, 1000), 1),
      extraGiven(extra('e1', 1, 2000), 2),
      { ...extra('e2', 2, 3000), status: AttemptStatus.RESOLVED },
    ]);
    expect(ids).toEqual(['e2']);
  });

  it('does not count unresolved attempts', async () => {
    const ids = await submittedIds([
      extraGiven(standard('s1', 1, 1000), 1),
      { ...extra('e1', 1, 2000), status: AttemptStatus.UNRESOLVED },
      { ...standard('s2', 2, 3000), status: AttemptStatus.UNRESOLVED },
    ]);
    expect(ids).toEqual([]);
  });

  it('does not count an extra still waiting to be done', async () => {
    const ids = await submittedIds([
      extraGiven(standard('s1', 1, 1000), 1),
      { ...extra('e1', 1, 2000), status: AttemptStatus.EXTRA_GIVEN },
    ]);
    expect(ids).toEqual([]);
  });

  it('adds resolved attempts to the time used across rounds', async () => {
    findMany
      .mockResolvedValueOnce([
        { ...standard('s1', 1, 1000), status: AttemptStatus.RESOLVED },
      ])
      .mockResolvedValueOnce([
        standard('s2', 1, 2000),
        { ...standard('s3', 2, 3000), status: AttemptStatus.UNRESOLVED },
      ]);
    await expect(
      service.getCumulativeSumForMultipleRounds('person', [
        '333bf-r1',
        '444bf-r1',
      ]),
    ).resolves.toBe(3000);
  });
});

describe('ResultService cumulative time limit of a result', () => {
  const serviceFor = (rounds: object[]) =>
    new ResultService(
      {
        result: {
          findUnique: jest.fn().mockResolvedValue({
            id: 'result-1',
            personId: 'person-1',
            roundId: '333mbf-r1',
          }),
        },
      } as unknown as DbService,
      unusedDependency(),
      unusedDependency(),
      unusedDependency(),
      unusedDependency(),
      unusedDependency(),
      unusedDependency(),
      unusedDependency(),
      competitionStub,
      storedWcifOf({ events: [{ id: '333mbf', rounds }] }),
      noH2hPoints(),
    );

  // Multi-blind has no time limit in the WCIF: its timeLimit is null
  it('has none in a round without a time limit', async () => {
    const service = serviceFor([{ id: '333mbf-r1', timeLimit: null }]);

    await expect(
      service.getRemainingAndUsedCumulativeLimit('result-1'),
    ).resolves.toEqual({ remaining: null, used: null });
  });

  it('has none in a round the WCIF no longer has', async () => {
    const service = serviceFor([]);

    await expect(
      service.getRemainingAndUsedCumulativeLimit('result-1'),
    ).resolves.toEqual({ remaining: null, used: null });
  });
});

describe('ResultService settling waiting extras', () => {
  const attempt = (overrides: object) => ({
    replacedBy: null,
    type: AttemptType.STANDARD_ATTEMPT,
    status: AttemptStatus.STANDARD,
    penalty: 0,
    value: 1500,
    ...overrides,
  });
  const extra = (id: string, attemptNumber: number) =>
    attempt({ id, attemptNumber, type: AttemptType.EXTRA_ATTEMPT });
  const replaced = (id: string, attemptNumber: number) =>
    attempt({
      id,
      attemptNumber,
      value: 1000,
      replacedBy: attemptNumber,
      status: AttemptStatus.EXTRA_GIVEN,
    });

  const settle = async (cutoff: object | null) => {
    const update = jest.fn().mockImplementation(async ({ data }) => data);
    const log = jest.fn();
    const prisma = {
      competition: {
        findFirst: jest.fn().mockResolvedValue({
          wcif: {
            events: [{ id: '333', rounds: [{ id: '333-r1', cutoff }] }],
          },
        }),
      },
      result: {
        findUnique: jest.fn().mockResolvedValue({
          roundId: '333-r1',
          attempts: [
            replaced('s1', 1),
            replaced('s2', 2),
            attempt({
              id: 's3',
              attemptNumber: 3,
              status: AttemptStatus.EXTRA_GIVEN,
            }),
            extra('e1', 1),
            extra('e2', 2),
          ],
        }),
      },
      attempt: { update },
      $transaction: jest.fn(async (work) => work(prisma)),
    };
    const service = new ResultService(
      prisma as unknown as DbService,
      unusedDependency(),
      unusedDependency(),
      unusedDependency(),
      unusedDependency(),
      unusedDependency(),
      { log } as unknown as AttemptEditLogService,
      unusedDependency(),
      competitionStub,
      storedWcifFrom(prisma),
      noH2hPoints(),
    );
    return {
      voided: await service.settleWaitingExtras('result-1'),
      update,
      log,
    };
  };

  it('voids and logs what a missed cutoff made unnecessary', async () => {
    const { voided, update, log } = await settle({
      numberOfAttempts: 2,
      resultValue: 1200,
    });

    expect(voided).toBe(1);
    expect(update).toHaveBeenCalledWith({
      where: { id: 's3' },
      data: { status: AttemptStatus.VOIDED },
    });
    expect(log).toHaveBeenCalledWith(
      expect.anything(),
      expect.any(Date),
      null,
      'No longer needed: cutoff not met',
      expect.objectContaining({ db: expect.anything() }),
    );
    expect(logChanges).toHaveBeenCalledWith(expect.anything(), {
      result: ['result-1'],
    });
  });

  it('leaves attempts alone in a round without a cutoff', async () => {
    (logChanges as jest.Mock).mockClear();
    const { voided, update } = await settle(null);

    expect(voided).toBe(0);
    expect(update).not.toHaveBeenCalled();
    expect(logChanges).not.toHaveBeenCalled();
  });
});

describe('ResultService next attempt during a redo', () => {
  const attempt = (
    id: string,
    attemptNumber: number,
    useFreshSet: boolean,
  ) => ({
    id,
    attemptNumber,
    replacedBy: null,
    type: AttemptType.STANDARD_ATTEMPT,
    status: AttemptStatus.EXTRA_GIVEN,
    extraGrant: { useFreshSet },
  });

  const nextAttempt = (attempts: object[]) => {
    const service = new ResultService(
      {
        result: {
          findUnique: jest
            .fn()
            .mockResolvedValue({ id: 'result-1', removedAt: null }),
        },
        attempt: { findMany: jest.fn().mockResolvedValue(attempts) },
      } as unknown as DbService,
      unusedDependency(),
      unusedDependency(),
      unusedDependency(),
      unusedDependency(),
      {
        getPersonByCardId: jest.fn().mockResolvedValue({ id: 'person-1' }),
      } as unknown as PersonService,
      unusedDependency(),
      unusedDependency(),
      competitionStub,
      unusedDependency(),
      noH2hPoints(),
    );
    return service.getNextAttemptData('card', '333-r1');
  };

  it('signs an extra and shows the normal scramble on a fresh set', async () => {
    const { scrambleData } = await nextAttempt([
      attempt('s2', 2, true),
      {
        ...attempt('s1', 1, true),
        replacedBy: 1,
      },
      {
        id: 'e1',
        attemptNumber: 1,
        replacedBy: null,
        type: AttemptType.EXTRA_ATTEMPT,
        status: AttemptStatus.STANDARD,
      },
    ]);

    expect(scrambleData).toEqual({
      num: 2,
      isExtra: true,
      scramble: { num: 2, isExtra: false },
    });
  });

  it('uses the extra scramble otherwise', async () => {
    const { scrambleData } = await nextAttempt([attempt('s1', 1, false)]);

    expect(scrambleData).toEqual({ num: 1, isExtra: true });
  });
});

describe('ResultService next attempt for a scanned card', () => {
  const serviceWith = (result: object | null) => {
    const db = {
      result: {
        findUnique: jest.fn().mockResolvedValue(result),
        upsert: jest.fn(),
      },
      attempt: { findMany: jest.fn().mockResolvedValue([]) },
    };
    const service = new ResultService(
      db as unknown as DbService,
      unusedDependency(),
      unusedDependency(),
      unusedDependency(),
      unusedDependency(),
      {
        getPersonByCardId: jest.fn().mockResolvedValue({ id: 'judge-1' }),
      } as unknown as PersonService,
      unusedDependency(),
      unusedDependency(),
      unusedDependency(),
      unusedDependency(),
      unusedDependency(),
    );
    return { service, db };
  };

  it('offers attempt 1 without creating a result for whoever scans', async () => {
    const { service, db } = serviceWith(null);

    const { scrambleData } = await service.getNextAttemptData('card', '333-r1');

    expect(scrambleData).toEqual({ num: 1, isExtra: false });
    expect(db.result.upsert).not.toHaveBeenCalled();
  });

  it('refuses a competitor removed from the round', async () => {
    const { service } = serviceWith({ id: 'result-1', removedAt: new Date() });

    await expect(
      service.getNextAttemptData('card', '333-r1'),
    ).rejects.toMatchObject({ status: 409 });
  });
});

describe('ResultService results to double check', () => {
  const attempts = (count: number) =>
    Array.from({ length: count }, (_, i) => ({
      id: `a${i + 1}`,
      attemptNumber: i + 1,
      value: 1500,
      penalty: 0,
      replacedBy: null,
      type: AttemptType.STANDARD_ATTEMPT,
      status: AttemptStatus.STANDARD,
    }));
  const person = (registrantId: number) => ({
    name: `Person ${registrantId}`,
    registrantId,
  });

  const serviceFor = (
    unchecked: Record<string, unknown>[],
    {
      rooms = [] as { currentGroupIds: string[]; startedGroupIds: string[] }[],
      stations = [] as { customGroupId: string }[],
    } = {},
  ) => {
    const findMany = jest
      .fn()
      .mockImplementation(async ({ where }) =>
        where.isDoubleChecked ? [{ id: 'checked' }] : unchecked,
      );
    return new ResultService(
      {
        competition: {
          findFirstOrThrow: jest.fn().mockResolvedValue({
            wcif: {
              events: [
                {
                  id: '333',
                  rounds: [{ id: '333-r1', format: 'a', cutoff: null }],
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
                              { id: 11, activityCode: '333-r1-g1' },
                              { id: 12, activityCode: '333-r1-g2' },
                            ],
                          },
                        ],
                      },
                    ],
                  },
                ],
              },
              persons: [1, 2, 3, 4].map((registrantId) => ({
                registrantId,
                assignments: [
                  {
                    activityId: registrantId === 4 ? 12 : 11,
                    assignmentCode: 'competitor',
                  },
                ],
              })),
            },
          }),
        },
        result: { findMany },
        room: { findMany: jest.fn().mockResolvedValue(rooms) },
        device: { findMany: jest.fn().mockResolvedValue(stations) },
      } as unknown as DbService,
      unusedDependency(),
      unusedDependency(),
      unusedDependency(),
      unusedDependency(),
      unusedDependency(),
      unusedDependency(),
      unusedDependency(),
      competitionStub,
      unusedDependency(),
      noH2hPoints(),
    );
  };

  it('counts only finished results towards the total', async () => {
    const service = serviceFor([
      { id: 'finished', person: person(1), attempts: attempts(5) },
      { id: 'solving', person: person(2), attempts: attempts(2) },
      { id: 'not-started', person: person(3), attempts: [] },
    ]);

    const data = await service.getResultsToDoubleCheckByRoundId('333-r1');

    expect(data.results.map((r) => r.id)).toEqual(['finished']);
    expect(data).toMatchObject({
      totalCount: 2,
      doubleCheckedCount: 1,
      notFinishedCount: 1,
    });
  });

  it('lists unfinished scorecards with their reason and missing attempts', async () => {
    const service = serviceFor([
      { id: 'stopped', person: person(1), attempts: attempts(2) },
      {
        id: 'extra',
        person: person(2),
        attempts: [
          ...attempts(1),
          { ...attempts(2)[1], status: AttemptStatus.EXTRA_GIVEN },
        ],
      },
      {
        id: 'incident',
        person: person(3),
        attempts: [{ ...attempts(1)[0], status: AttemptStatus.UNRESOLVED }],
      },
      { id: 'no-show', person: person(4), attempts: [] },
    ]);

    const { unfinished } =
      await service.getResultsToDoubleCheckByRoundId('333-r1');

    expect(
      unfinished.map(({ id, reason, missingAttemptNumbers, groupId }) => ({
        id,
        reason,
        missingAttemptNumbers,
        groupId,
      })),
    ).toEqual([
      {
        id: 'stopped',
        reason: 'missing',
        missingAttemptNumbers: [3, 4, 5],
        groupId: '333-r1-g1',
      },
      {
        id: 'extra',
        reason: 'extraWaiting',
        missingAttemptNumbers: [3, 4, 5],
        groupId: '333-r1-g1',
      },
      {
        id: 'incident',
        reason: 'unresolved',
        missingAttemptNumbers: [2, 3, 4, 5],
        groupId: '333-r1-g1',
      },
    ]);
  });

  it.each([
    [
      'in a room',
      { rooms: [{ currentGroupIds: ['333-r1-g1'], startedGroupIds: [] }] },
    ],
    ['on a station', { stations: [{ customGroupId: '333-r1-g1' }] }],
  ])(
    'marks a scorecard whose group is still running %s',
    async (_label, running) => {
      const service = serviceFor(
        [
          { id: 'g1', person: person(1), attempts: attempts(1) },
          { id: 'g2', person: person(4), attempts: attempts(1) },
        ],
        running,
      );

      const { unfinished } =
        await service.getResultsToDoubleCheckByRoundId('333-r1');

      expect(unfinished.map((u) => [u.id, u.reason])).toEqual([
        ['g1', 'groupRunning'],
        ['g2', 'missing'],
      ]);
    },
  );
});

describe('ResultService rounds with unfinished scorecards', () => {
  const wcif = {
    events: [
      {
        id: '333bf',
        rounds: [{ id: '333bf-r1', format: '3', cutoff: null }],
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
                  activityCode: '333bf-r1',
                  childActivities: [
                    { id: 11, activityCode: '333bf-r1-g1' },
                    { id: 12, activityCode: '333bf-r1-g2' },
                  ],
                },
              ],
            },
          ],
        },
      ],
    },
    persons: [],
  };
  const standard = (attemptNumber: number) => ({
    id: `a${attemptNumber}`,
    attemptNumber,
    value: 6000,
    penalty: 0,
    replacedBy: null,
    type: AttemptType.STANDARD_ATTEMPT,
    status: AttemptStatus.STANDARD,
  });
  const serviceWith = (room: {
    currentGroupIds: string[];
    startedGroupIds: string[];
  }) =>
    new ResultService(
      {
        room: { findMany: jest.fn().mockResolvedValue([room]) },
        device: { findMany: jest.fn().mockResolvedValue([]) },
        result: {
          findMany: jest.fn().mockResolvedValue([
            { roundId: '333bf-r1', attempts: [standard(1)] },
            { roundId: '333bf-r1', attempts: [standard(1), standard(2)] },
            { roundId: '333bf-r1', attempts: [1, 2, 3].map(standard) },
          ]),
        },
      } as unknown as DbService,
      unusedDependency(),
      unusedDependency(),
      unusedDependency(),
      unusedDependency(),
      unusedDependency(),
      unusedDependency(),
      unusedDependency(),
      competitionStub,
      storedWcifOf(wcif),
      noH2hPoints(),
    );

  it('counts the scorecards missing attempts once every group is over', async () => {
    const service = serviceWith({
      currentGroupIds: [],
      startedGroupIds: ['333bf-r1-g1', '333bf-r1-g2'],
    });

    expect(await service.getRoundsWithUnfinishedScorecards()).toEqual([
      { roundId: '333bf-r1', count: 2 },
    ]);
  });

  it.each([
    [
      'a group is still running',
      ['333bf-r1-g2'],
      ['333bf-r1-g1', '333bf-r1-g2'],
    ],
    ['a group has not started yet', [], ['333bf-r1-g1']],
  ])(
    'says nothing while %s',
    async (_label, currentGroupIds, startedGroupIds) => {
      const service = serviceWith({ currentGroupIds, startedGroupIds });

      expect(await service.getRoundsWithUnfinishedScorecards()).toEqual([]);
    },
  );
});

describe('ResultService removing a result (Regulation 9t)', () => {
  let stored: Record<string, any>;
  let service: ResultService;
  let sent: jest.Mock;
  let appGateway: { handleResultEntered: jest.Mock };

  beforeEach(() => {
    stored = {
      id: 'result-2',
      roundId: '333-r2',
      removedAt: null,
      removedByRulingOf: null,
      attempts: [{ status: AttemptStatus.STANDARD }],
    };
    const prisma = {
      result: {
        findUnique: jest.fn(async ({ where }) =>
          where.id === stored.id ? stored : null,
        ),
        update: jest.fn(async ({ data }) => {
          stored.removedAt = data.removedAt;
          stored.removedReason = data.removedReason;
        }),
      },
      competition: {
        findFirstOrThrow: jest.fn(async () => ({
          sendingResultsFrequency: 'AFTER_SOLVE',
        })),
      },
      $transaction: jest.fn(async (work) => work(prisma)),
    };
    appGateway = { handleResultEntered: jest.fn() };
    service = new ResultService(
      prisma as unknown as DbService,
      appGateway as unknown as AppGateway,
      unusedDependency(),
      unusedDependency(),
      unusedDependency(),
      unusedDependency(),
      unusedDependency(),
      unusedDependency(),
      competitionStub,
      storedWcifFrom(prisma),
      noH2hPoints(),
    );
    sent = jest.fn();
    service.sendResult = sent;
  });

  it('keeps the result, with its reason, and sends it empty', async () => {
    await service.removeResult('result-2', 'Score-taking mistake', 'user-1');

    expect(stored.removedAt).toBeInstanceOf(Date);
    expect(stored.removedReason).toBe('Score-taking mistake');
    expect(logChanges).toHaveBeenCalledWith(expect.anything(), {
      result: ['result-2'],
    });
    expect(sent).toHaveBeenCalledWith('result-2');
    expect(appGateway.handleResultEntered).toHaveBeenCalledWith('333-r2');
  });

  it('asks for a group change check once the result is removed', async () => {
    const request = competitionStub.requestGroupChangeCheck as jest.Mock;
    request.mockClear();
    await service.removeResult('result-2', undefined, 'user-1');
    expect(stored.removedAt).toBeInstanceOf(Date);
    expect(request).toHaveBeenCalledWith('333-r2');
  });

  it('brings it back and sends it again', async () => {
    await service.removeResult('result-2', undefined, 'user-1');
    sent.mockClear();

    await service.bringBackResult('result-2');

    expect(stored.removedAt).toBeNull();
    expect(sent).toHaveBeenCalledWith('result-2');
  });

  it('has nothing to remove in a first round', async () => {
    stored.roundId = '333-r1';

    await expect(
      service.removeResult('result-2', undefined, 'user-1'),
    ).rejects.toMatchObject({ status: 400 });
  });

  it('asks to resolve an open incident first', async () => {
    stored.attempts = [{ status: AttemptStatus.UNRESOLVED }];

    await expect(
      service.removeResult('result-2', undefined, 'user-1'),
    ).rejects.toMatchObject({ status: 409 });
  });

  it('points to the ruling for a result a ruling removed', async () => {
    stored.removedAt = new Date();
    stored.removedByRulingOf = { roundId: '333-r1' };

    await expect(service.bringBackResult('result-2')).rejects.toMatchObject({
      status: 409,
    });
  });

  it('refuses a removed result to whoever enters an attempt', async () => {
    jest
      .spyOn(service, 'getResultOrCreateIncludingRemoved')
      .mockResolvedValue({ ...stored, removedAt: new Date() } as never);

    await expect(
      service.getResultOrCreate('person-1', '333-r2'),
    ).rejects.toMatchObject({ status: 409 });
  });
});

describe('ResultService deleting a result', () => {
  type Row = {
    id: string;
    personId: string;
    groupId: string;
    role: StaffRole;
    isAssigned: boolean;
  };
  let rows: Row[];
  let prisma: {
    result: { findUnique: jest.Mock; delete: jest.Mock };
    staffActivity: {
      findMany: jest.Mock;
      update: jest.Mock;
      delete: jest.Mock;
    };
    competition: { findFirstOrThrow: jest.Mock };
    $transaction: jest.Mock;
  };
  let service: ResultService;

  const row = (id: string, groupId: string, isAssigned: boolean): Row => ({
    id,
    personId: 'person-1',
    groupId,
    role: StaffRole.COMPETITOR,
    isAssigned,
  });

  beforeEach(() => {
    rows = [
      row('r1-assigned', '333-r1-g1', true),
      row('r1-walk-in', '333-r1-g2', false),
      row('r10-assigned', '333-r10-g1', true),
      row('r10-walk-in', '333-r10-g2', false),
    ];
    prisma = {
      result: {
        findUnique: jest.fn(async () => ({
          id: 'result-1',
          personId: 'person-1',
          roundId: '333-r1',
          person: { wcaRegistrationId: null },
          attempts: [],
        })),
        delete: jest.fn(),
      },
      staffActivity: {
        // Filters like the database would, so a loose query returns what it
        // would really return
        findMany: jest.fn(
          async ({
            where,
          }: {
            where: {
              personId?: string;
              role?: StaffRole;
              groupId?: { startsWith: string };
            };
          }) =>
            rows.filter(
              (r) =>
                (!where.personId || r.personId === where.personId) &&
                (!where.role || r.role === where.role) &&
                (!where.groupId ||
                  r.groupId.startsWith(where.groupId.startsWith)),
            ),
        ),
        update: jest.fn(),
        delete: jest.fn(),
      },
      competition: {
        findFirstOrThrow: jest.fn(async () => ({
          wcaScoretakingSoftware: null,
          scoretakingToken: null,
        })),
      },
      $transaction: jest.fn(async (work) => work(prisma)),
    };
    service = new ResultService(
      prisma as unknown as DbService,
      unusedDependency(),
      unusedDependency(),
      unusedDependency(),
      unusedDependency(),
      unusedDependency(),
      unusedDependency(),
      unusedDependency(),
      competitionStub,
      storedWcifFrom(prisma),
      noH2hPoints(),
    );
  });

  it('resets their groups in that round and leaves round 10 alone', async () => {
    await service.deleteResultById('result-1');

    expect(prisma.staffActivity.update).toHaveBeenCalledTimes(1);
    expect(prisma.staffActivity.update).toHaveBeenCalledWith({
      where: { id: 'r1-assigned' },
      data: { status: StaffActivityStatus.ABSENT },
    });
    expect(prisma.staffActivity.delete).toHaveBeenCalledTimes(1);
    expect(prisma.staffActivity.delete).toHaveBeenCalledWith({
      where: { id: 'r1-walk-in' },
    });
    expect(prisma.result.delete).toHaveBeenCalledWith({
      where: { id: 'result-1' },
    });
    expect(logChanges).toHaveBeenCalledWith(expect.anything(), {
      staffActivity: ['r1-assigned', 'r1-walk-in'],
    });
    expect(logChanges).toHaveBeenCalledWith(expect.anything(), {
      result: ['result-1'],
    });
  });
});

describe('ResultService assigning DNS to the remaining attempts', () => {
  const attempt = (
    attemptNumber: number,
    extra: Record<string, unknown> = {},
  ) => ({
    id: `a${attemptNumber}`,
    resultId: 'result-1',
    attemptNumber,
    type: AttemptType.STANDARD_ATTEMPT,
    status: AttemptStatus.STANDARD,
    replacedBy: null,
    penalty: 0,
    value: 1500,
    ...extra,
  });

  const setup = ({
    sendingResultsFrequency = SendingResultsFrequency.AFTER_SOLVE as SendingResultsFrequency,
    results = [
      {
        id: 'result-1',
        roundId: '333-r1',
        person: { name: 'Alice', registrantId: 1 },
        attempts: [attempt(1)],
      },
    ] as Record<string, any>[],
    round = { id: '333-r1', format: 'a', cutoff: null } as Record<
      string,
      unknown
    >,
  } = {}) => {
    const request = competitionStub.requestGroupChangeCheck as jest.Mock;
    request.mockClear();
    const created: { resultId: string; attemptNumber: number }[] = [];
    const logged: [string | null, string][] = [];
    const prisma: Record<string, any> = {
      result: {
        findUnique: jest.fn(
          async ({ where }) => results.find((r) => r.id === where.id) ?? null,
        ),
        findMany: jest.fn(async ({ where }) =>
          results.filter((r) => where.id.in.includes(r.id)),
        ),
        update: jest.fn(async ({ where, data }) => {
          const result = results.find((r) => r.id === where.id)!;
          Object.assign(result, { isDoubleChecked: data.isDoubleChecked });
          return result;
        }),
      },
      attempt: {
        findMany: jest.fn(
          async ({ where }) =>
            results.find((r) => r.id === where.resultId)!.attempts,
        ),
        update: jest.fn(async ({ where, data }) => {
          const updated = results
            .flatMap((r) => r.attempts)
            .find((a) => a.id === where.id);
          Object.assign(updated, data);
          return updated;
        }),
        create: jest.fn(async ({ data }) => {
          expect(request).not.toHaveBeenCalled();
          created.push({
            resultId: data.result.connect.id,
            attemptNumber: data.attemptNumber,
          });
          return data;
        }),
      },
      competition: {
        findFirstOrThrow: jest.fn().mockResolvedValue({
          sendingResultsFrequency,
          wcif: {
            events: [{ id: '333', rounds: [round] }],
            schedule: { venues: [] },
            persons: [],
          },
        }),
      },
    };
    prisma.$transaction = jest.fn(async (work) => work(prisma));
    prisma.$executeRaw = jest.fn(async () => 0);
    const appGateway = { handleResultEntered: jest.fn() };
    const service = new ResultService(
      prisma as unknown as DbService,
      appGateway as unknown as AppGateway,
      unusedDependency(),
      unusedDependency(),
      unusedDependency(),
      unusedDependency(),
      {
        log: jest.fn(async (_snapshot, _at, userId, comment) => {
          logged.push([userId, comment]);
        }),
      } as unknown as AttemptEditLogService,
      unusedDependency(),
      competitionStub,
      storedWcifFrom(prisma),
      noH2hPoints(),
    );
    const sendResult = jest
      .spyOn(service, 'sendResult')
      .mockResolvedValue({ message: 'Sent' });
    return {
      service,
      prisma,
      created,
      logged,
      request,
      sendResult,
      appGateway,
      results,
    };
  };

  it('asks for a group change check once the DNS attempts are saved', async () => {
    const { service, created, request } = setup();

    await service.assignDnsOnRemainingAttempts('result-1', 'user-1');

    expect(created.map((c) => c.attemptNumber)).toEqual([2, 3, 4, 5]);
    expect(request).toHaveBeenCalledWith('333-r1');
  });

  it('logs each DNS attempt as assigned by the user who confirmed it', async () => {
    const { service, logged } = setup();

    await service.assignDnsOnRemainingAttempts('result-1', 'user-1');

    expect(logged).toEqual(
      Array.from({ length: 4 }, () => ['user-1', 'DNS auto-assigned']),
    );
  });

  it('sends the result with its DNS attempts to live results', async () => {
    const { service, sendResult, created } = setup();
    let savedAtSend = 0;
    sendResult.mockImplementation(async () => {
      savedAtSend = created.length;
      return { message: 'Sent' };
    });

    await service.assignDnsOnRemainingAttempts('result-1', 'user-1');

    expect(savedAtSend).toBe(4);
    expect(sendResult).toHaveBeenCalledTimes(1);
    expect(sendResult).toHaveBeenCalledWith('result-1');
  });

  it('sends nothing when the competition never sends results', async () => {
    const { service, sendResult } = setup({
      sendingResultsFrequency: SendingResultsFrequency.NEVER,
    });

    await service.assignDnsOnRemainingAttempts('result-1', 'user-1');

    expect(sendResult).not.toHaveBeenCalled();
  });

  it('fills only up to the cutoff while the competitor has not made it', async () => {
    const { service, created } = setup({
      round: {
        id: '333-r1',
        format: 'a',
        cutoff: { numberOfAttempts: 2, attemptResult: 1000, resultValue: 1000 },
      },
    });

    await service.assignDnsOnRemainingAttempts('result-1', 'user-1');

    // 15.00 is over the 10.00 cutoff: attempt 2 as DNS finishes the result
    expect(created.map((c) => c.attemptNumber)).toEqual([2]);
  });

  it('refuses a result with no attempts left', async () => {
    const { service, created } = setup({
      results: [
        {
          id: 'result-1',
          roundId: '333-r1',
          attempts: [1, 2, 3, 4, 5].map((n) => attempt(n)),
        },
      ],
    });

    await expect(
      service.assignDnsOnRemainingAttempts('result-1', 'user-1'),
    ).rejects.toMatchObject({ message: 'No attempts left' });
    expect(created).toEqual([]);
  });

  describe('from double check', () => {
    it('saves the checked attempts, fills and double-checks, sending once', async () => {
      const { service, created, sendResult, results, prisma, logged } = setup();

      await service.assignDnsOnRemainingAttempts('result-1', 'user-1', {
        doubleCheck: true,
        attempts: [{ ...attempt(1), penalty: 2 } as never],
      });

      expect(prisma.attempt.update).toHaveBeenCalledWith({
        where: { id: 'a1', resultId: 'result-1' },
        data: { penalty: 2, value: 1500 },
      });
      expect(created.map((c) => c.attemptNumber)).toEqual([2, 3, 4, 5]);
      expect(results[0].isDoubleChecked).toBe(true);
      expect(logged[0]).toEqual(['user-1', 'Double checked']);
      expect(sendResult).toHaveBeenCalledTimes(1);
    });

    it.each([
      ['an extra still waiting', { status: AttemptStatus.EXTRA_GIVEN }],
      ['an unresolved attempt', { status: AttemptStatus.UNRESOLVED }],
    ])('refuses a result with %s', async (_label, extra) => {
      const { service, created, sendResult } = setup({
        results: [
          {
            id: 'result-1',
            roundId: '333-r1',
            attempts: [attempt(1), attempt(2, extra)],
          },
        ],
      });

      await expect(
        service.assignDnsOnRemainingAttempts('result-1', 'user-1', {
          doubleCheck: true,
          attempts: [attempt(1), attempt(2)] as never,
        }),
      ).rejects.toMatchObject({ status: 400 });
      expect(created).toEqual([]);
      expect(sendResult).not.toHaveBeenCalled();
    });
  });

  it('turns a scrambled attempt never solved into the DNS', async () => {
    const { service, created, prisma } = setup({
      results: [
        {
          id: 'result-1',
          roundId: '333-r1',
          attempts: [
            attempt(1),
            attempt(2, { status: AttemptStatus.SCRAMBLED, value: 0 }),
          ],
        },
      ],
    });

    await service.assignDnsOnRemainingAttempts('result-1', 'user-1');

    expect(prisma.attempt.update).toHaveBeenCalledWith({
      where: { id: 'a2' },
      data: expect.objectContaining({
        status: AttemptStatus.STANDARD,
        penalty: -2,
      }),
    });
    expect(created.map((c) => c.attemptNumber)).toEqual([3, 4, 5]);
  });

  describe('from double check, more', () => {
    it('sends the double-checked result even when results are never sent', async () => {
      const { service, sendResult } = setup({
        sendingResultsFrequency: SendingResultsFrequency.NEVER,
      });

      await service.assignDnsOnRemainingAttempts('result-1', 'user-1', {
        doubleCheck: true,
        attempts: [attempt(1)] as never,
      });

      expect(sendResult).toHaveBeenCalledTimes(1);
    });

    it('refuses when an attempt came in since the scorecard was opened', async () => {
      const { service, created, results } = setup({
        results: [
          {
            id: 'result-1',
            roundId: '333-r1',
            attempts: [attempt(1), attempt(2)],
          },
        ],
      });

      await expect(
        service.assignDnsOnRemainingAttempts('result-1', 'user-1', {
          doubleCheck: true,
          attempts: [attempt(1)] as never,
        }),
      ).rejects.toMatchObject({ status: 409 });
      expect(created).toEqual([]);
      expect(results[0].isDoubleChecked).toBeUndefined();
    });
  });

  describe('for several results of a round', () => {
    const two = () => [
      {
        id: 'result-1',
        roundId: '333-r1',
        person: { name: 'Alice', registrantId: 1 },
        attempts: [attempt(1)],
      },
      {
        id: 'result-2',
        roundId: '333-r1',
        person: { name: 'Bob', registrantId: 2 },
        attempts: [1, 2, 3].map((n) => ({ ...attempt(n), id: `b${n}` })),
      },
    ];

    it('fills each, sends each once, and leaves them to be double-checked', async () => {
      const { service, created, sendResult, results, appGateway } = setup({
        results: two(),
      });

      await service.assignDnsOnRemainingAttemptsInRound(
        '333-r1',
        ['result-1', 'result-2'],
        'user-1',
      );

      expect(created).toEqual([
        { resultId: 'result-1', attemptNumber: 2 },
        { resultId: 'result-1', attemptNumber: 3 },
        { resultId: 'result-1', attemptNumber: 4 },
        { resultId: 'result-1', attemptNumber: 5 },
        { resultId: 'result-2', attemptNumber: 4 },
        { resultId: 'result-2', attemptNumber: 5 },
      ]);
      expect(sendResult.mock.calls).toEqual([['result-1'], ['result-2']]);
      expect(logChanges).toHaveBeenCalledWith(expect.anything(), {
        result: ['result-1', 'result-2'],
      });
      expect(results.every((r) => !r.isDoubleChecked)).toBe(true);
      expect(appGateway.handleResultEntered).toHaveBeenCalledTimes(1);
    });

    it('fills none when one is refused, naming who and why', async () => {
      const results = two();
      results[1].attempts = [1, 2, 3, 4, 5].map((n) => attempt(n));
      const { service, created, sendResult } = setup({ results });

      await expect(
        service.assignDnsOnRemainingAttemptsInRound(
          '333-r1',
          ['result-1', 'result-2'],
          'user-1',
        ),
      ).rejects.toMatchObject({
        message: 'Nothing was filled. Bob (2): No attempts left',
      });
      expect(created).toEqual([]);
      expect(sendResult).not.toHaveBeenCalled();
    });

    it('refuses a result from another round', async () => {
      const results = two();
      results[1].roundId = '333-r2';
      const { service, created } = setup({ results });

      await expect(
        service.assignDnsOnRemainingAttemptsInRound(
          '333-r1',
          ['result-1', 'result-2'],
          'user-1',
        ),
      ).rejects.toMatchObject({ message: expect.stringContaining('Bob (2)') });
      expect(created).toEqual([]);
    });
  });
});

describe('ResultService sending where the WCA setting says', () => {
  const setup = (
    wcaScoretakingSoftware: string | null,
    eventId = '333',
    scoretakingToken: string | null = 'token',
  ) => {
    const prisma = {
      competition: {
        findFirstOrThrow: jest.fn().mockResolvedValue({
          wcaScoretakingSoftware,
          scoretakingToken,
          cubingContestsToken: 'cc-token',
          wcif: {
            events: [
              {
                id: '333',
                rounds: [
                  { id: '333-r1', format: 'a' },
                  { id: '333-r2', format: 'h' },
                ],
              },
            ],
          },
        }),
      },
    };
    const wcaService = {
      enterWholeScorecardToWcaLive: jest.fn().mockResolvedValue({}),
      enterRoundToWcaLive: jest.fn().mockResolvedValue({}),
    };
    const contestsService = {
      enterWholeScorecardToCubingContests: jest.fn().mockResolvedValue({}),
    };
    const integratedLiveService = {
      markDirty: jest.fn().mockResolvedValue(undefined),
      sendRoundNow: jest.fn().mockResolvedValue({}),
    };
    const service = new ResultService(
      prisma as unknown as DbService,
      unusedDependency(),
      unusedDependency(),
      wcaService as unknown as WcaService,
      contestsService as never,
      unusedDependency(),
      unusedDependency(),
      integratedLiveService as never,
      competitionStub,
      storedWcifFrom(prisma),
      noH2hPoints(),
    );
    service.getResultById = jest.fn().mockResolvedValue({
      id: 'result-1',
      eventId,
      roundId: `${eventId}-r1`,
      attempts: [],
    });
    service.getAllResultsByRound = jest.fn().mockResolvedValue([]);
    return { service, wcaService, contestsService, integratedLiveService };
  };

  it('sends a head-to-head result nowhere, whatever the WCA says', async () => {
    const { service, wcaService } = setup('wca_live');
    (service.getResultById as jest.Mock).mockResolvedValue({
      id: 'result-1',
      eventId: '333',
      roundId: '333-r2',
      attempts: [],
    });

    const reply = await service.sendResult('result-1');

    expect(wcaService.enterWholeScorecardToWcaLive).not.toHaveBeenCalled();
    expect(reply).toMatchObject({ sent: false });
  });

  it('sends a head-to-head round nowhere, whatever the WCA says', async () => {
    const { service, integratedLiveService } = setup('internal');

    const reply = await service.sendRound('333-r2');

    expect(integratedLiveService.sendRoundNow).not.toHaveBeenCalled();
    expect(reply).toMatchObject({ sent: false });
  });

  it('sends to WCA Live when the WCA says wca_live', async () => {
    const { service, wcaService } = setup('wca_live');

    await service.sendResult('result-1');

    expect(wcaService.enterWholeScorecardToWcaLive).toHaveBeenCalled();
  });

  it('queues the result for WCA Integrated Live Results when the WCA says internal', async () => {
    const { service, wcaService, integratedLiveService } = setup('internal');

    await service.sendResult('result-1');

    expect(integratedLiveService.markDirty).toHaveBeenCalledWith(['result-1']);
    expect(wcaService.enterWholeScorecardToWcaLive).not.toHaveBeenCalled();
  });

  it('sends nowhere when the WCA says external', async () => {
    const { service, wcaService, integratedLiveService } = setup('external');

    const reply = await service.sendResult('result-1');

    expect(wcaService.enterWholeScorecardToWcaLive).not.toHaveBeenCalled();
    expect(integratedLiveService.markDirty).not.toHaveBeenCalled();
    expect(reply).toMatchObject({ sent: false });
  });

  it('keeps sending to WCA Live before the first read when a token is set', async () => {
    const { service, wcaService } = setup(null);

    await service.sendResult('result-1');

    expect(wcaService.enterWholeScorecardToWcaLive).toHaveBeenCalled();
  });

  it('sends unofficial events to Cubing Contests whatever the WCA says', async () => {
    const { service, wcaService, contestsService } = setup(
      'internal',
      'mirror',
    );

    await service.sendResult('result-1');

    expect(
      contestsService.enterWholeScorecardToCubingContests,
    ).toHaveBeenCalled();
    expect(wcaService.enterWholeScorecardToWcaLive).not.toHaveBeenCalled();
  });
});

describe('ResultService personal best before a live round (SPEC-017)', () => {
  const solve = (attemptNumber: number, value: number) => ({
    id: `a${attemptNumber}`,
    attemptNumber,
    value,
    penalty: 0,
    replacedBy: null,
    type: AttemptType.STANDARD_ATTEMPT,
    status: AttemptStatus.STANDARD,
  });
  const result = (roundId: string, values: number[]) => ({
    roundId,
    attempts: values.map((value, i) => solve(i + 1, value)),
  });
  const wcif = {
    events: [
      {
        id: '333',
        rounds: [1, 2, 3].map((n) => ({ id: `333-r${n}`, format: 'a' })),
      },
    ],
    persons: [
      {
        registrantId: 7,
        personalBests: [
          { eventId: '333', type: 'single', best: 1050 },
          { eventId: '333', type: 'average', best: 1300 },
        ],
      },
    ],
  } as unknown as Parameters<ResultService['getLivePersonalBest']>[3];

  let findMany: jest.Mock;
  let service: ResultService;

  beforeEach(() => {
    findMany = jest.fn();
    service = new ResultService(
      { result: { findMany } } as unknown as DbService,
      unusedDependency(),
      unusedDependency(),
      unusedDependency(),
      unusedDependency(),
      unusedDependency(),
      unusedDependency(),
      unusedDependency(),
      competitionStub,
      unusedDependency(),
      noH2hPoints(),
    );
  });

  it("lowers the WCIF's bests by the event's earlier rounds only", async () => {
    findMany.mockResolvedValue([
      result('333-r1', [1100, 1000, 1200, 1300, 1400]),
      // A later round, e.g. after a delegate moved the competitor back
      result('333-r3', [800, 800, 800, 800, 800]),
    ]);

    await expect(
      service.getLivePersonalBest('person-1', 7, '333-r2', wcif),
    ).resolves.toEqual({ single: 1000, average: 1200 });
    expect(findMany).toHaveBeenCalledWith({
      where: {
        personId: 'person-1',
        eventId: '333',
        roundId: { not: '333-r2' },
      },
      include: { attempts: true },
    });
  });

  it('uses only earlier rounds for a person created on site', async () => {
    findMany.mockResolvedValue([result('333-r1', [1500, 1600, 1700])]);

    await expect(
      service.getLivePersonalBest('person-2', null, '333-r2', wcif),
    ).resolves.toEqual({ single: 1500, average: null });
  });
});
