import { AttemptStatus, StaffActivityStatus } from '../generated/prisma/client';
import {
  groupWork,
  WorkActivity,
  WorkAttempt,
  workMismatches,
} from './attendanceWork';

const at = (minute: number) => new Date(Date.UTC(2026, 10, 14, 10, minute));

const attempt = (overrides: Partial<WorkAttempt>): WorkAttempt => ({
  judgeId: null,
  scramblerId: null,
  status: AttemptStatus.STANDARD,
  value: 1000,
  originalTime: null,
  solvedAt: at(0),
  scrambledAt: null,
  result: { personId: 'competitor', roundId: '333-r1' },
  ...overrides,
});

const inGroup = (groupId: string) => () => groupId;

describe('groupWork', () => {
  it('measures time judging, not how many attempts', () => {
    const tenMinutes = 60_000;
    const work = groupWork(
      [
        // Two 10-minute 7x7 solves: 10:00 to 10:20
        attempt({
          judgeId: 'ada',
          value: tenMinutes,
          solvedAt: at(10),
          result: { personId: 'c1', roundId: '777-r1' },
        }),
        attempt({
          judgeId: 'ada',
          value: tenMinutes,
          solvedAt: at(20),
          result: { personId: 'c1', roundId: '777-r1' },
        }),
        // Ten 2-minute solves back to back: 10:00 to 10:20
        ...Array.from({ length: 10 }, (_, i) =>
          attempt({
            judgeId: 'ben',
            value: 12_000,
            solvedAt: at(2 * (i + 1)),
            result: { personId: 'c2', roundId: '777-r1' },
          }),
        ),
      ],
      inGroup('777-r1-g1'),
    );

    expect(work).toEqual([
      {
        personId: 'ada',
        groupId: '777-r1-g1',
        role: 'JUDGE',
        entries: 2,
        ms: 20 * 60_000,
      },
      {
        personId: 'ben',
        groupId: '777-r1-g1',
        role: 'JUDGE',
        entries: 10,
        ms: 20 * 60_000,
      },
    ]);
  });

  it('starts a DNF at its original time, and takes untimed events by entry only', () => {
    const work = groupWork(
      [
        attempt({
          judgeId: 'ada',
          value: -1,
          originalTime: 6000,
          solvedAt: at(5),
        }),
        // A multi-blind result is a score, not a time
        attempt({
          judgeId: 'ben',
          value: 970360001,
          solvedAt: at(5),
          result: { personId: 'c1', roundId: '333mbf-r1' },
        }),
      ],
      inGroup('g'),
    );
    expect(work.map((item) => item.ms)).toEqual([60_000, 0]);
  });

  it('skips attempts not yet solved, and those with no known group', () => {
    const work = groupWork(
      [
        attempt({ judgeId: 'ada', status: AttemptStatus.SCRAMBLED }),
        attempt({ judgeId: 'ben', solvedAt: null }),
        attempt({ scramblerId: 'cy', scrambledAt: at(1) }),
        attempt({ scramblerId: 'cy', scrambledAt: at(4) }),
      ],
      inGroup('g'),
    );
    expect(work).toEqual([
      {
        personId: 'cy',
        groupId: 'g',
        role: 'SCRAMBLER',
        entries: 2,
        ms: 3 * 60_000,
      },
    ]);
    expect(groupWork([attempt({ judgeId: 'ada' })], () => undefined)).toEqual(
      [],
    );
  });
});

describe('workMismatches', () => {
  const row = (overrides: Partial<WorkActivity>): WorkActivity => ({
    personId: 'ada',
    person: { name: 'Ada' },
    groupId: '333-r1-g1',
    role: 'JUDGE',
    status: StaffActivityStatus.PRESENT,
    isAssigned: true,
    ...overrides,
  });

  it('flags absent with entries, present without, and entries off the list', () => {
    const mismatches = workMismatches(
      [
        row({ personId: 'ada', status: StaffActivityStatus.ABSENT }),
        row({ personId: 'ben', person: { name: 'Ben' } }),
        row({ personId: 'cy', person: { name: 'Cy' } }),
        // No scrambler entries anywhere: nobody is flagged for it
        row({ personId: 'dee', person: { name: 'Dee' }, role: 'SCRAMBLER' }),
      ],
      [
        {
          personId: 'ada',
          groupId: '333-r1-g1',
          role: 'JUDGE',
          entries: 4,
          ms: 12 * 60_000,
        },
        {
          personId: 'cy',
          groupId: '333-r1-g1',
          role: 'JUDGE',
          entries: 5,
          ms: 20 * 60_000,
        },
        {
          personId: 'eve',
          groupId: '222-r1-g1',
          role: 'SCRAMBLER',
          entries: 8,
          ms: 6 * 60_000,
        },
      ],
      new Map([['eve', 'Eve']]),
    );

    expect(mismatches).toEqual([
      {
        kind: 'absentButWorked',
        personId: 'ada',
        personName: 'Ada',
        groupId: '333-r1-g1',
        role: 'JUDGE',
        status: StaffActivityStatus.ABSENT,
        entries: 4,
        minutes: 12,
      },
      {
        kind: 'presentWithoutEntries',
        personId: 'ben',
        personName: 'Ben',
        groupId: '333-r1-g1',
        role: 'JUDGE',
        status: null,
        entries: 0,
        minutes: 0,
      },
      {
        kind: 'notOnList',
        personId: 'eve',
        personName: 'Eve',
        groupId: '222-r1-g1',
        role: 'SCRAMBLER',
        status: null,
        entries: 8,
        minutes: 6,
      },
    ]);
  });
});
