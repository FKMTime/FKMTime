import { isUnofficialEvent } from '../events';
import { Prisma } from '../generated/prisma/client';
import { personDeletionChanges, wcifChanges } from './cascades';

const wcifWith = (rounds: Record<string, unknown>[], eventId = '333') => ({
  events: [{ id: eventId, rounds }],
});

describe('wcifChanges', () => {
  const findMany = jest.fn(async ({ where }) =>
    (where.roundId.in as string[]).map((roundId) => ({
      id: `result-of-${roundId}`,
    })),
  );
  const db = { result: { findMany } } as unknown as Prisma.TransactionClient;
  const official = (eventId: string) => !isUnofficialEvent(eventId);

  beforeEach(() => findMany.mockClear());

  it('logs the results of a round whose cutoff or format changed', async () => {
    const before = wcifWith([
      { id: '333-r1', format: 'a', cutoff: null },
      { id: '333-r2', format: 'a', cutoff: null },
    ]);
    const after = wcifWith([
      {
        id: '333-r1',
        format: 'a',
        cutoff: { numberOfAttempts: 2, attemptResult: 1000 },
      },
      { id: '333-r2', format: 'a', cutoff: null },
    ]);

    expect(await wcifChanges(db, before, after, official)).toEqual({
      result: ['result-of-333-r1'],
    });
  });

  it('logs the results of a round added or removed', async () => {
    const before = wcifWith([{ id: '333-r1', format: 'a' }]);
    const after = wcifWith([{ id: '333-r2', format: 'a' }]);

    expect(await wcifChanges(db, before, after, official)).toEqual({
      result: ['result-of-333-r1', 'result-of-333-r2'],
    });
  });

  it('logs nothing when no round changed, or only other events did', async () => {
    const before = {
      events: [
        { id: '333', rounds: [{ id: '333-r1', format: 'a' }] },
        { id: 'mirror', rounds: [{ id: 'mirror-r1', format: 'a' }] },
      ],
    };
    const after = {
      events: [
        { id: '333', rounds: [{ id: '333-r1', format: 'a' }] },
        { id: 'mirror', rounds: [{ id: 'mirror-r1', format: 'm' }] },
      ],
    };

    expect(await wcifChanges(db, before, after, official)).toEqual({});
    expect(findMany).not.toHaveBeenCalled();
  });
});

describe('personDeletionChanges', () => {
  it('logs what deleting their results unlinks', async () => {
    const db = {
      result: {
        findMany: jest.fn(async ({ where }) => {
          if (where.removedByRulingOfId) return [{ id: 'ruled-result' }];
          if (where.personId && !where.OR) return [{ id: 'own-result' }];
          return [{ id: 'own-result' }, { id: 'judged-result' }];
        }),
      },
      staffActivity: { findMany: jest.fn(async () => [{ id: 'activity' }]) },
      manualIncident: { findMany: jest.fn(async () => []) },
      noteworthyIncident: {
        findMany: jest.fn(async () => [{ id: 'incident' }]),
      },
    } as unknown as Prisma.TransactionClient;

    const changes = await personDeletionChanges(db, ['person-1']);

    expect(changes.person).toEqual(new Set(['person-1']));
    expect(changes.result).toEqual(
      new Set(['own-result', 'judged-result', 'ruled-result']),
    );
    expect(changes.noteworthyIncident).toEqual(new Set(['incident']));
    expect(changes.staffActivity).toEqual(new Set(['activity']));
  });
});
