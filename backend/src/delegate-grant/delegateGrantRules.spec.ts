import { AttemptStatus, AttemptType } from '../generated/prisma/client';
import {
  actionForAttemptUpdate,
  actionsForAttemptUpdate,
  describeAttemptUpdate,
  formatAttemptTime,
  grantIncludes,
  isGrantRunning,
  RESOLVE_INCIDENT,
} from './delegateGrantRules';

const attempt = (
  fields: Partial<Parameters<typeof formatAttemptTime>[0]> & {
    status?: AttemptStatus;
    type?: AttemptType;
    attemptNumber?: number;
    replacedBy?: number | null;
  },
) => ({
  status: AttemptStatus.STANDARD,
  type: AttemptType.STANDARD_ATTEMPT,
  attemptNumber: 2,
  value: 1234,
  penalty: 0,
  ...fields,
});

describe('grantIncludes', () => {
  it.each([RESOLVE_INCIDENT, 'EDIT_ATTEMPT'] as const)(
    'has %s in every grant',
    (action) => {
      expect(grantIncludes({ permissions: [] }, action)).toBe(true);
      expect(grantIncludes({ permissions: ['GIVE_EXTRA'] }, action)).toBe(true);
    },
  );

  it.each([
    'GIVE_EXTRA',
    'ADD_ATTEMPT',
    'REORDER_ATTEMPTS',
    'DELETE_ATTEMPT',
    'EXTRAS_FOR_SEVERAL',
    'DNF_ALL',
  ] as const)('has %s only when it was ticked', (action) => {
    expect(grantIncludes({ permissions: ['EDIT_ATTEMPT'] }, action)).toBe(
      false,
    );
    expect(grantIncludes({ permissions: [action] }, action)).toBe(true);
  });
});

describe('actionForAttemptUpdate', () => {
  it('treats saving an incident as resolving it', () => {
    const before = attempt({ status: AttemptStatus.UNRESOLVED });
    expect(
      actionForAttemptUpdate(before, {
        ...before,
        status: AttemptStatus.RESOLVED,
        penalty: 2,
      }),
    ).toBe(RESOLVE_INCIDENT);
  });

  it('treats an extra on an incident as giving an extra', () => {
    const before = attempt({ status: AttemptStatus.UNRESOLVED });
    expect(
      actionForAttemptUpdate(before, {
        ...before,
        status: AttemptStatus.EXTRA_GIVEN,
      }),
    ).toBe('GIVE_EXTRA');
  });

  it('treats an extra on an unchanged attempt as giving an extra', () => {
    const before = attempt({});
    expect(
      actionForAttemptUpdate(before, {
        ...before,
        status: AttemptStatus.EXTRA_GIVEN,
      }),
    ).toBe('GIVE_EXTRA');
  });

  it('still treats an extra as one when the same save changes more', () => {
    const before = attempt({});
    for (const change of [
      { value: 999 },
      { type: AttemptType.EXTRA_ATTEMPT },
      { updateReplacedBy: true },
    ]) {
      expect(
        actionForAttemptUpdate(before, {
          ...before,
          ...change,
          status: AttemptStatus.EXTRA_GIVEN,
        }),
      ).toBe('GIVE_EXTRA');
    }
  });

  it('treats changing the extra of an attempt that has one as editing', () => {
    const before = attempt({ status: AttemptStatus.EXTRA_GIVEN });
    expect(
      actionForAttemptUpdate(before, { ...before, updateReplacedBy: true }),
    ).toBe('EDIT_ATTEMPT');
  });

  it('lets resolving correct the number the incident form offers', () => {
    const before = attempt({ status: AttemptStatus.UNRESOLVED });
    expect(
      actionForAttemptUpdate(before, {
        ...before,
        status: AttemptStatus.RESOLVED,
        attemptNumber: 3,
        updateReplacedBy: false,
      }),
    ).toBe(RESOLVE_INCIDENT);
  });

  it.each([
    { status: AttemptStatus.STANDARD },
    { status: AttemptStatus.UNRESOLVED, penalty: 2 },
    { status: AttemptStatus.SCRAMBLED },
    { status: AttemptStatus.VOIDED },
    { status: AttemptStatus.RESOLVED, type: AttemptType.EXTRA_ATTEMPT },
    { status: AttemptStatus.RESOLVED, updateReplacedBy: true },
  ])('treats %j on an incident as editing', (change) => {
    const before = attempt({ status: AttemptStatus.UNRESOLVED });
    expect(actionForAttemptUpdate(before, { ...before, ...change })).toBe(
      'EDIT_ATTEMPT',
    );
  });

  it('needs editing for a new penalty on an attempt that is not an incident', () => {
    const before = attempt({});
    expect(actionForAttemptUpdate(before, { ...before, penalty: 2 })).toBe(
      'EDIT_ATTEMPT',
    );
  });
});

describe('actionForAttemptUpdate on a replaced attempt', () => {
  const replaced = attempt({
    status: AttemptStatus.EXTRA_GIVEN,
    replacedBy: 1,
  });

  it.each([0, null])('gives an extra when its replacement becomes %s', (to) => {
    expect(
      actionForAttemptUpdate(replaced, { ...replaced, replacedBy: to }),
    ).toBe('GIVE_EXTRA');
  });

  it.each([1, 2, undefined])('edits when its replacement is %s', (to) => {
    expect(
      actionForAttemptUpdate(replaced, { ...replaced, replacedBy: to }),
    ).toBe('EDIT_ATTEMPT');
  });
});

describe('actionsForAttemptUpdate', () => {
  const standard = attempt({ replacedBy: null });
  const open = attempt({ status: AttemptStatus.UNRESOLVED, replacedBy: null });
  const replaced = attempt({
    status: AttemptStatus.EXTRA_GIVEN,
    replacedBy: 1,
  });
  const extraGiven = { status: AttemptStatus.EXTRA_GIVEN };

  it.each([
    ['a penalty', standard, { penalty: 2, replacedBy: 0 }, ['EDIT_ATTEMPT']],
    ['a penalty on a replaced one', replaced, { penalty: 2 }, ['EDIT_ATTEMPT']],
    [
      'a first extra',
      standard,
      { ...extraGiven, replacedBy: 0 },
      ['GIVE_EXTRA'],
    ],
    [
      'resolving with another number',
      open,
      { status: AttemptStatus.RESOLVED, attemptNumber: 3 },
      [RESOLVE_INCIDENT],
    ],
  ])('needs nothing more for %s', (_, before, change, expected) => {
    expect(actionsForAttemptUpdate(before, { ...before, ...change })).toEqual(
      expected,
    );
  });

  it.each([
    ['another number', standard, { attemptNumber: 3 }, 'EDIT_ATTEMPT'],
    [
      'another type',
      standard,
      { type: AttemptType.EXTRA_ATTEMPT },
      'EDIT_ATTEMPT',
    ],
    [
      'filling a waiting attempt',
      standard,
      { updateReplacedBy: true },
      'EDIT_ATTEMPT',
    ],
    [
      'an extra taken back',
      replaced,
      { status: AttemptStatus.STANDARD, replacedBy: 0 },
      'EDIT_ATTEMPT',
    ],
    [
      'an extra taken back by resolving',
      attempt(extraGiven),
      { status: AttemptStatus.RESOLVED },
      'EDIT_ATTEMPT',
    ],
    ['another replacement', replaced, { replacedBy: 2 }, 'EDIT_ATTEMPT'],
    [
      'an extra that counts at once',
      standard,
      { ...extraGiven, replacedBy: 1 },
      'GIVE_EXTRA',
    ],
  ])('needs reordering too for %s', (_, before, change, action) => {
    expect(actionsForAttemptUpdate(before, { ...before, ...change })).toEqual([
      action,
      'REORDER_ATTEMPTS',
    ]);
  });

  it.each([AttemptStatus.VOIDED, AttemptStatus.SCRAMBLED])(
    'needs deleting too to make an attempt %s, but not to keep it so',
    (status) => {
      expect(
        actionsForAttemptUpdate(standard, { ...standard, status }),
      ).toEqual(['EDIT_ATTEMPT', 'DELETE_ATTEMPT']);
      expect(
        actionsForAttemptUpdate(
          { ...standard, status },
          { ...standard, status, penalty: 2 },
        ),
      ).toEqual(['EDIT_ATTEMPT']);
    },
  );
});

describe('formatAttemptTime', () => {
  it.each([
    [{ value: 1234, penalty: 0 }, '12.34'],
    [{ value: 6234, penalty: 0 }, '1:02.34'],
    [{ value: 1234, penalty: 2 }, '14.34 (+2)'],
    [{ value: 1234, penalty: -1 }, 'DNF'],
    [{ value: 0, penalty: -2 }, 'DNS'],
  ])('%j → %s', (input, expected) => {
    expect(formatAttemptTime(input)).toBe(expected);
  });
});

describe('describeAttemptUpdate', () => {
  it('says what resolving changed', () => {
    const before = attempt({ status: AttemptStatus.UNRESOLVED });
    expect(
      describeAttemptUpdate(RESOLVE_INCIDENT, before, {
        ...before,
        status: AttemptStatus.RESOLVED,
        penalty: 2,
      }),
    ).toBe('Resolved attempt 2: 12.34 → 14.34 (+2)');
  });

  it('says what an extra changed along with it', () => {
    const before = attempt({});
    expect(
      describeAttemptUpdate('GIVE_EXTRA', before, {
        ...before,
        status: AttemptStatus.EXTRA_GIVEN,
        value: 999,
      }),
    ).toBe('Gave an extra for attempt 2 (12.34 → 9.99)');
  });

  it.each([
    [{ attemptNumber: 3 }, 'Edited attempt 2 → attempt 3: 12.34'],
    [
      { type: AttemptType.EXTRA_ATTEMPT, attemptNumber: 1 },
      'Edited attempt 2 → extra 1: 12.34',
    ],
  ])('names the attempt it became: %j', (change, expected) => {
    const before = attempt({});
    expect(
      describeAttemptUpdate('EDIT_ATTEMPT', before, { ...before, ...change }),
    ).toBe(expected);
  });

  it.each([
    [
      { status: AttemptStatus.STANDARD, replacedBy: 0 },
      'Edited attempt 2: 12.34, extra taken back',
    ],
    [{ replacedBy: 2 }, 'Edited attempt 2: 12.34, replaced by extra 2'],
    [
      { replacedBy: 0 },
      'Edited attempt 2: 12.34, no longer replaced by extra 1',
    ],
    [{ value: 1100 }, 'Edited attempt 2: 12.34 → 11.00'],
  ])('says what happened to its extra: %j', (change, expected) => {
    const before = attempt({
      status: AttemptStatus.EXTRA_GIVEN,
      replacedBy: 1,
    });
    expect(
      describeAttemptUpdate('EDIT_ATTEMPT', before, { ...before, ...change }),
    ).toBe(expected);
  });

  it('names an extra by its own number', () => {
    const before = attempt({
      type: AttemptType.EXTRA_ATTEMPT,
      attemptNumber: 1,
    });
    expect(
      describeAttemptUpdate('GIVE_EXTRA', before, {
        ...before,
        status: AttemptStatus.EXTRA_GIVEN,
      }),
    ).toBe('Gave an extra for extra 1 (12.34)');
  });
});

describe('isGrantRunning', () => {
  it('runs while any room runs the group', () => {
    const rooms = [
      { currentGroupIds: ['222-r1-g1'] },
      { currentGroupIds: ['333-r1-g2'] },
    ];
    expect(isGrantRunning({ groupId: '333-r1-g2' }, rooms)).toBe(true);
    expect(isGrantRunning({ groupId: '333-r1-g1' }, rooms)).toBe(false);
  });
});
