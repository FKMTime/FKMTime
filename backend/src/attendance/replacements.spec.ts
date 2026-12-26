import { StaffActivityStatus, StaffRole } from '../generated/prisma/client';
import { GroupSlot } from './attendanceStatistics';
import {
  findReplacements,
  groupsClash,
  GroupTimes,
  isReplacementRole,
  ReplacementPerson,
  ReplacementRow,
  Replacements,
  ReplacementsInput,
  startsSoonAfter,
} from './replacements';

const DAY = '2030-05-04';
const at = (time: string, date = DAY) => Date.parse(`${date}T${time}:00Z`);

const MAIN = '0/1';
const SIDE = '0/2';

const slot = (
  start: string,
  end: string,
  room = MAIN,
  date = DAY,
): GroupSlot => ({
  start: at(start, date),
  end: at(end, date),
  date,
  timeZone: 'UTC',
  room,
});

const GROUP = '333-r1-g2';
const SAME_TIME = '444-r1-g1';
const RIGHT_AFTER = '222-r1-g1';
const LATER = 'pyram-r1-g1';
const EARLIER = '333-r1-g1';
const TOMORROW = 'skewb-r1-g1';

const times = (over: Partial<GroupTimes> = {}): GroupTimes => ({
  slots: new Map([
    [EARLIER, slot('09:30', '10:00')],
    [GROUP, slot('10:00', '10:30')],
    [SAME_TIME, slot('10:15', '10:45', SIDE)],
    [RIGHT_AFTER, slot('10:45', '11:15')],
    [LATER, slot('14:00', '14:30')],
    [TOMORROW, slot('10:00', '10:30', MAIN, '2030-05-05')],
  ]),
  running: new Set([GROUP]),
  started: new Set([EARLIER, GROUP]),
  now: at('10:05'),
  ...over,
});

const person = (
  id: string,
  over: Partial<ReplacementPerson> = {},
): ReplacementPerson => ({
  id,
  name: id,
  avatarUrl: null,
  registrantId: 1,
  wcaId: '2030TEST01',
  ...over,
});

const row = (
  personId: string,
  groupId: string,
  role: StaffRole,
  over: Partial<ReplacementRow> = {},
): ReplacementRow => ({
  personId,
  groupId,
  role,
  status: StaffActivityStatus.ABSENT,
  isAssigned: true,
  noShow: false,
  replacedById: null,
  ...over,
});

const { COMPETITOR, SCRAMBLER, JUDGE, RUNNER } = StaffRole;
const { PRESENT, REPLACED } = StaffActivityStatus;

const find = (names: string[], over: Partial<ReplacementsInput> = {}) =>
  findReplacements({
    groupId: GROUP,
    role: SCRAMBLER,
    times: times(),
    timeZone: 'UTC',
    persons: names.map((name) => person(name)),
    rows: [],
    isDone: () => false,
    didTheJob: new Set(),
    seen: new Set(names),
    neededElsewhere: new Set(),
    personalBests: new Map(),
    ...over,
  });

const names = (replacements: Replacements) => ({
  recommended: replacements.recommended.map((r) => r.person.name),
  experienced: replacements.experienced.map((r) => r.person.name),
  others: replacements.others.map((r) => r.person.name),
});

const listed = (replacements: Replacements) =>
  Object.values(names(replacements)).flat().sort();

const averages = (values: Record<string, number>) =>
  new Map(
    Object.entries(values).map(([id, value]) => [
      id,
      { type: 'average' as const, value },
    ]),
  );

describe('isReplacementRole', () => {
  it('takes scramblers and judges only', () => {
    expect(isReplacementRole('SCRAMBLER')).toBe(true);
    expect(isReplacementRole('JUDGE')).toBe(true);
    expect(isReplacementRole('RUNNER')).toBe(false);
    expect(isReplacementRole(undefined)).toBe(false);
  });
});

describe('groupsClash', () => {
  it('compares the planned times while one has not started', () => {
    expect(groupsClash(GROUP, SAME_TIME, times())).toBe(true);
    expect(groupsClash(GROUP, LATER, times())).toBe(false);
  });

  it('takes groups back to back as free of each other', () => {
    const notStarted = times({ running: new Set(), started: new Set() });
    expect(groupsClash(EARLIER, GROUP, notStarted)).toBe(false);
  });

  it('puts two running groups against each other whatever the schedule says', () => {
    const late = times({ running: new Set([GROUP, EARLIER]) });
    expect(groupsClash(GROUP, EARLIER, late)).toBe(true);
  });

  it('leaves out a group that is over, whatever the schedule says', () => {
    const early = times({ started: new Set([GROUP, SAME_TIME]) });
    expect(groupsClash(GROUP, SAME_TIME, early)).toBe(false);
  });

  describe('for a group running past its end', () => {
    const NEXT_DOOR = '777-r1-g1';
    const AFTER_NEXT_DOOR = '777-r1-g2';
    // Four hours late, with the whole day's queue due by now
    const late = (over: Partial<GroupTimes> = {}) =>
      times({
        slots: new Map([
          ...times().slots,
          [NEXT_DOOR, slot('11:00', '11:30', SIDE)],
          [AFTER_NEXT_DOOR, slot('11:30', '12:00', SIDE)],
        ]),
        started: new Set([EARLIER, GROUP, SAME_TIME]),
        now: at('14:30'),
        ...over,
      });

    it('clashes with what another room is about to start', () => {
      expect(groupsClash(GROUP, NEXT_DOOR, late())).toBe(true);
      const onTime = late({ now: at('10:20') });
      expect(groupsClash(GROUP, NEXT_DOOR, onTime)).toBe(false);
    });

    it('leaves the rest of the day out: it is as late as this group', () => {
      expect(groupsClash(GROUP, AFTER_NEXT_DOOR, late())).toBe(false);
      expect(groupsClash(GROUP, RIGHT_AFTER, late())).toBe(false);
      expect(groupsClash(GROUP, LATER, late())).toBe(false);
    });

    it('passes over a group the other room skipped', () => {
      const skipped = late({
        started: new Set([EARLIER, GROUP, NEXT_DOOR]),
        running: new Set([GROUP]),
      });
      expect(groupsClash(GROUP, AFTER_NEXT_DOOR, skipped)).toBe(true);
    });
  });

  it('holds a group without a schedule entry against running ones only', () => {
    const byHand = '555-r1-g9';
    const running = times({ running: new Set([GROUP, byHand]) });
    expect(groupsClash(byHand, GROUP, running)).toBe(true);
    expect(groupsClash(byHand, SAME_TIME, running)).toBe(false);
  });
});

describe('startsSoonAfter', () => {
  it('counts 15 minutes from the scheduled end', () => {
    expect(startsSoonAfter(GROUP, RIGHT_AFTER, times())).toBe(at('10:45'));
    expect(startsSoonAfter(GROUP, LATER, times())).toBeNull();
    expect(startsSoonAfter(GROUP, SAME_TIME, times())).toBeNull();
  });
});

describe('findReplacements', () => {
  describe('who is free', () => {
    it("lists the group's own competitors only once they are done (1h1)", () => {
      const rows = [
        row('Solving', GROUP, COMPETITOR, { status: PRESENT }),
        row('Done', GROUP, COMPETITOR, { status: PRESENT }),
        row('Skipping', GROUP, COMPETITOR, { noShow: true }),
      ];
      expect(
        listed(
          find(['Solving', 'Done', 'Skipping'], {
            rows,
            isDone: (id, groupId) => id === 'Done' && groupId === GROUP,
          }),
        ),
      ).toEqual(['Done']);
    });

    it('leaves out everyone with a job in the group already', () => {
      const rows = [
        row('Scrambler', GROUP, SCRAMBLER),
        row('Judge', GROUP, JUDGE, { status: PRESENT }),
        row('Runner', GROUP, RUNNER),
      ];
      expect(
        listed(find(['Scrambler', 'Judge', 'Runner', 'Free'], { rows })),
      ).toEqual(['Free']);
    });

    it('leaves out people busy in a clashing group', () => {
      const rows = [
        row('Competes', SAME_TIME, COMPETITOR),
        row('Judges', SAME_TIME, JUDGE),
        row('Later', LATER, JUDGE),
        row('Earlier', EARLIER, JUDGE, { status: PRESENT }),
      ];
      expect(
        listed(find(['Competes', 'Judges', 'Later', 'Earlier'], { rows })),
      ).toEqual(['Earlier', 'Later']);
    });

    it('frees people who are done, replaced or not coming there', () => {
      const rows = [
        row('Done', SAME_TIME, COMPETITOR, { status: PRESENT }),
        row('Replaced', SAME_TIME, JUDGE, { status: REPLACED }),
        row('Covered', SAME_TIME, JUDGE, { replacedById: 'Replaced' }),
        row('Skips one', SAME_TIME, COMPETITOR, { noShow: true }),
      ];
      expect(
        listed(
          find(['Done', 'Replaced', 'Covered', 'Skips one'], {
            rows,
            isDone: (id) => id === 'Done',
          }),
        ),
      ).toEqual(['Covered', 'Done', 'Replaced', 'Skips one']);
    });

    it('leaves out staff not coming that day, but not another day', () => {
      const rows = [
        row('Not today', LATER, JUDGE, { noShow: true }),
        row('Not tomorrow', TOMORROW, JUDGE, { noShow: true }),
      ];
      expect(listed(find(['Not today', 'Not tomorrow'], { rows }))).toEqual([
        'Not tomorrow',
      ]);
    });
  });

  describe('sections', () => {
    it('recommends at most three, the best of those who did it before', () => {
      const everyone = ['Fast', 'Mid', 'Slow', 'Slowest', 'Never did'];
      const found = find(everyone, {
        didTheJob: new Set(['Slowest', 'Slow', 'Mid', 'Fast']),
        personalBests: averages({
          'Never did': 500,
          Fast: 800,
          Mid: 1200,
          Slow: 1500,
          Slowest: 2500,
        }),
      });
      expect(names(found)).toEqual({
        recommended: ['Fast', 'Mid', 'Slow'],
        experienced: ['Slowest'],
        others: ['Never did'],
      });
    });

    it('takes an assignment or having turned up for the job as experience', () => {
      const rows = [
        row('Assigned later', LATER, SCRAMBLER),
        row('Walked in', EARLIER, SCRAMBLER, {
          isAssigned: false,
          status: PRESENT,
        }),
        row('Expected only', LATER, SCRAMBLER, { isAssigned: false }),
        row('Judged', EARLIER, JUDGE, { status: PRESENT }),
      ];
      expect(
        names(
          find(['Assigned later', 'Walked in', 'Expected only', 'Judged'], {
            rows,
          }),
        ),
      ).toMatchObject({
        experienced: ['Assigned later', 'Walked in'],
        others: ['Expected only', 'Judged'],
      });
    });

    it('keeps the unseen, those competing soon, officials and those without a result out of Recommended', () => {
      const everyone = ['Fine', 'Unseen', 'Soon', 'Delegate', 'No result'];
      const found = find(everyone, {
        didTheJob: new Set(everyone),
        seen: new Set(['Fine', 'Soon', 'Delegate', 'No result']),
        neededElsewhere: new Set(['Delegate']),
        rows: [row('Soon', RIGHT_AFTER, COMPETITOR)],
        personalBests: averages({
          Fine: 3000,
          Unseen: 900,
          Soon: 1000,
          Delegate: 1100,
        }),
      });
      expect(names(found)).toEqual({
        recommended: ['Fine'],
        experienced: ['Delegate', 'No result', 'Soon', 'Unseen'],
        others: [],
      });
      const soon = found.experienced[2];
      expect(soon.competesAt).toBe('2030-05-04T10:45:00.000Z');
      expect(found.experienced[3].seenToday).toBe(false);
    });

    it('ignores being seen for a group on a later day', () => {
      const found = find(['Ann'], {
        groupId: TOMORROW,
        didTheJob: new Set(['Ann']),
        seen: new Set(),
        personalBests: averages({ Ann: 1000 }),
      });
      expect(found.recommended[0].seenToday).toBeNull();
    });

    it('takes attendance in any group of the day as seen', () => {
      const found = find(['Came', 'Replaced', 'Did not'], {
        seen: new Set(),
        rows: [
          row('Came', EARLIER, COMPETITOR, { status: PRESENT }),
          row('Replaced', EARLIER, JUDGE, { status: REPLACED }),
          row('Did not', EARLIER, JUDGE),
        ],
      });
      expect(
        Object.fromEntries(
          found.others.map((r) => [r.person.name, r.seenToday]),
        ),
      ).toEqual({ Came: true, Replaced: true, 'Did not': false });
    });
  });

  describe('order', () => {
    it('puts judges with a WCA ID before newcomers, then fewer jobs, then name', () => {
      const found = find([], {
        role: JUDGE,
        persons: [
          person('Anew', { wcaId: null }),
          person('Busy'),
          person('Zoe'),
          person('Adam'),
        ],
        seen: new Set(['Anew', 'Busy', 'Zoe', 'Adam']),
        rows: [row('Busy', LATER, RUNNER)],
      });
      expect(names(found).others).toEqual(['Adam', 'Zoe', 'Busy', 'Anew']);
    });

    it('puts scramblers without a result after the rest', () => {
      const found = find(['Aaa', 'Bbb'], {
        personalBests: averages({ Bbb: 4000 }),
      });
      expect(names(found).others).toEqual(['Bbb', 'Aaa']);
      expect(found.others[0].personalBest).toEqual({
        type: 'average',
        value: 4000,
      });
      expect(found.others[1].personalBest).toBeNull();
    });
  });

  it('returns only what the panel shows about a person', () => {
    const [ann] = find(['Ann']).others;
    expect(Object.keys(ann.person).sort()).toEqual([
      'avatarUrl',
      'id',
      'name',
      'registrantId',
    ]);
  });
});
