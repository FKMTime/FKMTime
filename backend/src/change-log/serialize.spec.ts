import {
  AttemptStatus,
  AttemptType,
  DeviceType,
  HardwareVersion,
  StaffActivityStatus,
  StaffRole,
} from '../generated/prisma/client';
import { changeLogErrors } from '../test-utils/change-log-schema';
import {
  serializeCompetition,
  serializeDevice,
  serializeManualIncident,
  serializeNoteworthyIncident,
  serializePerson,
  serializeResult,
  serializeRoom,
  serializeStaffActivity,
  serializeWarning,
} from './serialize';

const at = new Date('2026-03-14T10:42:07.120Z');
const later = new Date('2026-03-14T10:50:00.000Z');
const PERSON = '2f0c3c4e-0000-4000-8000-000000000001';
const JUDGE = '2f0c3c4e-0000-4000-8000-000000000002';
const USER = '7c21aa10-0000-4000-8000-000000000003';
const DEVICE = '9a1e0000-0000-4000-8000-000000000004';
const ROOM = '9a1e0000-0000-4000-8000-000000000005';

const entry = (entity: string, data: unknown) => ({
  seq: 7,
  format: 1,
  at: at.toISOString(),
  entity,
  id: 'a-record',
  data,
});

const expectValid = (file: string, entity: string, data: unknown) => {
  expect(changeLogErrors(file, data)).toEqual([]);
  expect(changeLogErrors('entry.schema.json', entry(entity, data))).toEqual([]);
};

const keysDeep = (value: unknown): string[] =>
  value && typeof value === 'object'
    ? Object.entries(value).flatMap(([key, child]) => [key, ...keysDeep(child)])
    : [];

describe('change-log records', () => {
  it('describes the competition with its unofficial events only', () => {
    const data = serializeCompetition(
      {
        wcaId: 'MockvilleOpen2026',
        name: 'Mockville Open 2026',
        wcifFetchedAt: at,
      },
      [
        {
          eventId: 'mirror',
          wcif: {
            id: 'mirror',
            rounds: [
              {
                id: 'mirror-r1',
                format: 'a',
                results: [{ personId: 1 }],
                scrambleSets: [{ id: 1, scrambles: ['R U'] }],
              },
            ],
          },
        },
        // FTO is official since WCIF v2: the WCA's copy has it
        { eventId: 'fto', wcif: { id: 'fto', rounds: [] } },
      ],
    );
    expectValid('competition.schema.json', 'competition', data);
    expect(data).toEqual({
      wcaId: 'MockvilleOpen2026',
      name: 'Mockville Open 2026',
      wcifFetchedAt: '2026-03-14T10:42:07.120Z',
      unofficialEvents: [
        { id: 'mirror', rounds: [{ id: 'mirror-r1', format: 'a' }] },
      ],
    });
  });

  it('describes a room', () => {
    const data = serializeRoom({
      id: ROOM,
      name: 'Main hall',
      color: '#ff0000',
      currentGroupIds: ['333-r1-g4'],
      startedGroupIds: ['333-r1-g3', '333-r1-g4'],
      createdAt: at,
      updatedAt: at,
    });
    expectValid('room.schema.json', 'room', data);
    expect(data.currentGroupIds).toEqual(['333-r1-g4']);
  });

  it('describes a person with their WCIF groups, never private fields', () => {
    const data = serializePerson({
      id: PERSON,
      registrantId: 17,
      wcaRegistrationId: 1017,
      name: 'Ola Mockowska',
      wcaId: '2019MOCK01',
      wcaUserId: 4017,
      countryIso2: 'PL',
      gender: 'f',
      canCompete: true,
      birthdate: new Date('2001-02-03'),
      checkedInAt: at,
      cardId: '3004425529',
      avatarUrl: 'https://avatars.example/17.jpg',
      StaffActivity: [
        { groupId: '333-r1-g4', role: StaffRole.COMPETITOR },
        { groupId: '333-r1-g5', role: StaffRole.JUDGE },
        { groupId: '333-r1-g6', role: StaffRole.RUNNER },
        { groupId: '333-r1-g7', role: StaffRole.SCRAMBLER },
        { groupId: '333-r1-g8', role: StaffRole.DELEGATE },
        { groupId: '333-r1-g9', role: StaffRole.STAFF_OTHER },
      ],
    });
    expectValid('person.schema.json', 'person', data);
    expect(data.groups).toEqual([
      { groupId: '333-r1-g4', assignmentCode: 'competitor' },
      { groupId: '333-r1-g5', assignmentCode: 'staff-judge' },
      { groupId: '333-r1-g6', assignmentCode: 'staff-runner' },
      { groupId: '333-r1-g7', assignmentCode: 'staff-scrambler' },
      { groupId: '333-r1-g8', assignmentCode: 'staff-delegate' },
    ]);
    expect(data.wcaUserId).toBe(4017);
    for (const field of ['birthdate', 'cardId', 'gender', 'email']) {
      expect(keysDeep(data)).not.toContain(field);
    }
    expect(JSON.stringify(data)).not.toContain('3004425529');
  });

  const attemptRow = (
    overrides: Partial<{
      id: string;
      attemptNumber: number;
      type: AttemptType;
      status: AttemptStatus;
      value: number;
      penalty: number | null;
      replacedBy: number | null;
    }>,
  ) => ({
    id: 'attempt-1',
    resultId: 'result-1',
    attemptNumber: 1,
    replacedBy: null,
    comment: null,
    type: AttemptType.STANDARD_ATTEMPT,
    status: AttemptStatus.STANDARD,
    penalty: 0,
    value: 1123,
    originalTime: 11230,
    inspectionTime: 8000,
    judgeId: JUDGE,
    scramblerId: null,
    scrambledAt: at,
    deviceId: DEVICE,
    solvedAt: at,
    createdAt: at,
    updatedAt: at,
    updatedById: null,
    extraGrantId: null,
    statusBeforeGrant: null,
    statusInGrant: null,
    replacedByInGrant: null,
    editLogs: [],
    ...overrides,
  });

  const resultRow = {
    id: 'result-1',
    personId: PERSON,
    eventId: '333',
    roundId: '333-r1',
    doubleCheckedById: USER,
    doubleCheckedAt: later,
    isDoubleChecked: true,
    removedAt: null,
    removedById: null,
    removedReason: null,
    removedByRulingOfId: null,
    createdAt: at,
    updatedAt: at,
    extraGrants: [
      {
        id: 'grant-1',
        resultId: 'result-1',
        useFreshSet: true,
        createdById: USER,
        createdAt: at,
        restoredAt: null,
      },
    ],
    attempts: [
      {
        ...attemptRow({
          status: AttemptStatus.EXTRA_GIVEN,
          replacedBy: 1,
        }),
        extraGrantId: 'grant-1',
        statusBeforeGrant: AttemptStatus.UNRESOLVED,
        statusInGrant: AttemptStatus.EXTRA_GIVEN,
        replacedByInGrant: 1,
        comment: 'Timer stopped early',
        updatedById: USER,
        editLogs: [
          {
            id: 'edit-1',
            attemptId: 'attempt-1',
            editedAt: later,
            editedById: USER,
            comment: 'Extra granted',
            value: 1123,
            penalty: 0,
            status: AttemptStatus.UNRESOLVED,
            type: AttemptType.STANDARD_ATTEMPT,
            attemptNumber: 1,
            replacedBy: null,
            judgeId: JUDGE,
            scramblerId: null,
            deviceId: DEVICE,
            attemptComment: null,
          },
        ],
      },
      attemptRow({
        id: 'attempt-2',
        attemptNumber: 2,
        value: 987,
        penalty: 2,
      }),
      attemptRow({
        id: 'attempt-3',
        type: AttemptType.EXTRA_ATTEMPT,
        attemptNumber: 1,
        value: 1050,
      }),
      attemptRow({
        id: 'attempt-4',
        attemptNumber: 3,
        value: 0,
        status: AttemptStatus.SCRAMBLED,
      }),
    ],
  };

  it('describes a result with its attempts, edits and extra grants', () => {
    const data = serializeResult(resultRow, { format: 'a', cutoff: null });
    expectValid('result.schema.json', 'result', data);
    expect(data.attempts.map((a) => a.id)).toEqual([
      'attempt-1',
      'attempt-2',
      'attempt-3',
    ]);
    expect(data.attempts[0]).toMatchObject({
      type: 'standard',
      status: 'extra_given',
      statusBeforeGrant: 'unresolved',
      statusInGrant: 'extra_given',
      edits: [{ id: 'edit-1', status: 'unresolved', number: 1 }],
    });
    expect(data.attempts[2].type).toBe('extra');
    expect(data).toMatchObject({
      doubleChecked: true,
      doubleCheckedById: USER,
      removed: false,
      slots: [1050, 1187, null, null, null],
      best: 1050,
      average: null,
    });
    expect(keysDeep(data)).not.toContain('sessionId');
  });

  it('marks a result removed under 9t, and a head-to-head one has no slots', () => {
    const removed = serializeResult(
      {
        ...resultRow,
        removedAt: later,
        removedById: USER,
        removedReason: 'Regulation 9t',
      },
      { format: 'h', cutoff: null },
    );
    expectValid('result.schema.json', 'result', removed);
    expect(removed).toMatchObject({
      removed: true,
      removedAt: later.toISOString(),
      slots: [],
      best: null,
      average: null,
    });
  });

  it('describes a staff activity', () => {
    const data = serializeStaffActivity({
      id: 'activity-1',
      personId: PERSON,
      deviceId: DEVICE,
      isAssigned: false,
      status: StaffActivityStatus.REPLACED,
      groupId: '333-r1-g5',
      comment: null,
      role: StaffRole.STAFF_OTHER,
      leftEarly: false,
      noShow: false,
      replacedById: JUDGE,
      createdAt: at,
      updatedAt: later,
    });
    expectValid('staff-activity.schema.json', 'staffActivity', data);
    expect(data).toMatchObject({ role: 'staff_other', status: 'replaced' });
  });

  it('describes a device without its key or battery', () => {
    const data = serializeDevice({
      name: 'Station 1',
      type: DeviceType.ATTENDANCE_SCRAMBLER,
      roomId: ROOM,
      espId: 123456,
      hwVersion: HardwareVersion.V4,
      firmwareVersion: 'v3.1',
      retiredAt: null,
      customGroupId: '333-r1-g2',
      customRoundSetAt: at,
      customRoundSetById: USER,
      tutorialEndsAt: null,
      createdAt: at,
    });
    expectValid('device.schema.json', 'device', data);
    expect(data).toMatchObject({
      type: 'attendance_scrambler',
      hwVersion: 'v4',
      customGroupSetAt: at.toISOString(),
      customGroupSetById: USER,
    });
    for (const field of ['signKey', 'batteryPercentage', 'customRoundId']) {
      expect(keysDeep(data)).not.toContain(field);
    }
  });

  it('describes the incidents and warnings', () => {
    const noteworthy = serializeNoteworthyIncident({
      id: 'incident-1',
      title: 'Puzzle fell',
      description: null,
      attemptId: 'attempt-1',
      attempt: { resultId: 'result-1' },
      createdById: USER,
      createdAt: at,
      updatedAt: at,
    });
    expectValid(
      'noteworthy-incident.schema.json',
      'noteworthyIncident',
      noteworthy,
    );
    expect(noteworthy.resultId).toBe('result-1');
    expect(
      serializeNoteworthyIncident({
        id: 'incident-2',
        title: 'Puzzle fell',
        description: 'A',
        attemptId: null,
        attempt: null,
        createdById: USER,
        createdAt: at,
        updatedAt: at,
      }).resultId,
    ).toBeNull();

    expectValid(
      'warning.schema.json',
      'warning',
      serializeWarning({
        id: 'warning-1',
        description: 'Late twice',
        personId: PERSON,
        createdById: USER,
        createdAt: at,
        updatedAt: at,
      }),
    );
    expectValid(
      'manual-incident.schema.json',
      'manualIncident',
      serializeManualIncident({
        id: 'manual-1',
        personId: PERSON,
        roundId: '333-r1',
        description: 'Started early',
        attempt: '2',
        isNoteworthy: true,
        createdById: USER,
        createdAt: at,
        updatedAt: at,
      }),
    );
  });
});
