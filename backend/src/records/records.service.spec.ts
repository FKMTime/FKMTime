import { RecordsService } from './records.service';

describe('RecordsService.refresh (SPEC-017)', () => {
  const body = {
    world_records: { '333': { single: 401, average: 512 } },
    continental_records: {},
    national_records: {},
  };

  let prisma: Record<string, any>;
  let service: RecordsService;
  const realFetch = global.fetch;

  beforeEach(() => {
    prisma = {
      wcaRecord: { deleteMany: jest.fn(), createMany: jest.fn() },
      $transaction: jest.fn().mockResolvedValue([]),
    };
    service = new RecordsService(prisma as never, {} as never);
  });

  afterEach(() => {
    global.fetch = realFetch;
  });

  it('shares one fetch between refreshes that overlap', async () => {
    global.fetch = jest
      .fn()
      .mockResolvedValue({ ok: true, json: async () => body }) as never;

    const [first, second] = await Promise.all([
      service.refresh(),
      service.refresh(),
    ]);

    expect(global.fetch).toHaveBeenCalledTimes(1);
    expect(prisma.$transaction).toHaveBeenCalledTimes(1);
    expect(second).toEqual(first);
    expect(first.count).toBe(2);
  });

  it('keeps the stored records when the WCA cannot be reached', async () => {
    global.fetch = jest.fn().mockRejectedValue(new Error('offline')) as never;

    await expect(service.refresh()).rejects.toThrow(
      "Couldn't reach the WCA website",
    );
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('fetches again after a refresh has finished', async () => {
    global.fetch = jest
      .fn()
      .mockResolvedValue({ ok: true, json: async () => body }) as never;

    await service.refresh();
    await service.refresh();

    expect(global.fetch).toHaveBeenCalledTimes(2);
  });
});
