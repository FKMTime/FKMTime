import { Logger } from '@nestjs/common';

import {
  AttemptStatus,
  AttemptType,
  LiveSyncStatus,
} from '../generated/prisma/client';
import { found } from '../test-utils/found';
import { IntegratedLiveService } from './integratedLive.service';
import { liveAttemptsHash } from './liveAttempts';

const WCA = 'https://wca.example';
const BASE = `${WCA}/api/v1/competitions/ExampleOpen2026/live`;

type Sync = {
  resultId: string;
  status: LiveSyncStatus;
  version: number;
  sentHash: string | null;
  sentAt: Date | null;
  checks: number;
  error: string | null;
  removedFromRound: boolean;
  updatedAt: Date;
};

const attempt = (attemptNumber: number, value: number) => ({
  id: `att-${attemptNumber}-${value}`,
  attemptNumber,
  value,
  penalty: 0,
  type: AttemptType.STANDARD_ATTEMPT,
  status: AttemptStatus.STANDARD,
  replacedBy: null,
});

/** Just enough of Prisma for the worker's queries, over in-memory rows */
const createStore = () => {
  const results = new Map<string, Record<string, unknown>>();
  const syncs = new Map<string, Sync>();
  const clears: { id: string; roundId: string; wcaRegistrationId: number }[] =
    [];
  const competition = {
    id: 'competition-1',
    wcaId: 'ExampleOpen2026',
    wcaScoretakingSoftware: 'internal',
    scoretakingToken: null,
    wcif: {
      events: [
        {
          id: '333',
          rounds: [
            {
              id: '333-r1',
              format: 'a',
              timeLimit: { centiseconds: 60000, cumulativeRoundIds: [] },
              cutoff: null,
            },
            { id: '333-r2', format: 'a', timeLimit: null, cutoff: null },
            { id: '333-r3', format: 'h', timeLimit: null, cutoff: null },
          ],
        },
      ],
    },
  };
  const withResult = (sync: Sync) => ({
    ...sync,
    result: results.get(sync.resultId),
  });
  const matches = (sync: Sync, where: Record<string, any> = {}) => {
    if (where.status?.in && !where.status.in.includes(sync.status))
      return false;
    if (typeof where.status === 'string' && where.status !== sync.status) {
      return false;
    }
    if (where.resultId?.in && !where.resultId.in.includes(sync.resultId)) {
      return false;
    }
    if (typeof where.resultId === 'string' && where.resultId !== sync.resultId)
      return false;
    if (where.version !== undefined && where.version !== sync.version) {
      return false;
    }
    if (where.updatedAt?.lte && sync.updatedAt > where.updatedAt.lte) {
      return false;
    }
    if (
      where.sentAt?.lte &&
      !(sync.sentAt && sync.sentAt <= where.sentAt.lte)
    ) {
      return false;
    }
    if (
      where.result?.roundId &&
      results.get(sync.resultId)?.roundId !== where.result.roundId
    ) {
      return false;
    }
    return true;
  };
  const write = (
    resultId: string,
    { version, ...data }: Omit<Partial<Sync>, 'version'> & { version?: any },
  ) => {
    const sync = found(syncs.get(resultId), `sync for ${resultId}`);
    sync.version += version?.increment ?? 0;
    Object.assign(sync, data, { updatedAt: new Date() });
    return sync;
  };
  const prisma = {
    competition: { findFirst: jest.fn(async () => competition) },
    result: {
      findMany: jest.fn(async ({ where }) =>
        [...results.values()].filter((r) => r.roundId === where.roundId),
      ),
    },
    liveSync: {
      findMany: jest.fn(async ({ where }) =>
        [...syncs.values()].filter((s) => matches(s, where)).map(withResult),
      ),
      update: jest.fn(async ({ where, data }) => write(where.resultId, data)),
      updateMany: jest.fn(async ({ where, data }) => {
        [...syncs.values()]
          .filter((s) => matches(s, where))
          .forEach((s) => write(s.resultId, data));
      }),
      upsert: jest.fn(async ({ where, create, update }) => {
        if (syncs.has(where.resultId)) return write(where.resultId, update);
        const sync = {
          version: 0,
          sentHash: null,
          sentAt: null,
          checks: 0,
          error: null,
          removedFromRound: false,
          updatedAt: new Date(),
          ...create,
        };
        syncs.set(where.resultId, sync);
        return sync;
      }),
    },
    liveClear: {
      findMany: jest.fn(async () => [...clears]),
      delete: jest.fn(async ({ where }) => {
        clears.splice(
          clears.findIndex((c) => c.id === where.id),
          1,
        );
      }),
      upsert: jest.fn(async ({ create }) => {
        clears.push({ id: `clear-${clears.length}`, ...create });
      }),
    },
    $transaction: jest.fn(async (operations) => Promise.all(operations)),
  };
  const addResult = (
    id: string,
    wcaRegistrationId: number | null,
    attempts: ReturnType<typeof attempt>[],
    roundId = '333-r1',
  ) => {
    const result = {
      id,
      roundId,
      removedAt: null as Date | null,
      attempts,
      person: { wcaRegistrationId },
    };
    results.set(id, result);
    return result;
  };
  /** The sync row a test knows the worker made */
  const sync = (resultId: string) =>
    found(syncs.get(resultId), `sync for ${resultId}`);
  /** Deletes a result the way the database does: its sync row goes with it */
  const deleteResult = (id: string) => {
    results.delete(id);
    syncs.delete(id);
  };
  return {
    prisma,
    syncs,
    sync,
    clears,
    competition,
    addResult,
    deleteResult,
  };
};

describe('IntegratedLiveService', () => {
  const origin = process.env.WCA_ORIGIN;
  let store: ReturnType<typeof createStore>;
  let connection: { getAccessToken: jest.Mock; authorizedFetch: jest.Mock };
  let service: IntegratedLiveService;
  /** What the fake WCA holds per registration id, read back by GET round */
  let held: Map<number, { value: number; attempt_number: number }[]>;
  let respond: (url: string, init: RequestInit) => Partial<Response> | null;

  const json = (status: number, body: unknown = {}) =>
    ({ status, ok: status < 300, json: async () => body }) as Response;

  const calls = () =>
    connection.authorizedFetch.mock.calls.map(
      ([url, init]) => `${init?.method ?? 'GET'} ${url.replace(BASE, '')}`,
    );

  beforeEach(() => {
    process.env.WCA_ORIGIN = WCA;
    store = createStore();
    held = new Map([
      [101, []],
      [102, []],
    ]);
    respond = () => null;
    connection = {
      getAccessToken: jest.fn().mockResolvedValue('token'),
      authorizedFetch: jest.fn(async (url: string, init: RequestInit = {}) => {
        const custom = respond(url, init);
        if (custom) return custom;
        if ((init.method ?? 'GET') === 'GET') {
          return json(200, {
            results: [...held].map(([registration_id, attempts]) => ({
              registration_id,
              attempts,
            })),
          });
        }
        if (url.endsWith('/batch')) {
          for (const entry of JSON.parse(init.body as string).results) {
            held.set(entry.registration_id, entry.attempts);
          }
          return json(202, { status: 'ok' });
        }
        if (url.endsWith('/clear')) return json(200, { status: 'ok' });
        return json(404);
      }),
    };
    service = new IntegratedLiveService(
      store.prisma as never,
      connection as never,
    );
  });

  afterEach(() => {
    jest.restoreAllMocks();
    process.env.WCA_ORIGIN = origin;
  });

  it('sends dirty results of a round in one batch, with registration ids', async () => {
    store.addResult('r1', 101, [attempt(1, 1234), attempt(2, 1500)]);
    store.addResult('r2', 102, [attempt(1, 2000)]);
    await service.markDirty(['r1', 'r2']);

    await service.run();

    expect(calls()).toEqual([
      'GET /rounds/333-r1',
      'POST /rounds/333-r1/batch',
    ]);
    const body = JSON.parse(
      connection.authorizedFetch.mock.calls[1][1].body as string,
    );
    expect(body.results).toEqual([
      {
        registration_id: 101,
        attempts: [
          { attempt_number: 1, value: 1234 },
          { attempt_number: 2, value: 1500 },
        ],
      },
      { registration_id: 102, attempts: [{ attempt_number: 1, value: 2000 }] },
    ]);
    expect(store.syncs.get('r1')).toMatchObject({
      status: LiveSyncStatus.SENT,
      sentHash: liveAttemptsHash(body.results[0].attempts),
    });
  });

  it('waits, without calling the WCA, when there is no working connection', async () => {
    connection.getAccessToken.mockResolvedValue(null);
    store.addResult('r1', 101, [attempt(1, 1234)]);
    await service.markDirty(['r1']);

    await service.run();

    expect(connection.authorizedFetch).not.toHaveBeenCalled();
    expect(store.sync('r1').status).toBe(LiveSyncStatus.DIRTY);
  });

  it('does nothing when results go somewhere else', async () => {
    store.competition.wcaScoretakingSoftware = 'wca_live';
    store.addResult('r1', 101, [attempt(1, 1234)]);
    await service.markDirty(['r1']);

    await service.run();

    expect(connection.authorizedFetch).not.toHaveBeenCalled();
  });

  it('marks what it cannot send, with the reason', async () => {
    store.addResult('no-registration', null, [attempt(1, 1234)]);
    store.addResult('not-in-round', 999, [attempt(1, 1234)]);
    store.addResult('over-limit', 101, [attempt(1, 61000)]);
    await service.markDirty(['no-registration', 'not-in-round', 'over-limit']);

    await service.run();

    expect(store.syncs.get('no-registration')).toMatchObject({
      status: LiveSyncStatus.NOT_SENDABLE,
      error: 'No WCA registration',
    });
    expect(store.sync('not-in-round').status).toBe(LiveSyncStatus.NOT_IN_ROUND);
    expect(store.syncs.get('over-limit')).toMatchObject({
      status: LiveSyncStatus.REJECTED,
      error: 'Attempt 1 is over the time limit',
    });
    expect(calls()).not.toContain('POST /rounds/333-r1/batch');
  });

  it('sends nothing of a head-to-head round and marks why', async () => {
    store.addResult('final', 101, [attempt(1, 1234)], '333-r3');
    await service.markDirty(['final']);

    await service.run();

    expect(store.syncs.get('final')).toMatchObject({
      status: LiveSyncStatus.REJECTED,
      error: 'Head-to-head rounds are not sent to live results',
    });
    expect(calls()).toEqual([]);
  });

  it('empties a result with no attempts left instead of writing it', async () => {
    store.addResult('r1', 101, []);
    await service.markDirty(['r1']);

    await service.run();

    expect(calls()).toContain('PUT /rounds/333-r1/101/clear');
    expect(store.sync('r1').status).toBe(LiveSyncStatus.SENT);
  });

  it('clears the WCA copy of a deleted result', async () => {
    await service.queueClear('333-r1', 101);

    await service.run();

    expect(calls()).toEqual(['PUT /rounds/333-r1/101/clear']);
    expect(store.clears).toHaveLength(0);
  });

  it('drops a clear for a round that is not in the competition', async () => {
    await service.queueClear('333-r1/../../../../users/me#', 101);

    await service.run();

    expect(calls()).toEqual([]);
    expect(store.clears).toHaveLength(0);
  });

  it('marks the entry the WCA refused and sends the rest again later', async () => {
    store.addResult('r1', 101, [attempt(1, 1234)]);
    store.addResult('r2', 102, [attempt(1, 2000)]);
    await service.markDirty(['r1', 'r2']);
    respond = (url) =>
      url.endsWith('/batch')
        ? json(422, {
            status: 'user is not part of this round',
            registration_id: 102,
          })
        : null;

    await service.run();

    expect(store.syncs.get('r2')).toMatchObject({
      status: LiveSyncStatus.NOT_IN_ROUND,
      error: 'user is not part of this round',
    });
    expect(store.sync('r1').status).toBe(LiveSyncStatus.DIRTY);
  });

  it('backs off after a 429 and sends nothing more for a while', async () => {
    store.addResult('r1', 101, [attempt(1, 1234)]);
    await service.markDirty(['r1']);
    respond = () => json(429);

    await service.run();
    connection.authorizedFetch.mockClear();
    await service.run();

    expect(connection.authorizedFetch).not.toHaveBeenCalled();
    expect(store.sync('r1').status).toBe(LiveSyncStatus.DIRTY);
  });

  it('never makes more than 30 requests a minute', async () => {
    const now = jest.spyOn(Date, 'now').mockReturnValue(0);
    for (let i = 0; i < 40; i += 1) await service.queueClear('333-r1', i);

    await service.run();
    await service.run();

    expect(connection.authorizedFetch).toHaveBeenCalledTimes(30);
    expect(store.clears).toHaveLength(10);

    now.mockReturnValue(59_999);
    await service.run();
    expect(connection.authorizedFetch).toHaveBeenCalledTimes(30);

    now.mockReturnValue(60_000);
    await service.run();
    expect(connection.authorizedFetch).toHaveBeenCalledTimes(40);
    expect(store.clears).toHaveLength(0);
  });

  describe('reading back', () => {
    const sentLongAgo = async (hash: string) => {
      store.addResult('r1', 101, [attempt(1, 1234)]);
      await service.markDirty(['r1']);
      Object.assign(store.sync('r1'), {
        status: LiveSyncStatus.SENT,
        sentHash: hash,
        sentAt: new Date(Date.now() - 60_000),
      });
    };

    it('confirms a result the WCA holds as sent', async () => {
      const attempts = [{ attempt_number: 1, value: 1234 }];
      held.set(101, attempts);
      await sentLongAgo(liveAttemptsHash(attempts));

      await service.run();

      expect(store.sync('r1').status).toBe(LiveSyncStatus.CONFIRMED);
    });

    it('sends again after three read-backs that do not match', async () => {
      await sentLongAgo(liveAttemptsHash([{ attempt_number: 1, value: 1234 }]));

      await service.run();
      await service.run();
      expect(store.syncs.get('r1')).toMatchObject({
        status: LiveSyncStatus.SENT,
        checks: 2,
      });
      await service.run();

      expect(store.sync('r1').status).toBe(LiveSyncStatus.DIRTY);
    });
  });

  describe('a result that changes while it is being sent', () => {
    /** Runs `change` once, after the WCA took the request, before we hear */
    const during = (method: string, path: string, change: () => unknown) => {
      const answer = found(
        connection.authorizedFetch.getMockImplementation(),
        'the fake WCA',
      );
      let done = false;
      connection.authorizedFetch.mockImplementation(
        async (url: string, init: RequestInit = {}) => {
          const response = await answer(url, init);
          if (!done && init.method === method && url.endsWith(path)) {
            done = true;
            await change();
          }
          return response;
        },
      );
    };

    it('goes again with its new attempts', async () => {
      const result = store.addResult('r1', 101, [attempt(1, 1234)]);
      store.addResult('r2', 102, [attempt(1, 2000)]);
      await service.markDirty(['r1', 'r2']);
      during('POST', '/batch', async () => {
        result.attempts = [attempt(1, 1434)];
        await service.markDirty(['r1']);
      });

      await service.run();
      expect(store.sync('r1').status).toBe(LiveSyncStatus.DIRTY);
      expect(store.sync('r2').status).toBe(LiveSyncStatus.SENT);

      await service.run();
      expect(held.get(101)).toEqual([{ attempt_number: 1, value: 1434 }]);
      expect(store.syncs.get('r1')).toMatchObject({
        status: LiveSyncStatus.SENT,
        sentHash: liveAttemptsHash([{ attempt_number: 1, value: 1434 }]),
      });
    });

    it('goes again when the WCA refused what it was before', async () => {
      const result = store.addResult('r1', 101, [attempt(1, 1234)]);
      await service.markDirty(['r1']);
      respond = (url) =>
        url.endsWith('/batch') ? json(422, { status: 'wrong attempts' }) : null;
      during('POST', '/batch', async () => {
        result.attempts = [attempt(1, 1434)];
        await service.markDirty(['r1']);
      });

      await service.run();

      expect(store.syncs.get('r1')).toMatchObject({
        status: LiveSyncStatus.DIRTY,
        error: null,
      });
    });

    it('goes again when it was being emptied', async () => {
      const result = store.addResult('r1', 101, []);
      await service.markDirty(['r1']);
      during('PUT', '/101/clear', async () => {
        result.attempts = [attempt(1, 1234)];
        await service.markDirty(['r1']);
      });

      await service.run();
      expect(store.sync('r1').status).toBe(LiveSyncStatus.DIRTY);

      await service.run();
      expect(held.get(101)).toEqual([{ attempt_number: 1, value: 1234 }]);
    });

    it.each([
      ['matches', [{ attempt_number: 1, value: 1234 }]],
      ['does not match', []],
    ])(
      'goes again when what the WCA holds %s the last send',
      async (_, holds) => {
        store.addResult('r1', 101, [attempt(1, 1234)]);
        await service.markDirty(['r1']);
        Object.assign(store.sync('r1'), {
          status: LiveSyncStatus.SENT,
          sentHash: liveAttemptsHash([{ attempt_number: 1, value: 1234 }]),
          sentAt: new Date(Date.now() - 60_000),
        });
        held.set(101, holds);
        const answer = found(
          connection.authorizedFetch.getMockImplementation(),
          'the fake WCA',
        );
        connection.authorizedFetch.mockImplementationOnce(async (url, init) => {
          const response = await answer(url, init);
          await service.markDirty(['r1']);
          return response;
        });

        await service.run();

        expect(store.syncs.get('r1')).toMatchObject({
          status: LiveSyncStatus.DIRTY,
          checks: 0,
        });
      },
    );

    it('comes back to the round when its removal is undone meanwhile', async () => {
      const result = store.addResult('r2', 101, [attempt(1, 1234)], '333-r2');
      result.removedAt = new Date();
      await service.markDirty(['r2']);
      respond = (url, init) => {
        if (init.method === 'DELETE') {
          held.delete(101);
          return json(200, { status: 'ok', quit: 1 });
        }
        if (init.method === 'PUT' && url.endsWith('/rounds/333-r2/101')) {
          held.set(101, []);
          return json(200, { status: 'ok' });
        }
        return null;
      };
      during('DELETE', '/101', async () => {
        result.removedAt = null;
        await service.markDirty(['r2']);
      });

      await service.run();
      expect(store.sync('r2')).toMatchObject({
        status: LiveSyncStatus.DIRTY,
        removedFromRound: true,
      });

      await service.run();
      expect(held.get(101)).toEqual([{ attempt_number: 1, value: 1234 }]);
      expect(store.sync('r2')).toMatchObject({
        status: LiveSyncStatus.SENT,
        removedFromRound: false,
      });
    });

    it('does not hold up the others when it is deleted', async () => {
      store.addResult('r1', 101, [attempt(1, 1234)]);
      store.addResult('r2', 102, [attempt(1, 2000)]);
      await service.markDirty(['r1', 'r2']);
      during('POST', '/batch', () => store.deleteResult('r1'));
      const logged = jest.spyOn(Logger.prototype, 'error');

      await service.run();

      // One failed update would undo the whole batch's
      expect(logged).not.toHaveBeenCalled();
      expect(store.syncs.has('r1')).toBe(false);
      expect(store.sync('r2').status).toBe(LiveSyncStatus.SENT);
    });

    it('is in the answer to a resubmit made during another send', async () => {
      const result = store.addResult('r1', 101, [attempt(1, 1234)]);
      await service.markDirty(['r1']);
      let resubmitted: ReturnType<typeof service.sendRoundNow> | undefined;
      during('POST', '/batch', async () => {
        result.attempts = [attempt(1, 1434)];
        resubmitted = service.sendRoundNow('333-r1');
        // Lets it queue the round before this send ends
        await new Promise((resolve) => setImmediate(resolve));
      });

      await service.run();

      expect(await resubmitted).toMatchObject({ accepted: 1, waiting: 0 });
      expect(held.get(101)).toEqual([{ attempt_number: 1, value: 1434 }]);
    });
  });

  it('reports how a resubmitted round went', async () => {
    store.addResult('r1', 101, [attempt(1, 1234)]);
    store.addResult('r2', null, [attempt(1, 2000)]);

    const reply = await service.sendRoundNow('333-r1');

    expect(reply).toMatchObject({ accepted: 1, notAccepted: 1, waiting: 0 });
  });

  describe('running rounds', () => {
    it('opens a first round that is not open yet, then sends to it', async () => {
      held.clear();
      store.addResult('r1', 101, [attempt(1, 1234)]);
      await service.markDirty(['r1']);
      respond = (url, init) => {
        if (init.method === 'PUT' && url.endsWith('/rounds/333-r1/open')) {
          held.set(101, []);
          return json(200, { status: 'ok' });
        }
        return null;
      };

      await service.run();

      expect(calls()).toEqual([
        'GET /rounds/333-r1',
        'PUT /rounds/333-r1/open',
        'GET /rounds/333-r1',
        'POST /rounds/333-r1/batch',
      ]);
      expect(store.sync('r1').status).toBe(LiveSyncStatus.SENT);
    });

    it('adds a competitor registered for the event to a first round', async () => {
      store.addResult('late', 105, [attempt(1, 1500)]);
      await service.markDirty(['late']);
      respond = (url, init) => {
        if (url.endsWith('/addable_competitors')) {
          return json(200, {
            registrations: [{ id: 105, competing: { event_ids: ['333'] } }],
          });
        }
        if (init.method === 'PUT' && url.endsWith('/rounds/333-r1/105')) {
          held.set(105, []);
          return json(200, { status: 'ok' });
        }
        return null;
      };

      await service.run();

      expect(calls()).toContain('PUT /rounds/333-r1/105');
      expect(store.sync('late').status).toBe(LiveSyncStatus.SENT);
    });

    it('does not add someone who is not registered for the event', async () => {
      store.addResult('other', 106, [attempt(1, 1500)]);
      await service.markDirty(['other']);
      respond = (url) =>
        url.endsWith('/addable_competitors')
          ? json(200, {
              registrations: [{ id: 106, competing: { event_ids: ['222'] } }],
            })
          : null;

      await service.run();

      expect(calls()).not.toContain('PUT /rounds/333-r1/106');
      expect(store.syncs.get('other')).toMatchObject({
        status: LiveSyncStatus.NOT_IN_ROUND,
        error: 'Not registered for 333 on the WCA website',
      });
    });

    it('never adds anyone to a later round on its own', async () => {
      store.addResult('r2', 101, [attempt(1, 1234)], '333-r2');
      await service.markDirty(['r2']);
      respond = (url, init) =>
        (init.method ?? 'GET') === 'GET' && url.endsWith('/rounds/333-r2')
          ? json(200, { results: [{ registration_id: 102, attempts: [] }] })
          : null;

      await service.run();

      expect(store.syncs.get('r2')).toMatchObject({
        status: LiveSyncStatus.NOT_IN_ROUND,
        error:
          "Didn't advance to 3x3x3 Cube, Round 2 in WCA Integrated Live Results",
      });
    });

    it('removes a competitor from the round after a Regulation 9t removal', async () => {
      const result = store.addResult('r1', 101, [attempt(1, 1234)]);
      result.removedAt = new Date();
      await service.markDirty(['r1']);
      respond = (url, init) =>
        init.method === 'DELETE' ? json(200, { status: 'ok', quit: 1 }) : null;

      await service.run();

      expect(calls()).toEqual([
        'GET /rounds/333-r1',
        'PUT /rounds/333-r1/101/clear',
        'DELETE /rounds/333-r1/101',
      ]);
      expect(store.syncs.get('r1')).toMatchObject({
        status: LiveSyncStatus.CONFIRMED,
        removedFromRound: true,
      });
    });

    it('adds them back when the ruling is restored', async () => {
      store.addResult('r2', 101, [attempt(1, 1234)], '333-r2');
      await service.markDirty(['r2']);
      store.sync('r2').removedFromRound = true;
      respond = (url, init) => {
        const method = init.method ?? 'GET';
        if (method === 'GET' && url.endsWith('/rounds/333-r2')) {
          return json(200, {
            results: [{ registration_id: 102, attempts: [] }],
          });
        }
        if (method === 'PUT' && url.endsWith('/rounds/333-r2/101')) {
          return json(200, { status: 'ok' });
        }
        return null;
      };

      await service.run();

      expect(calls()).toEqual([
        'GET /rounds/333-r2',
        'PUT /rounds/333-r2/101',
        'POST /rounds/333-r2/batch',
      ]);
      expect(store.syncs.get('r2')).toMatchObject({
        status: LiveSyncStatus.SENT,
        removedFromRound: false,
      });
    });

    it('says so when the WCA refuses to remove them from the round', async () => {
      const result = store.addResult('r1', 101, [attempt(1, 1234)]);
      result.removedAt = new Date();
      await service.markDirty(['r1']);
      respond = (url, init) =>
        init.method === 'DELETE'
          ? json(400, { status: 'Cannot quit competitor with results' })
          : null;

      await service.run();

      expect(store.syncs.get('r1')).toMatchObject({
        status: LiveSyncStatus.REJECTED,
        error:
          'Emptied, but not quit from the round: Cannot quit competitor with results',
      });
    });
  });
});
