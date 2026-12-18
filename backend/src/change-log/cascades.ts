import { INCLUDING_REMOVED } from '../db/db.service';
import { Prisma } from '../generated/prisma/client';
import { CHANGE_LOG_ENTITIES, Changes } from './changeLog';

type Db = Prisma.TransactionClient;

/** All the records in any of `changes` */
export const mergeChanges = (...changes: Changes[]): Changes => {
  const merged: Changes = {};
  for (const entity of CHANGE_LOG_ENTITIES) {
    const ids = new Set<string>();
    for (const change of changes) {
      for (const id of change[entity] ?? []) ids.add(id);
    }
    if (ids.size > 0) merged[entity] = ids;
  }
  return merged;
};

const ids = (rows: { id: string }[]) => rows.map((row) => row.id);

/** The results the attempts belong to */
export const resultsOfAttempts = async (
  db: Db,
  attemptIds: string[],
): Promise<string[]> =>
  attemptIds.length === 0
    ? []
    : [
        ...new Set(
          (
            await db.attempt.findMany({
              where: {
                id: { in: attemptIds },
                result: { ...INCLUDING_REMOVED },
              },
              select: { resultId: true },
            })
          ).map((attempt) => attempt.resultId),
        ),
      ];

/**
 * What deleting the people changes, read before deleting them: the people,
 * their results, staff activities and manual incidents (deleted with them),
 * the staff activities they replaced someone in, and the results with an
 * attempt or edit they judged or scrambled
 */
export const personDeletionChanges = async (
  db: Db,
  personIds: string[],
): Promise<Changes> => {
  if (personIds.length === 0) return {};
  const inIds = { in: personIds };
  const results = await db.result.findMany({
    where: {
      ...INCLUDING_REMOVED,
      OR: [
        { personId: inIds },
        {
          attempts: {
            some: { OR: [{ judgeId: inIds }, { scramblerId: inIds }] },
          },
        },
        {
          attempts: {
            some: {
              editLogs: {
                some: { OR: [{ judgeId: inIds }, { scramblerId: inIds }] },
              },
            },
          },
        },
      ],
    },
    select: { id: true },
  });
  const staffActivities = await db.staffActivity.findMany({
    where: { OR: [{ personId: inIds }, { replacedById: inIds }] },
    select: { id: true },
  });
  const manualIncidents = await db.manualIncident.findMany({
    where: { personId: inIds },
    select: { id: true },
  });
  return {
    person: personIds,
    result: ids(results),
    staffActivity: ids(staffActivities),
    manualIncident: ids(manualIncidents),
  };
};

/**
 * What deleting the users changes, read before deleting them: the results
 * and devices that name them, which the deletion clears
 */
export const userDeletionChanges = async (
  db: Db,
  userIds: string[],
): Promise<Changes> => {
  if (userIds.length === 0) return {};
  const inIds = { in: userIds };
  const results = await db.result.findMany({
    where: {
      ...INCLUDING_REMOVED,
      OR: [
        { doubleCheckedById: inIds },
        { removedById: inIds },
        { extraGrants: { some: { createdById: inIds } } },
        {
          attempts: {
            some: {
              OR: [
                { updatedById: inIds },
                { editLogs: { some: { editedById: inIds } } },
              ],
            },
          },
        },
      ],
    },
    select: { id: true },
  });
  const devices = await db.device.findMany({
    where: { customRoundSetById: inIds },
    select: { id: true },
  });
  return { result: ids(results), device: ids(devices) };
};

/**
 * What deleting the attempts changes, read before deleting them: their
 * results, and the noteworthy incidents that pointed at them
 */
export const attemptDeletionChanges = async (
  db: Db,
  attemptIds: string[],
): Promise<Changes> => {
  if (attemptIds.length === 0) return {};
  const incidents = await db.noteworthyIncident.findMany({
    where: { attemptId: { in: attemptIds } },
    select: { id: true },
  });
  return {
    result: await resultsOfAttempts(db, attemptIds),
    noteworthyIncident: ids(incidents),
  };
};

/**
 * What deleting the results changes, read before deleting them: the
 * results, and the noteworthy incidents on their attempts
 */
export const resultDeletionChanges = async (
  db: Db,
  resultIds: string[],
): Promise<Changes> => {
  if (resultIds.length === 0) return {};
  const incidents = await db.noteworthyIncident.findMany({
    where: { attempt: { resultId: { in: resultIds } } },
    select: { id: true },
  });
  const rulings = await db.result.findMany({
    where: { ...INCLUDING_REMOVED, removedByRulingOfId: { in: resultIds } },
    select: { id: true },
  });
  return {
    result: [...resultIds, ...ids(rulings)],
    noteworthyIncident: ids(incidents),
  };
};
