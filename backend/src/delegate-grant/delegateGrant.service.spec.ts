import { HttpException, Logger } from '@nestjs/common';
import { AppGateway } from 'src/app.gateway';
import { DbService } from 'src/db/db.service';

import {
  DelegateGrant,
  DelegateGrantPermission,
  Role,
} from '../generated/prisma/client';
import { found } from '../test-utils/found';
import { DelegateGrantService } from './delegateGrant.service';

const GROUP = '333-r1-g2';
const GROUP_STARTED_AT = new Date('2026-01-01T10:00:00Z');
const ROUND = '333-r1';

interface State {
  grants: DelegateGrant[];
  rooms: { id: string; currentGroupIds: string[] }[];
  /** personIds assigned to GROUP */
  assigned: string[];
  /** personIds with an attempt in the room since the grant started */
  solvedInRoom: string[];
  /** resultId -> person and round */
  results: Record<string, { personId: string; roundId: string }>;
  /** The roles of every user; null when the user was deleted */
  roles: Role[] | null;
}

const grant = (fields: Partial<DelegateGrant>): DelegateGrant => ({
  id: 'grant-1',
  userId: 'helper',
  groupId: GROUP,
  permissions: ['GIVE_EXTRA', 'ADD_ATTEMPT', 'REORDER_ATTEMPTS'],
  createdById: 'delegate',
  createdAt: new Date(0),
  activatedAt: null,
  endedAt: null,
  endedById: null,
  ...fields,
});

/** Just enough of Prisma for the queries the access checks make */
const fakeDb = (state: State) => {
  const matches = (g: DelegateGrant, where: any = {}) =>
    (where.userId === undefined || g.userId === where.userId) &&
    (where.endedAt === undefined ||
      (where.endedAt === null ? g.endedAt === null : g.endedAt !== null)) &&
    (where.activatedAt === undefined || g.activatedAt !== null);
  return {
    delegateGrant: {
      findMany: jest.fn(async ({ where }) =>
        state.grants.filter((g) => matches(g, where)),
      ),
      findFirst: jest.fn(
        async ({ where }) =>
          state.grants.find((g) => matches(g, where)) ?? null,
      ),
      findUnique: jest.fn(
        async ({ where }) =>
          state.grants.find((g) => g.id === where.id) ?? null,
      ),
      count: jest.fn(
        async ({ where }) =>
          state.grants.filter((g) => matches(g, where)).length,
      ),
      update: jest.fn(async ({ where, data }) => {
        const updated = found(
          state.grants.find((g) => g.id === where.id),
          'grant',
        );
        Object.assign(updated, data);
        return updated;
      }),
    },
    user: {
      findUnique: jest.fn(async () => state.roles && { roles: state.roles }),
    },
    room: { findMany: jest.fn(async () => state.rooms) },
    staffActivity: {
      findMany: jest.fn(async () =>
        state.assigned.map((personId) => ({ personId })),
      ),
    },
    result: {
      findMany: jest.fn(async () =>
        state.solvedInRoom.map((personId) => ({ personId })),
      ),
      findFirst: jest.fn(async ({ where }) => {
        const result = state.results[where.id];
        return result
          ? { id: where.id, ...result, person: { name: 'Competitor' } }
          : null;
      }),
    },
  };
};

const setup = (overrides: Partial<State> = {}) => {
  const state: State = {
    grants: [grant({})],
    rooms: [{ id: 'room-1', currentGroupIds: [GROUP] }],
    assigned: ['assigned'],
    solvedInRoom: ['walk-in'],
    results: {
      'r-assigned': { personId: 'assigned', roundId: ROUND },
      'r-walk-in': { personId: 'walk-in', roundId: ROUND },
      'r-other': { personId: 'other', roundId: ROUND },
      'r-next-round': { personId: 'assigned', roundId: '333-r2' },
    },
    roles: [Role.STAFF],
    ...overrides,
  };
  const gateway = {
    handleDelegateGrantChanged: jest.fn(),
    handleDelegateGrantAction: jest.fn(),
    removeFromIncidents: jest.fn(),
  };
  const db = fakeDb(state);
  const service = new DelegateGrantService(
    db as unknown as DbService,
    gateway as unknown as AppGateway,
  );
  // The room started the group at GROUP_STARTED_AT
  service.useGroupEnteredAt(() => GROUP_STARTED_AT.getTime());
  return { service, state, gateway, db };
};

const helper = { userId: 'helper', roles: [Role.STAFF] };

const refusal = async (promise: Promise<unknown>) => {
  try {
    await promise;
  } catch (e) {
    expect(e).toBeInstanceOf(HttpException);
    return {
      status: (e as HttpException).getStatus(),
      message: (e as HttpException).message,
    };
  }
  throw new Error('Expected a refusal');
};

describe('DelegateGrantService.authorize', () => {
  it('lets a delegate through without a grant', async () => {
    const { service } = setup({ grants: [] });
    await expect(
      service.authorize({ userId: 'd', roles: [Role.DELEGATE] }, 'DNF_ALL', {
        resultId: 'r-other',
      }),
    ).resolves.toBeNull();
  });

  it('refuses a user without any grant', async () => {
    const { service } = setup({ grants: [] });
    expect(
      await refusal(
        service.authorize(helper, 'RESOLVE_INCIDENT', {
          resultId: 'r-assigned',
        }),
      ),
    ).toEqual({ status: 403, message: 'Only delegates can do this' });
  });

  it('refuses while the group has not started', async () => {
    const { service } = setup({
      rooms: [{ id: 'room-1', currentGroupIds: [] }],
    });
    const { message } = await refusal(
      service.authorize(helper, 'RESOLVE_INCIDENT', { resultId: 'r-assigned' }),
    );
    expect(message).toMatch(/starts when the group starts/);
  });

  it('starts the grant when the group runs, and ends it for good after', async () => {
    const { service, state } = setup();
    await service.authorize(helper, 'RESOLVE_INCIDENT', {
      resultId: 'r-assigned',
    });
    // Scope starts with the group, not with the access: incidents raised
    // before the delegate gave it count too
    expect(state.grants[0].activatedAt).toEqual(GROUP_STARTED_AT);

    state.rooms[0].currentGroupIds = ['333-r1-g3'];
    const { message } = await refusal(
      service.authorize(helper, 'RESOLVE_INCIDENT', { resultId: 'r-assigned' }),
    );
    expect(message).toMatch(/has ended/);
    expect(state.grants[0].endedAt).not.toBeNull();

    // Starting the group again doesn't bring it back
    state.rooms[0].currentGroupIds = [GROUP];
    expect(
      (
        await refusal(
          service.authorize(helper, 'RESOLVE_INCIDENT', {
            resultId: 'r-assigned',
          }),
        )
      ).message,
    ).toMatch(/has ended/);
  });

  it('covers a competitor assigned to the group', async () => {
    const { service } = setup();
    await expect(
      service.authorize(helper, 'RESOLVE_INCIDENT', { resultId: 'r-assigned' }),
    ).resolves.toMatchObject({ id: 'grant-1' });
  });

  it('covers a competitor who solved in the room without being assigned', async () => {
    const { service } = setup();
    await expect(
      service.authorize(helper, 'GIVE_EXTRA', { resultId: 'r-walk-in' }),
    ).resolves.toMatchObject({ id: 'grant-1' });
  });

  it('refuses a competitor outside the group', async () => {
    const { service } = setup();
    const { message } = await refusal(
      service.authorize(helper, 'RESOLVE_INCIDENT', { resultId: 'r-other' }),
    );
    expect(message).toMatch(/doesn't cover this competitor/);
  });

  it('refuses the same competitor in another round', async () => {
    const { service } = setup();
    const { message } = await refusal(
      service.authorize(helper, 'RESOLVE_INCIDENT', {
        resultId: 'r-next-round',
      }),
    );
    expect(message).toMatch(/doesn't cover this competitor/);
  });

  it('adds an attempt for an assigned competitor who has no result yet', async () => {
    const { service } = setup();
    await expect(
      service.authorize(helper, 'ADD_ATTEMPT', {
        personId: 'assigned',
        roundId: ROUND,
      }),
    ).resolves.toMatchObject({ id: 'grant-1' });
  });

  it('refuses adding an attempt for a competitor outside the group', async () => {
    const { service } = setup();
    const { status, message } = await refusal(
      service.authorize(helper, 'ADD_ATTEMPT', {
        personId: 'other',
        roundId: ROUND,
      }),
    );
    expect(status).toBe(403);
    expect(message).toMatch(/doesn't cover this competitor/);
  });

  it('refuses adding an attempt for an assigned competitor in another round', async () => {
    const { service } = setup();
    const { message } = await refusal(
      service.authorize(helper, 'ADD_ATTEMPT', {
        personId: 'assigned',
        roundId: '333-r2',
      }),
    );
    expect(message).toMatch(/doesn't cover this competitor/);
  });

  it('refuses an action the delegate did not tick', async () => {
    const { service } = setup();
    const { status, message } = await refusal(
      service.authorize(helper, 'DELETE_ATTEMPT', { resultId: 'r-assigned' }),
    );
    expect(status).toBe(403);
    expect(message).toMatch(/doesn't include deleting attempts/);
  });

  it.each<{ permissions: DelegateGrantPermission[] }>([
    { permissions: [] },
    { permissions: ['GIVE_EXTRA'] },
    { permissions: ['EDIT_ATTEMPT'] },
  ])(
    'allows editing attempts whatever was ticked: %j',
    async ({ permissions }) => {
      const { service } = setup({ grants: [grant({ permissions })] });
      await expect(
        service.authorize(helper, 'EDIT_ATTEMPT', { resultId: 'r-assigned' }),
      ).resolves.toMatchObject({ id: 'grant-1' });
    },
  );

  it('needs every action of a change in one grant, and names a missing one', async () => {
    const { service, state } = setup({
      grants: [
        grant({ permissions: ['REORDER_ATTEMPTS'] }),
        grant({
          id: 'grant-2',
          groupId: '333-r1-g3',
          permissions: ['DELETE_ATTEMPT'],
        }),
      ],
      rooms: [{ id: 'room-1', currentGroupIds: [GROUP, '333-r1-g3'] }],
    });
    const target = { resultId: 'r-assigned' };
    await expect(
      service.authorize(helper, ['EDIT_ATTEMPT', 'REORDER_ATTEMPTS'], target),
    ).resolves.toMatchObject({ id: 'grant-1' });
    const { status, message } = await refusal(
      service.authorize(helper, ['REORDER_ATTEMPTS', 'DELETE_ATTEMPT'], target),
    );
    expect(status).toBe(403);
    expect(message).toMatch(/doesn't include deleting attempts/);
    await expect(
      service.authorize(helper, 'DELETE_ATTEMPT', target),
    ).resolves.toMatchObject({ id: 'grant-2' });

    state.grants[1].permissions.push('REORDER_ATTEMPTS');
    await expect(
      service.authorize(helper, ['REORDER_ATTEMPTS', 'DELETE_ATTEMPT'], target),
    ).resolves.toMatchObject({ id: 'grant-2' });
  });

  it('refuses editing outside the group and the round', async () => {
    const { service } = setup();
    for (const target of [
      { personId: 'other', roundId: ROUND },
      { personId: 'assigned', roundId: '333-r2' },
    ]) {
      const { status, message } = await refusal(
        service.authorize(helper, 'EDIT_ATTEMPT', target),
      );
      expect(status).toBe(403);
      expect(message).toMatch(/doesn't cover this competitor/);
    }
  });

  it('allows a ticked action', async () => {
    const { service } = setup({
      grants: [grant({ permissions: ['DNF_ALL'] })],
    });
    await expect(
      service.authorize(helper, 'DNF_ALL', { resultId: 'r-assigned' }),
    ).resolves.toMatchObject({ id: 'grant-1' });
  });

  it('refuses after a delegate ended the grant', async () => {
    const { service } = setup({
      grants: [grant({ activatedAt: new Date(), endedAt: new Date() })],
    });
    const { message } = await refusal(
      service.authorize(helper, 'RESOLVE_INCIDENT', { resultId: 'r-assigned' }),
    );
    expect(message).toMatch(/has ended/);
  });
});

describe('DelegateGrantService when access ends', () => {
  const active = (fields: Partial<DelegateGrant> = {}) =>
    grant({ activatedAt: GROUP_STARTED_AT, ...fields });

  it('takes the user out of the incidents room, then tells their panel', async () => {
    const { service, gateway } = setup({ grants: [active()] });
    await service.endGrant('grant-1', 'delegate');
    expect(gateway.removeFromIncidents).toHaveBeenCalledWith('helper');
    expect(gateway.handleDelegateGrantChanged).toHaveBeenCalledTimes(1);
    expect(
      gateway.removeFromIncidents.mock.invocationCallOrder[0],
    ).toBeLessThan(
      gateway.handleDelegateGrantChanged.mock.invocationCallOrder[0],
    );
  });

  it('does the same when the group stops', async () => {
    const { service, gateway } = setup({
      grants: [active()],
      rooms: [{ id: 'room-1', currentGroupIds: [] }],
    });
    await service.syncWithRooms();
    expect(gateway.removeFromIncidents).toHaveBeenCalledWith('helper');
    expect(gateway.handleDelegateGrantChanged).toHaveBeenCalledTimes(1);
  });

  describe('for several users at once', () => {
    const setupTwo = () =>
      setup({
        grants: [active(), active({ id: 'grant-2', userId: 'second' })],
        rooms: [{ id: 'room-1', currentGroupIds: [] }],
      });
    const usersOf = (mock: jest.Mock) => mock.mock.calls.map(([id]) => id);

    beforeEach(() => {
      jest.spyOn(Logger.prototype, 'error').mockImplementation();
    });
    afterEach(() => jest.restoreAllMocks());

    it('takes everyone out when the lookup of one fails', async () => {
      const { service, gateway, db } = setupTwo();
      db.user.findUnique.mockRejectedValueOnce(new Error('No connection'));
      await service.syncWithRooms();
      expect(usersOf(gateway.removeFromIncidents)).toEqual([
        'helper',
        'second',
      ]);
      expect(usersOf(gateway.handleDelegateGrantChanged)).toEqual([
        'helper',
        'second',
      ]);
    });

    it('goes on when one cannot be taken out', async () => {
      const { service, gateway } = setupTwo();
      gateway.removeFromIncidents.mockRejectedValueOnce(new Error('Timeout'));
      await service.syncWithRooms();
      expect(gateway.removeFromIncidents).toHaveBeenCalledWith('second');
      expect(usersOf(gateway.handleDelegateGrantChanged)).toEqual([
        'helper',
        'second',
      ]);
    });

    it('takes out those already ended when saving the next fails', async () => {
      const { service, state, gateway, db } = setupTwo();
      db.delegateGrant.update
        .mockImplementationOnce(async ({ data }) =>
          Object.assign(state.grants[0], data),
        )
        .mockRejectedValueOnce(new Error('No connection'));
      await expect(service.syncWithRooms()).rejects.toThrow('No connection');
      expect(usersOf(gateway.removeFromIncidents)).toEqual(['helper']);
      expect(usersOf(gateway.handleDelegateGrantChanged)).toEqual(['helper']);
    });
  });

  it('leaves the user in the room when access starts', async () => {
    const { service, gateway } = setup();
    await service.syncWithRooms();
    expect(gateway.handleDelegateGrantChanged).toHaveBeenCalledTimes(1);
    expect(gateway.removeFromIncidents).not.toHaveBeenCalled();
  });

  it.each([
    [
      'who has access for another group',
      { grants: [active(), active({ id: 'grant-2', groupId: '333-r1-g3' })] },
    ],
    ['who became a delegate', { grants: [active()], roles: [Role.DELEGATE] }],
  ])('keeps a user %s in the room', async (_who, state) => {
    const { service, gateway } = setup(state);
    await service.endGrant('grant-1', 'delegate');
    expect(gateway.removeFromIncidents).not.toHaveBeenCalled();
    expect(gateway.handleDelegateGrantChanged).toHaveBeenCalledWith('helper');
  });
});

describe('DelegateGrantService.getMine', () => {
  it('lists the competitors an active grant covers', async () => {
    const { service } = setup();
    const [mine] = await service.getMine('helper');
    expect(mine).toMatchObject({ id: 'grant-1', active: true });
    expect(mine.personIds.sort()).toEqual(['assigned', 'walk-in']);
  });

  it('lists nobody for a grant waiting for its group', async () => {
    const { service } = setup({
      rooms: [{ id: 'room-1', currentGroupIds: [] }],
    });
    const [mine] = await service.getMine('helper');
    expect(mine).toMatchObject({ id: 'grant-1', active: false, personIds: [] });
  });
});

describe('DelegateGrantService.filterVisible', () => {
  const incident = (personId: string, roundId = ROUND) => ({
    result: { personId, roundId },
  });

  it('shows a grantee only the incidents the grant covers', async () => {
    const { service } = setup();
    const visible = await service.filterVisible(helper, [
      incident('assigned'),
      incident('walk-in'),
      incident('other'),
      incident('assigned', '333-r2'),
    ]);
    expect(visible).toEqual([incident('assigned'), incident('walk-in')]);
  });

  it.each([Role.ADMIN, Role.DELEGATE])(
    'shows every incident to %s',
    async (role) => {
      const { service } = setup({ grants: [] });
      const all = [incident('other')];
      expect(
        await service.filterVisible({ userId: 'd', roles: [role] }, all),
      ).toBe(all);
    },
  );
});

describe('DelegateGrantService.announceUncoveredGroups (SPEC-015)', () => {
  // Both delegates compete in group 2; group 1 has a free one
  const wcif = {
    persons: [
      {
        name: 'Delegate One',
        roles: ['delegate'],
        assignments: [{ activityId: 12, assignmentCode: 'competitor' }],
      },
      {
        name: 'Delegate Two',
        roles: ['delegate'],
        assignments: [{ activityId: 12, assignmentCode: 'competitor' }],
      },
    ],
    schedule: {
      venues: [
        {
          rooms: [
            {
              name: 'Main',
              activities: [
                {
                  id: 1,
                  activityCode: '333-r1',
                  startTime: '2026-01-01T10:00:00Z',
                  endTime: '2026-01-01T11:00:00Z',
                  childActivities: [
                    {
                      id: 11,
                      activityCode: '333-r1-g1',
                      startTime: '2026-01-01T10:00:00Z',
                      childActivities: [],
                    },
                    {
                      id: 12,
                      activityCode: '333-r1-g2',
                      startTime: '2026-01-01T10:30:00Z',
                      childActivities: [],
                    },
                  ],
                },
              ],
            },
          ],
        },
      ],
    },
  };

  const announcer = (openGrantGroupIds: string[] = []) => {
    const gateway = { handleNoFreeDelegate: jest.fn() };
    const db = {
      competition: { findFirst: jest.fn(async () => ({ wcif })) },
      room: {
        findMany: jest.fn(async () => [
          { name: 'Main', currentGroupIds: ['333-r1-g1'] },
        ]),
      },
      delegateGrant: {
        findMany: jest.fn(async () =>
          openGrantGroupIds.map((groupId) => ({ groupId })),
        ),
      },
    };
    const service = new DelegateGrantService(
      db as unknown as DbService,
      gateway as unknown as AppGateway,
    );
    return { service, gateway };
  };

  it("tells delegates once about the room's next group none of them is free for", async () => {
    const { service, gateway } = announcer();
    await service.announceUncoveredGroups();
    await service.announceUncoveredGroups();
    expect(gateway.handleNoFreeDelegate).toHaveBeenCalledTimes(1);
    expect(gateway.handleNoFreeDelegate).toHaveBeenCalledWith([
      expect.objectContaining({
        groupId: '333-r1-g2',
        running: false,
        roomNames: ['Main'],
        competingDelegates: ['Delegate One', 'Delegate Two'],
      }),
    ]);
  });

  it('stays quiet when someone already has delegate access for it', async () => {
    const { service, gateway } = announcer(['333-r1-g2']);
    await service.announceUncoveredGroups();
    expect(gateway.handleNoFreeDelegate).not.toHaveBeenCalled();
  });
});
