import { AvatarCacheService, downloadAvatar } from './avatarCache.service';

const image = (
  contentType: string,
  bytes = 64,
  headers: Record<string, string> = {},
) => ({
  ok: true,
  headers: new Headers({ 'content-type': contentType, ...headers }),
  arrayBuffer: async () => new ArrayBuffer(bytes),
});

describe('downloadAvatar (SPEC-017)', () => {
  const realFetch = global.fetch;

  afterEach(() => {
    global.fetch = realFetch;
  });

  it('keeps a plain image', async () => {
    global.fetch = jest
      .fn()
      .mockResolvedValue(image('image/jpeg; charset=binary')) as never;

    const avatar = await downloadAvatar('https://avatars.example.org/a.jpg');

    expect(avatar?.contentType).toBe('image/jpeg');
    expect(avatar?.data.byteLength).toBe(64);
  });

  it.each(['image/svg+xml', 'text/html', ''])(
    'refuses %p, which the backend would serve as its own',
    async (contentType) => {
      global.fetch = jest.fn().mockResolvedValue(image(contentType)) as never;

      expect(await downloadAvatar('https://avatars.example.org/a')).toBeNull();
    },
  );

  it('refuses a file far bigger than a thumbnail', async () => {
    global.fetch = jest
      .fn()
      .mockResolvedValue(image('image/png', 2 * 1024 * 1024)) as never;

    expect(
      await downloadAvatar('https://avatars.example.org/a.png'),
    ).toBeNull();
  });

  it("doesn't read a file that says it's too big", async () => {
    const response = image('image/png', 64, {
      'content-length': String(5 * 1024 * 1024),
    });
    const arrayBuffer = jest.spyOn(response, 'arrayBuffer');
    global.fetch = jest.fn().mockResolvedValue(response) as never;

    expect(
      await downloadAvatar('https://avatars.example.org/a.png'),
    ).toBeNull();
    expect(arrayBuffer).not.toHaveBeenCalled();
  });

  it('gives up without internet or on an error', async () => {
    global.fetch = jest.fn().mockRejectedValue(new Error('offline')) as never;
    expect(
      await downloadAvatar('https://avatars.example.org/a.png'),
    ).toBeNull();

    global.fetch = jest
      .fn()
      .mockResolvedValue({ ...image('image/png'), ok: false }) as never;
    expect(
      await downloadAvatar('https://avatars.example.org/a.png'),
    ).toBeNull();
  });
});

describe('AvatarCacheService.refresh (SPEC-017)', () => {
  const realFetch = global.fetch;
  let prisma: Record<string, any>;
  let service: AvatarCacheService;

  const setup = (
    persons: { id: string; avatarUrl: string | null }[],
    copies: { personId: string; sourceUrl: string }[],
  ) => {
    prisma = {
      person: { findMany: jest.fn().mockResolvedValue(persons) },
      personAvatar: {
        findMany: jest.fn().mockResolvedValue(copies),
        deleteMany: jest.fn().mockResolvedValue({ count: 0 }),
        upsert: jest.fn().mockResolvedValue({}),
      },
    };
    service = new AvatarCacheService(prisma as never);
    global.fetch = jest.fn().mockResolvedValue(image('image/png')) as never;
  };

  afterEach(() => {
    global.fetch = realFetch;
  });

  it('downloads only new and changed avatars, and drops stale copies', async () => {
    setup(
      [
        { id: 'kept', avatarUrl: 'https://avatars.example.org/kept.jpg' },
        { id: 'changed', avatarUrl: 'https://avatars.example.org/new.jpg' },
        { id: 'new', avatarUrl: 'https://avatars.example.org/first.jpg' },
      ],
      [
        { personId: 'kept', sourceUrl: 'https://avatars.example.org/kept.jpg' },
        {
          personId: 'changed',
          sourceUrl: 'https://avatars.example.org/old.jpg',
        },
        { personId: 'gone', sourceUrl: 'https://avatars.example.org/gone.jpg' },
      ],
    );

    await service.refresh();

    expect(prisma.personAvatar.deleteMany).toHaveBeenCalledWith({
      where: { personId: { in: ['changed', 'gone'] } },
    });
    expect(
      (global.fetch as jest.Mock).mock.calls.map(([url]) => url).sort(),
    ).toEqual([
      'https://avatars.example.org/first.jpg',
      'https://avatars.example.org/new.jpg',
    ]);
    expect(prisma.personAvatar.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { personId: 'changed' },
        create: expect.objectContaining({
          personId: 'changed',
          sourceUrl: 'https://avatars.example.org/new.jpg',
          contentType: 'image/png',
        }),
      }),
    );
  });

  it('stores nothing for an avatar it could not download', async () => {
    setup([{ id: 'p1', avatarUrl: 'https://avatars.example.org/p1.jpg' }], []);
    global.fetch = jest.fn().mockRejectedValue(new Error('offline')) as never;

    await service.refresh();

    expect(prisma.personAvatar.upsert).not.toHaveBeenCalled();
  });

  it('runs once more when asked during a run, and not more', async () => {
    setup([], []);

    await Promise.all([
      service.refresh(),
      service.refresh(),
      service.refresh(),
    ]);

    expect(prisma.person.findMany).toHaveBeenCalledTimes(2);
  });

  it('keeps going when a person was removed during the download', async () => {
    setup(
      [
        { id: 'removed', avatarUrl: 'https://avatars.example.org/r.jpg' },
        { id: 'p2', avatarUrl: 'https://avatars.example.org/p2.jpg' },
      ],
      [],
    );
    prisma.personAvatar.upsert
      .mockRejectedValueOnce(new Error('foreign key'))
      .mockResolvedValueOnce({});

    await expect(service.refresh()).resolves.toBeUndefined();
    expect(prisma.personAvatar.upsert).toHaveBeenCalledTimes(2);
  });
});
