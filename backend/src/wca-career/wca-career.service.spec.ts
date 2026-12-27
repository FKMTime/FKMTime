import { DbService } from 'src/db/db.service';
import { StoredWcifService } from 'src/db/storedWcif.service';

import { parseCareers, WcaCareerService } from './wca-career.service';

// Invented people, in the shape of the WCA's /api/v0/persons
const entry = (wcaId: string, competitions = 12) => ({
  person: { wca_id: wcaId, name: 'Mira Quellbrook' },
  competition_count: competitions,
  medals: { gold: 1, silver: 2, bronze: 0, total: 3 },
  records: { national: 4, continental: 0, world: 1, total: 5 },
});

describe('parseCareers', () => {
  it('reads the counts by WCA ID', () => {
    expect(parseCareers([entry('2031QUEL01')])).toEqual(
      new Map([
        [
          '2031QUEL01',
          {
            competitions: 12,
            podiums: 3,
            nationalRecords: 4,
            continentalRecords: 0,
            worldRecords: 1,
          },
        ],
      ]),
    );
  });

  it('leaves out people without every count rather than calling it zero', () => {
    const withoutMedals = { ...entry('2031QUEL01'), medals: undefined };
    expect(parseCareers([withoutMedals, null, {}]).size).toBe(0);
  });

  it('refuses anything but a list', () => {
    expect(() => parseCareers({ error: 'no' })).toThrow();
  });
});

describe('WcaCareerService', () => {
  const realFetch = global.fetch;
  let fetchMock: jest.Mock;
  let findMany: jest.Mock;
  let upsert: jest.Mock;

  const setup = (people: number, startDate: string) => {
    findMany = jest.fn().mockResolvedValue(
      Array.from({ length: people }, (_, i) => ({
        id: `person-${i}`,
        wcaId: `2031TEST${i}`,
      })),
    );
    upsert = jest.fn();
    return new WcaCareerService(
      {
        person: { findMany },
        wcaCareer: { upsert },
        $transaction: jest.fn(),
      } as unknown as DbService,
      {
        get: jest.fn().mockResolvedValue({ schedule: { startDate } }),
      } as unknown as StoredWcifService,
    );
  };

  beforeEach(() => {
    fetchMock = jest.fn(async (url: string) => ({
      ok: true,
      json: async () =>
        (new URL(url).searchParams.get('wca_ids') ?? '')
          .split(',')
          .map((wcaId) => entry(wcaId)),
    }));
    process.env.WCA_ORIGIN = 'http://wca.test';
    global.fetch = fetchMock as never;
  });

  afterEach(() => {
    global.fetch = realFetch;
  });

  it('asks for a page of people at a time and stores each', async () => {
    const service = setup(30, '2099-01-01');

    await service.refresh();

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(upsert).toHaveBeenCalledTimes(30);
    expect(upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { personId: 'person-29' },
        update: expect.objectContaining({ competitions: 12, podiums: 3 }),
      }),
    );
  });

  it('updates old counts only until the competition starts', async () => {
    await setup(0, '2099-01-01').refresh();
    expect(findMany.mock.calls[0][0].where.OR).toHaveLength(2);

    await setup(0, '2020-01-01').refresh();
    expect(findMany.mock.calls[0][0].where.OR).toEqual([{ wcaCareer: null }]);
  });

  it('keeps what is stored when the WCA cannot be reached', async () => {
    const service = setup(1, '2099-01-01');
    fetchMock.mockRejectedValue(new Error('offline'));

    await expect(service.refreshQuietly()).resolves.toBeUndefined();

    expect(upsert).not.toHaveBeenCalled();
  });
});
