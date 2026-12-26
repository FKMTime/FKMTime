import { NotFoundException } from '@nestjs/common';

import { DbService } from '../db/db.service';
import { StaffRole } from '../generated/prisma/client';
import { storedWcifOf } from '../test-utils/stored-wcif';
import { ReplacementsService } from './replacements.service';

const GROUP = '333-r2-g1';
const NOW = Date.parse('2030-05-04T10:05:00Z');

const wcif = (format: string) => ({
  events: [
    {
      id: '333',
      rounds: [
        { id: '333-r1', format: 'a', cutoff: null, timeLimit: null },
        { id: '333-r2', format, cutoff: null, timeLimit: null },
      ],
    },
  ],
  persons: [
    {
      registrantId: 1,
      name: 'Invented One',
      roles: [],
      personalBests: [
        { eventId: '333', type: 'single', best: 900 },
        { eventId: '333', type: 'average', best: 1100 },
      ],
    },
    { registrantId: 2, name: 'Invented Two', roles: ['organizer'] },
  ],
  schedule: {
    venues: [
      {
        timezone: 'Europe/Warsaw',
        rooms: [
          {
            id: 1,
            name: 'Main',
            activities: [
              {
                activityCode: '333-r2',
                startTime: '2030-05-04T10:00:00Z',
                endTime: '2030-05-04T10:30:00Z',
                childActivities: [
                  {
                    activityCode: GROUP,
                    startTime: '2030-05-04T10:00:00Z',
                    endTime: '2030-05-04T10:30:00Z',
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
});

const person = (id: string, registrantId: number, over: object = {}) => ({
  id,
  name: id,
  avatarUrl: null,
  registrantId,
  wcaId: '2030TEST01',
  checkedInAt: null,
  fkmTimeHistory: null,
  ...over,
});

const attempts = (values: number[]) =>
  values.map((value, i) => ({
    id: `attempt${i}`,
    attemptNumber: i + 1,
    type: 'STANDARD_ATTEMPT',
    status: 'STANDARD',
    replacedBy: null,
    value,
    penalty: 0,
    solvedAt: null,
    scrambledAt: null,
    extraGrantId: null,
  }));

describe('ReplacementsService', () => {
  const setup = ({
    format = 'a',
    persons = [person('One', 1)],
    rows = [] as object[],
    results = [] as object[],
    bracketFinished = false,
  } = {}) => {
    const prisma = {
      room: {
        findMany: jest.fn().mockResolvedValue([
          {
            name: 'Main',
            currentGroupIds: [GROUP],
            startedGroupIds: [GROUP],
          },
        ]),
      },
      staffActivity: {
        // The second query, of a round's competitors, asks for the person too
        findMany: jest.fn(async ({ where }) => (where ? [] : rows)),
      },
      person: { findMany: jest.fn().mockResolvedValue(persons) },
      result: {
        findMany: jest.fn(async ({ where }) =>
          where.removedAt ? [] : results,
        ),
      },
      extraGrant: { findMany: jest.fn().mockResolvedValue([]) },
      attempt: {
        findMany: jest.fn().mockResolvedValue([]),
        groupBy: jest.fn().mockResolvedValue([]),
      },
      h2hBracket: {
        findMany: jest
          .fn()
          .mockResolvedValue(bracketFinished ? [{ roundId: '333-r2' }] : []),
      },
    };
    return new ReplacementsService(
      prisma as unknown as DbService,
      storedWcifOf(wcif(format)),
    );
  };
  const ids = (list: { person: { id: string } }[]) =>
    list.map((r) => r.person.id);

  it('answers 404 for a group neither scheduled nor running', async () => {
    await expect(
      setup().forGroup('444-r1-g1', StaffRole.JUDGE, NOW),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it('counts earlier FKMTime competitions in the job, and manages without them', async () => {
    const service = setup({
      persons: [
        person('Unknown', 11),
        person('Scrambled', 12, {
          fkmTimeHistory: { judged: 0, scrambled: 3 },
        }),
        person('Judged', 13, { fkmTimeHistory: { judged: 2, scrambled: 0 } }),
      ],
    });
    const scramblers = await service.forGroup(GROUP, StaffRole.SCRAMBLER, NOW);
    expect(ids(scramblers.experienced)).toEqual(['Scrambled']);
    const judges = await service.forGroup(GROUP, StaffRole.JUDGE, NOW);
    expect(ids(judges.experienced)).toEqual(['Judged']);
    expect(judges.others.every((r) => r.personalBest === null)).toBe(true);
  });

  it('takes a check-in on the day as seen, in the venue timezone', async () => {
    const service = setup({
      persons: [
        // 4 May, 00:30 in Warsaw
        person('Today', 11, { checkedInAt: new Date('2030-05-03T22:30:00Z') }),
        person('Before', 12, { checkedInAt: new Date('2030-05-03T10:00:00Z') }),
      ],
    });
    const { others } = await service.forGroup(GROUP, StaffRole.JUDGE, NOW);
    expect(others.map((r) => [r.person.id, r.seenToday])).toEqual([
      ['Today', true],
      ['Before', false],
    ]);
  });

  it.each([
    ['a', { type: 'average', value: 1000 }],
    ['3', { type: 'single', value: 900 }],
  ])(
    'ranks by what a round of format %s ranks by, lowered by results here',
    async (format, personalBest) => {
      const service = setup({
        format,
        results: [
          {
            personId: 'One',
            roundId: '333-r1',
            person: { registrantId: 1 },
            attempts: attempts([1000, 1000, 1000, 1000, 1000]),
          },
        ],
      });
      const { others } = await service.forGroup(
        GROUP,
        StaffRole.SCRAMBLER,
        NOW,
      );
      expect(others[0].personalBest).toEqual(personalBest);
    },
  );

  it('waits for the round to be over in a head-to-head round', async () => {
    const competing = {
      format: 'h',
      rows: [
        {
          personId: 'One',
          groupId: GROUP,
          role: StaffRole.COMPETITOR,
          status: 'PRESENT',
          isAssigned: true,
          noShow: false,
          replacedById: null,
        },
      ],
      results: [
        {
          personId: 'One',
          roundId: '333-r2',
          person: { registrantId: 1 },
          attempts: attempts([1000, 1000, 1000, 1000, 1000]),
        },
      ],
    };
    const during = await setup(competing).forGroup(GROUP, StaffRole.JUDGE, NOW);
    expect(during.others).toEqual([]);
    const after = await setup({
      ...competing,
      bracketFinished: true,
    }).forGroup(GROUP, StaffRole.JUDGE, NOW);
    expect(ids(after.others)).toEqual(['One']);
  });

  it('never recommends organizers', async () => {
    const history = { fkmTimeHistory: { judged: 5, scrambled: 5 } };
    const checkedIn = { checkedInAt: new Date(NOW) };
    const found = await setup({
      persons: [
        person('One', 1, { ...history, ...checkedIn }),
        person('Organizer', 2, { ...history, ...checkedIn }),
      ],
    }).forGroup(GROUP, StaffRole.JUDGE, NOW);
    expect(ids(found.recommended)).toEqual(['One']);
    expect(ids(found.experienced)).toEqual(['Organizer']);
  });
});
