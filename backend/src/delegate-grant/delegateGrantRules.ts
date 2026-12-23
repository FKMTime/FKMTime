import { activityName } from 'src/activityName';
import { DNF_VALUE, DNS_VALUE } from 'src/constants';

import {
  AttemptStatus,
  AttemptType,
  DelegateGrantPermission,
} from '../generated/prisma/client';

/** Not one of the stored permissions: every grant includes it (SPEC-013) */
export const RESOLVE_INCIDENT = 'RESOLVE_INCIDENT';

export type GrantAction = DelegateGrantPermission | typeof RESOLVE_INCIDENT;

/**
 * Part of every grant (SPEC-013), whatever permissions it stores. Grants
 * given while editing was a tick may store EDIT_ATTEMPT or not; it makes no
 * difference.
 */
const INCLUDED_ACTIONS: GrantAction[] = [
  RESOLVE_INCIDENT,
  DelegateGrantPermission.EDIT_ATTEMPT,
];

export const grantIncludes = (
  grant: { permissions: DelegateGrantPermission[] },
  action: GrantAction,
) =>
  INCLUDED_ACTIONS.includes(action) ||
  grant.permissions.some((permission) => permission === action);

/** What the dialog ticks when a delegate gives access */
export const DEFAULT_GRANT_PERMISSIONS: DelegateGrantPermission[] = [
  DelegateGrantPermission.GIVE_EXTRA,
  DelegateGrantPermission.ADD_ATTEMPT,
  DelegateGrantPermission.REORDER_ATTEMPTS,
];

/** How a refusal names the action: "…doesn't include deleting attempts" */
export const ACTION_LABELS: Record<GrantAction, string> = {
  RESOLVE_INCIDENT: 'resolving incidents',
  GIVE_EXTRA: 'giving extras',
  ADD_ATTEMPT: 'adding attempts',
  REORDER_ATTEMPTS: 'reordering attempts',
  EDIT_ATTEMPT: 'editing attempts',
  DELETE_ATTEMPT: 'deleting attempts',
  EXTRAS_FOR_SEVERAL: 'giving extras for several attempts',
  DNF_ALL: 'ruling all attempts DNF',
};

export const groupName = (groupId: string) => activityName(groupId);

export const isGrantRunning = (
  grant: { groupId: string },
  rooms: { currentGroupIds: string[] }[],
) => rooms.some((room) => room.currentGroupIds.includes(grant.groupId));

type AttemptFields = {
  status: AttemptStatus;
  type: AttemptType;
  attemptNumber: number;
  value: number;
  penalty: number | null;
  /** The extra that counts instead; null or 0 for none yet */
  replacedBy?: number | null;
};

/** What a save sends; a replacement left out stays as it is */
type AttemptUpdate = AttemptFields & { updateReplacedBy?: boolean };

/** The extra that counts instead; only an attempt with an extra has one */
const replacementOf = ({ status, replacedBy }: AttemptFields) =>
  (status === AttemptStatus.EXTRA_GIVEN && replacedBy) || null;

/** The save says which extra counts instead, and it isn't the saved one */
const changesReplacement = (before: AttemptFields, after: AttemptUpdate) =>
  after.replacedBy !== undefined &&
  replacementOf(after) !== replacementOf(before);

/**
 * Which grant action a PUT /attempt/:id is. One endpoint serves the incident
 * form, "Give extra attempt" and the edit form, so the change itself says
 * which it was. An extra is one even when the same save corrects the time:
 * editing is part of every grant, giving extras isn't. Making a replaced
 * attempt wait for an extra again gives one too. Resolving only marks
 * an incident resolved, with its details corrected; anything else is editing.
 */
export const actionForAttemptUpdate = (
  before: AttemptFields,
  after: AttemptUpdate,
): GrantAction => {
  if (
    after.status === AttemptStatus.EXTRA_GIVEN &&
    (before.status !== AttemptStatus.EXTRA_GIVEN ||
      (changesReplacement(before, after) && !after.replacedBy))
  ) {
    return DelegateGrantPermission.GIVE_EXTRA;
  }
  if (
    before.status === AttemptStatus.UNRESOLVED &&
    after.status === AttemptStatus.RESOLVED &&
    before.type === after.type &&
    !after.updateReplacedBy
  ) {
    return RESOLVE_INCIDENT;
  }
  return DelegateGrantPermission.EDIT_ATTEMPT;
};

/**
 * Whether a save changes which attempt this is or which attempt counts:
 * its number or type, the extra that replaces it, or an extra taken back.
 */
const rearrangesAttempts = (before: AttemptFields, after: AttemptUpdate) => {
  if (
    before.attemptNumber !== after.attemptNumber ||
    before.type !== after.type ||
    after.updateReplacedBy
  ) {
    return true;
  }
  return after.status === AttemptStatus.EXTRA_GIVEN
    ? changesReplacement(before, after)
    : before.status === AttemptStatus.EXTRA_GIVEN;
};

/**
 * Everything a PUT /attempt/:id needs: the action it is, and the ones the
 * same save does along with it. Resolving an incident may correct its number.
 */
export const actionsForAttemptUpdate = (
  before: AttemptFields,
  after: AttemptUpdate,
): GrantAction[] => {
  const action = actionForAttemptUpdate(before, after);
  if (action === RESOLVE_INCIDENT) return [action];
  const actions = [action];
  if (rearrangesAttempts(before, after)) {
    actions.push(DelegateGrantPermission.REORDER_ATTEMPTS);
  }
  // Neither counts any more, the same as deleting the attempt
  if (
    before.status !== after.status &&
    (after.status === AttemptStatus.VOIDED ||
      after.status === AttemptStatus.SCRAMBLED)
  ) {
    actions.push(DelegateGrantPermission.DELETE_ATTEMPT);
  }
  return actions;
};

/** "12.34", "1:02.34", "DNF", "12.84 (+2)" */
export const formatAttemptTime = (attempt: {
  value: number;
  penalty: number | null;
}) => {
  if (attempt.penalty === DNF_VALUE) return 'DNF';
  if (attempt.penalty === DNS_VALUE) return 'DNS';
  const penalty = attempt.penalty ?? 0;
  const total = attempt.value + penalty * 100;
  const minutes = Math.floor(total / 6000);
  const seconds = ((total % 6000) / 100).toFixed(2);
  const clock =
    minutes > 0 ? `${minutes}:${seconds.padStart(5, '0')}` : seconds;
  return penalty > 0 ? `${clock} (+${penalty})` : clock;
};

/** "attempt 2", "extra 1" */
export const attemptLabel = (attempt: {
  type: AttemptType;
  attemptNumber: number;
}) =>
  `${attempt.type === AttemptType.EXTRA_ATTEMPT ? 'extra' : 'attempt'} ${
    attempt.attemptNumber
  }`;

/** ", extra taken back", ", replaced by extra 2", or nothing */
const describeReplacement = (before: AttemptFields, after: AttemptUpdate) => {
  if (after.status !== AttemptStatus.EXTRA_GIVEN) {
    return before.status === AttemptStatus.EXTRA_GIVEN
      ? ', extra taken back'
      : '';
  }
  if (!changesReplacement(before, after)) return '';
  return after.replacedBy
    ? `, replaced by extra ${after.replacedBy}`
    : `, no longer replaced by extra ${before.replacedBy}`;
};

/**
 * One line for the delegate's list of what the grantee did with an
 * attempt: "Resolved attempt 2: 12.34 → 12.84 (+2)". A new number, an extra
 * taken back and another replacement are named too.
 */
export const describeAttemptUpdate = (
  action: GrantAction,
  before: AttemptFields,
  after: AttemptUpdate,
) => {
  const oldLabel = attemptLabel(before);
  const newLabel = attemptLabel(after);
  const label = oldLabel === newLabel ? oldLabel : `${oldLabel} → ${newLabel}`;
  const replacement = describeReplacement(before, after);
  const from = formatAttemptTime(before);
  const to = formatAttemptTime(after);
  const change = from === to ? to : `${from} → ${to}`;
  switch (action) {
    case RESOLVE_INCIDENT:
      return `Resolved ${label}: ${change}`;
    case DelegateGrantPermission.GIVE_EXTRA:
      return `Gave an extra for ${label} (${change})${replacement}`;
    default:
      return `Edited ${label}: ${change}${replacement}`;
  }
};
