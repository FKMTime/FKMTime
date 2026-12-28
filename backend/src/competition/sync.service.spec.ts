import { logChanges } from '../change-log/changeLog';
import { SyncService } from './sync.service';

jest.mock('../change-log/changeLog', () => ({
  ...jest.requireActual('../change-log/changeLog'),
  logChanges: jest.fn(),
}));

describe('SyncService', () => {
  describe('updateWcif', () => {
    const wcif = {
      statusCode: 200,
      name: 'Test Open',
      countryIso2: 'PL',
      schedule: {
        venues: [
          {
            rooms: [
              {
                name: 'Main',
                color: '#000000',
                activities: [
                  {
                    id: 1,
                    activityCode: '333-r1',
                    childActivities: [
                      { id: 2, activityCode: '333-r1-g1', childActivities: [] },
                      { id: 3, activityCode: '333-r1-g2', childActivities: [] },
                    ],
                  },
                ],
              },
            ],
          },
        ],
      },
      persons: [
        {
          registrantId: 1,
          name: 'Alex Doe',
          wcaId: null,
          gender: 'o',
          countryIso2: 'PL',
          assignments: [{ activityId: 2, assignmentCode: 'competitor' }],
        },
        {
          registrantId: 2,
          name: 'Sam Roe',
          wcaId: null,
          gender: 'o',
          countryIso2: 'PL',
          assignments: [],
        },
      ],
    };
    const activity = (
      id: string,
      personId: string,
      groupId: string,
      role: string,
      isAssigned: boolean,
      status = 'ABSENT',
    ) => ({ id, personId, groupId, role, isAssigned, status });

    const setup = (existingActivities: ReturnType<typeof activity>[]) => {
      const persons = wcif.persons.map((person) => ({
        id: `person-${person.registrantId}`,
        registrantId: person.registrantId,
        name: person.name,
        wcaId: person.wcaId,
        gender: person.gender,
        countryIso2: person.countryIso2,
      }));
      const prisma = {
        user: { findFirst: jest.fn().mockResolvedValue({ id: 'user-1' }) },
        room: {
          findMany: jest.fn().mockResolvedValue([{ name: 'Main' }]),
          createManyAndReturn: jest.fn().mockResolvedValue([]),
        },
        person: {
          findMany: jest.fn().mockResolvedValue(persons),
          createManyAndReturn: jest.fn().mockResolvedValue([]),
          update: jest.fn(),
          deleteMany: jest.fn(),
        },
        staffActivity: {
          findMany: jest.fn().mockResolvedValue(existingActivities),
          createManyAndReturn: jest.fn().mockResolvedValue([]),
          updateMany: jest.fn(),
          deleteMany: jest.fn(),
        },
        competition: {
          findFirst: jest
            .fn()
            .mockResolvedValue({ wcaId: 'TestOpen2026', wcif }),
          updateManyAndReturn: jest
            .fn()
            .mockResolvedValue([{ wcaId: 'TestOpen2026' }]),
        },
        $transaction: jest.fn(async (arg) =>
          typeof arg === 'function' ? arg(prisma) : Promise.all(arg),
        ),
      };
      const competitionService = {
        refreshWcaScoretakingSoftware: jest.fn().mockResolvedValue(null),
      };
      const personHistoryService = { refreshQuietly: jest.fn() };
      const getWcif = jest.fn().mockResolvedValue(wcif);
      const service = new SyncService(
        prisma as never,
        { getWcif } as never,
        competitionService as never,
        { invalidateCardCache: jest.fn() } as never,
        { refreshQuietly: jest.fn() } as never,
        { refreshQuietly: jest.fn() } as never,
        personHistoryService as never,
        { refreshQuietly: jest.fn() } as never,
      );
      jest.spyOn(service, 'addUnofficialEventsToWcif').mockResolvedValue();
      return {
        prisma,
        service,
        getWcif,
        competitionService,
        personHistoryService,
      };
    };

    it('refuses a competition other than the imported one before reading or writing anything', async () => {
      const { prisma, service, getWcif } = setup([]);

      await expect(
        service.updateWcif('OtherOpen2026', 'user-1'),
      ).rejects.toMatchObject({ status: 400 });

      expect(getWcif).not.toHaveBeenCalled();
      expect(prisma.$transaction).not.toHaveBeenCalled();
    });

    it('returns 404 while no competition is imported', async () => {
      const { prisma, service, getWcif } = setup([]);
      prisma.competition.findFirst.mockResolvedValue(null);

      await expect(
        service.updateWcif('TestOpen2026', 'user-1'),
      ).rejects.toMatchObject({ status: 404 });

      expect(getWcif).not.toHaveBeenCalled();
    });

    it('returns 404 and writes nothing when the WCA website does not have the competition', async () => {
      const { prisma, service, getWcif } = setup([]);
      getWcif.mockResolvedValue({ statusCode: 404 });

      await expect(
        service.updateWcif('TestOpen2026', 'user-1'),
      ).rejects.toMatchObject({ status: 404 });

      expect(prisma.$transaction).not.toHaveBeenCalled();
    });

    it('reads the WCA scoretaking software, and a failed read does not fail the sync', async () => {
      const { service, competitionService } = setup([]);
      competitionService.refreshWcaScoretakingSoftware.mockRejectedValue(
        new Error('WCA down'),
      );

      await expect(
        service.updateWcif('TestOpen2026', 'user-1'),
      ).resolves.toBeUndefined();
      expect(
        competitionService.refreshWcaScoretakingSoftware,
      ).toHaveBeenCalled();
    });

    it('fetches earlier FKMTime competitions after the sync', async () => {
      const { service, personHistoryService } = setup([]);

      await service.updateWcif('TestOpen2026', 'user-1');

      expect(personHistoryService.refreshQuietly).toHaveBeenCalledTimes(1);
    });

    it('never stores the birthdates the private WCIF has', async () => {
      const { prisma, service, getWcif } = setup([]);
      const accepted = { status: 'accepted', isCompeting: true };
      prisma.user.findFirst.mockResolvedValue({
        id: 'user-1',
        wcaUserId: 1,
        wcaAccessToken: 'token',
      });
      // Neither is imported yet, so both are created
      prisma.person.findMany.mockResolvedValue([]);
      const privateWcif = {
        ...wcif,
        persons: wcif.persons.map((person) => ({
          ...person,
          registration: accepted,
          birthdate: '2001-02-03',
        })),
      };
      getWcif.mockImplementation(async (_id, token, isPublic) =>
        isPublic && !token ? structuredClone(wcif) : privateWcif,
      );

      await service.updateWcif('TestOpen2026', 'user-1');

      expect(getWcif).toHaveBeenCalledWith('TestOpen2026', 'token');
      const [update] = prisma.competition.updateManyAndReturn.mock.calls[0];
      expect(update.data.wcif.persons).toEqual(wcif.persons);
      const [{ data }] = prisma.person.createManyAndReturn.mock.calls[0];
      expect(data).toHaveLength(2);
      for (const person of data) expect(person).not.toHaveProperty('birthdate');
    });

    it('removes assignments that are no longer in the WCIF', async () => {
      const { prisma, service } = setup([
        activity('kept', 'person-1', '333-r1-g1', 'COMPETITOR', true),
        activity('moved', 'person-1', '333-r1-g2', 'JUDGE', true),
        activity('last-one', 'person-2', '333-r1-g2', 'COMPETITOR', true),
        activity(
          'walk-in',
          'person-2',
          '333-r1-g1',
          'RUNNER',
          false,
          'PRESENT',
        ),
      ]);

      await service.updateWcif('TestOpen2026', 'user-1');

      expect(prisma.staffActivity.deleteMany).toHaveBeenCalledWith({
        where: { id: { in: ['moved', 'last-one'] } },
      });
      expect(prisma.staffActivity.createManyAndReturn).toHaveBeenCalledWith({
        data: [],
        skipDuplicates: true,
        select: { id: true, personId: true },
      });
      expect(logChanges).toHaveBeenCalledWith(prisma, {
        staffActivity: ['moved', 'last-one'],
        person: ['person-1', 'person-2'],
      });
      expect(logChanges).toHaveBeenCalledWith(prisma, {
        competition: new Set(['TestOpen2026']),
      });
    });

    it('keeps attendance for a removed assignment as an unassigned row', async () => {
      const { prisma, service } = setup([
        activity('kept', 'person-1', '333-r1-g1', 'COMPETITOR', true),
        activity('judged', 'person-1', '333-r1-g2', 'JUDGE', true, 'PRESENT'),
      ]);

      await service.updateWcif('TestOpen2026', 'user-1');

      expect(prisma.staffActivity.deleteMany).toHaveBeenCalledWith({
        where: { id: { in: [] } },
      });
      expect(prisma.staffActivity.updateMany).toHaveBeenCalledWith({
        where: { id: { in: ['judged'] } },
        data: { isAssigned: false },
      });
    });
  });

  describe('addUnofficialEventsToWcif', () => {
    it('does not overwrite official FTO with a legacy unofficial event', async () => {
      const prisma = {
        unofficialEvent: {
          findMany: jest.fn().mockResolvedValue([
            { eventId: 'fto', wcif: { id: 'fto', source: 'legacy' } },
            { eventId: 'mirror', wcif: { id: 'mirror', source: 'local' } },
          ]),
        },
        competition: {
          findFirst: jest.fn().mockResolvedValue({
            id: 'competition-1',
            wcif: {
              events: [
                { id: 'fto', source: 'WCA' },
                { id: 'mirror', source: 'stale' },
              ],
            },
          }),
          update: jest.fn().mockResolvedValue({}),
        },
        $transaction: jest.fn(async (work) => work(prisma)),
      };
      const competitionService = { invalidateWcifCache: jest.fn() };
      const service = new SyncService(
        prisma as never,
        {} as never,
        competitionService as never,
        {} as never,
        {} as never,
        {} as never,
        {} as never,
        {} as never,
      );

      await service.addUnofficialEventsToWcif();

      expect(prisma.competition.update).toHaveBeenCalledWith({
        where: { id: 'competition-1' },
        data: {
          wcif: {
            events: [
              { id: 'fto', source: 'WCA' },
              { id: 'mirror', source: 'local' },
            ],
          },
        },
      });
      expect(competitionService.invalidateWcifCache).toHaveBeenCalled();
    });
  });
});
