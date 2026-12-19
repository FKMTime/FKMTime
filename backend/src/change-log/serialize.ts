import * as Contract from '../cloud-contract/types';
import { isUnofficialEvent } from '../events';
import { Prisma, StaffRole } from '../generated/prisma/client';
import { resultSlots, SlotRound } from './resultSlots';

/**
 * Change-log records built from the venue's rows. Each holds what its entity's
 * schema lists and nothing else: no panel users, scrambles, tokens, Wi-Fi,
 * card ids, birthdates or emails.
 */

const iso = (date: Date) => date.toISOString();
const isoOrNull = (date: Date | null) => (date ? iso(date) : null);
const lower = <T extends string>(value: T) => value.toLowerCase();

export const competitionSelect = {
  wcaId: true,
  name: true,
  wcifFetchedAt: true,
} satisfies Prisma.CompetitionSelect;

type CompetitionRow = Prisma.CompetitionGetPayload<{
  select: typeof competitionSelect;
}>;

type WcifEvent = { id: string; rounds?: unknown };

/** A WCIF event without its rounds' results and scramble sets */
const withoutResultsAndScrambles = (event: WcifEvent) => {
  const rounds = Array.isArray(event.rounds)
    ? event.rounds.map((round: Record<string, unknown>) => {
        // eslint-disable-next-line @typescript-eslint/no-unused-vars
        const { results, scrambleSets, ...rest } = round;
        return rest;
      })
    : event.rounds;
  return { ...event, rounds };
};

export const serializeCompetition = (
  competition: CompetitionRow,
  unofficialEvents: { eventId: string; wcif: Prisma.JsonValue }[],
): Contract.Competition => ({
  wcaId: competition.wcaId,
  name: competition.name,
  wcifFetchedAt: isoOrNull(competition.wcifFetchedAt),
  unofficialEvents: unofficialEvents
    .filter((event) => isUnofficialEvent(event.eventId))
    .map((event) =>
      withoutResultsAndScrambles({
        ...(event.wcif as object),
        id: event.eventId,
      }),
    ),
});

export const serializeRoom = (
  room: Prisma.RoomGetPayload<object>,
): Contract.Room => ({
  name: room.name,
  color: room.color,
  currentGroupIds: room.currentGroupIds,
  startedGroupIds: room.startedGroupIds,
});

/** The WCIF assignment code of each role the WCA's copy can hold */
const ASSIGNMENT_CODES: Partial<
  Record<StaffRole, Contract.PersonGroup['assignmentCode']>
> = {
  [StaffRole.COMPETITOR]: 'competitor',
  [StaffRole.JUDGE]: 'staff-judge',
  [StaffRole.RUNNER]: 'staff-runner',
  [StaffRole.SCRAMBLER]: 'staff-scrambler',
  [StaffRole.DELEGATE]: 'staff-delegate',
};

export const personInclude = {
  StaffActivity: {
    where: { isAssigned: true },
    select: { groupId: true, role: true },
    orderBy: [{ groupId: 'asc' }, { role: 'asc' }],
  },
} satisfies Prisma.PersonInclude;

type PersonRow = Prisma.PersonGetPayload<{ include: typeof personInclude }>;

/**
 * A person with the groups they are assigned to in the WCIF's terms. Walk-ins
 * and roles without a WCIF code are left out: the WCA's copy never has them.
 */
export const serializePerson = (person: PersonRow): Contract.Person => ({
  registrantId: person.registrantId,
  wcaId: person.wcaId,
  wcaUserId: person.wcaUserId,
  name: person.name,
  countryIso2: person.countryIso2,
  avatarUrl: person.avatarUrl,
  canCompete: person.canCompete,
  checkedInAt: isoOrNull(person.checkedInAt),
  groups: person.StaffActivity.flatMap((activity) => {
    if (!activity.groupId) return [];
    const assignmentCode = ASSIGNMENT_CODES[activity.role];
    return assignmentCode
      ? [{ groupId: activity.groupId, assignmentCode }]
      : [];
  }),
});

export const resultInclude = {
  attempts: {
    omit: { sessionId: true },
    include: { editLogs: { orderBy: [{ editedAt: 'asc' }, { id: 'asc' }] } },
    orderBy: [{ type: 'asc' }, { attemptNumber: 'asc' }, { id: 'asc' }],
  },
  extraGrants: { orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] },
} satisfies Prisma.ResultInclude;

type ResultRow = Prisma.ResultGetPayload<{ include: typeof resultInclude }>;
type AttemptRow = ResultRow['attempts'][number];
type EditRow = AttemptRow['editLogs'][number];

const ATTEMPT_TYPES = {
  STANDARD_ATTEMPT: 'standard',
  EXTRA_ATTEMPT: 'extra',
} as const;

const serializeEdit = (edit: EditRow): Contract.AttemptEdit => ({
  id: edit.id,
  editedAt: iso(edit.editedAt),
  editedById: edit.editedById,
  comment: edit.comment,
  value: edit.value,
  penalty: edit.penalty,
  status: lower(edit.status) as Contract.AttemptEdit['status'],
  type: ATTEMPT_TYPES[edit.type],
  number: edit.attemptNumber,
  replacedBy: edit.replacedBy,
  judgeId: edit.judgeId,
  scramblerId: edit.scramblerId,
  deviceId: edit.deviceId,
  attemptComment: edit.attemptComment,
});

const serializeAttempt = (attempt: AttemptRow): Contract.Attempt => ({
  id: attempt.id,
  number: attempt.attemptNumber,
  type: ATTEMPT_TYPES[attempt.type],
  status: lower(attempt.status) as Contract.Attempt['status'],
  value: attempt.value,
  penalty: attempt.penalty,
  replacedBy: attempt.replacedBy,
  solvedAt: isoOrNull(attempt.solvedAt),
  judgeId: attempt.judgeId,
  scramblerId: attempt.scramblerId,
  deviceId: attempt.deviceId,
  updatedById: attempt.updatedById,
  comment: attempt.comment,
  inspectionTime: attempt.inspectionTime,
  originalTime: attempt.originalTime,
  scrambledAt: isoOrNull(attempt.scrambledAt),
  createdAt: iso(attempt.createdAt),
  updatedAt: iso(attempt.updatedAt),
  extraGrantId: attempt.extraGrantId,
  statusBeforeGrant: attempt.statusBeforeGrant
    ? lower(attempt.statusBeforeGrant)
    : null,
  statusInGrant: attempt.statusInGrant ? lower(attempt.statusInGrant) : null,
  replacedByInGrant: attempt.replacedByInGrant,
  edits: attempt.editLogs.map(serializeEdit),
});

/**
 * A result with its attempts (those still only scrambled left out), its
 * extra grants, and its slots, best and average for the round given
 */
export const serializeResult = (
  result: ResultRow,
  round: SlotRound | null,
): Contract.Result => {
  const attempts = result.attempts.filter(
    (attempt) => attempt.status !== 'SCRAMBLED',
  );
  return {
    personId: result.personId,
    eventId: result.eventId,
    roundId: result.roundId,
    removed: result.removedAt !== null,
    removedAt: isoOrNull(result.removedAt),
    removedById: result.removedById,
    removedReason: result.removedReason,
    removedByRulingOfId: result.removedByRulingOfId,
    doubleChecked: result.isDoubleChecked,
    doubleCheckedAt: isoOrNull(result.doubleCheckedAt),
    doubleCheckedById: result.doubleCheckedById,
    attempts: attempts.map(serializeAttempt),
    extraGrants: result.extraGrants.map((grant) => ({
      id: grant.id,
      useFreshSet: grant.useFreshSet,
      createdById: grant.createdById,
      createdAt: iso(grant.createdAt),
      restoredAt: isoOrNull(grant.restoredAt),
    })),
    ...resultSlots(result.attempts, round, result.eventId),
  };
};

export const serializeStaffActivity = (
  activity: Prisma.StaffActivityGetPayload<object>,
): Contract.StaffActivity => ({
  personId: activity.personId,
  groupId: activity.groupId,
  role: lower(activity.role) as Contract.StaffActivity['role'],
  isAssigned: activity.isAssigned,
  status: lower(activity.status) as Contract.StaffActivity['status'],
  leftEarly: activity.leftEarly,
  noShow: activity.noShow,
  replacedById: activity.replacedById,
  deviceId: activity.deviceId,
  comment: activity.comment,
  createdAt: iso(activity.createdAt),
  updatedAt: iso(activity.updatedAt),
});

/** Leaves out the sign key, the battery level and the legacy round */
export const deviceSelect = {
  name: true,
  type: true,
  roomId: true,
  espId: true,
  hwVersion: true,
  firmwareVersion: true,
  retiredAt: true,
  customGroupId: true,
  customRoundSetAt: true,
  customRoundSetById: true,
  tutorialEndsAt: true,
  createdAt: true,
} satisfies Prisma.DeviceSelect;

export const serializeDevice = (
  device: Prisma.DeviceGetPayload<{ select: typeof deviceSelect }>,
): Contract.Device => ({
  name: device.name,
  type: lower(device.type) as Contract.Device['type'],
  roomId: device.roomId,
  espId: device.espId,
  hwVersion: device.hwVersion
    ? (lower(device.hwVersion) as Contract.Device['hwVersion'])
    : null,
  firmwareVersion: device.firmwareVersion,
  retiredAt: isoOrNull(device.retiredAt),
  customGroupId: device.customGroupId,
  customGroupSetAt: isoOrNull(device.customRoundSetAt),
  customGroupSetById: device.customRoundSetById,
  tutorialEndsAt: isoOrNull(device.tutorialEndsAt),
  createdAt: iso(device.createdAt),
});

export const noteworthyIncidentInclude = {
  attempt: { select: { resultId: true } },
} satisfies Prisma.NoteworthyIncidentInclude;

export const serializeNoteworthyIncident = (
  incident: Prisma.NoteworthyIncidentGetPayload<{
    include: typeof noteworthyIncidentInclude;
  }>,
): Contract.NoteworthyIncident => ({
  title: incident.title,
  description: incident.description,
  attemptId: incident.attemptId,
  resultId: incident.attempt?.resultId ?? null,
  createdById: incident.createdById,
  createdAt: iso(incident.createdAt),
  updatedAt: iso(incident.updatedAt),
});

export const serializeWarning = (
  warning: Prisma.WarningGetPayload<object>,
): Contract.Warning => ({
  personId: warning.personId,
  description: warning.description,
  createdById: warning.createdById,
  createdAt: iso(warning.createdAt),
  updatedAt: iso(warning.updatedAt),
});

export const serializeManualIncident = (
  incident: Prisma.ManualIncidentGetPayload<object>,
): Contract.ManualIncident => ({
  personId: incident.personId,
  roundId: incident.roundId,
  attempt: incident.attempt,
  description: incident.description,
  isNoteworthy: incident.isNoteworthy,
  createdById: incident.createdById,
  createdAt: iso(incident.createdAt),
  updatedAt: iso(incident.updatedAt),
});
