import { StationIncidentsService } from './stationIncidents.service';

describe('StationIncidentsService (SPEC-017)', () => {
  const attempt = (
    id: string,
    device: { name: string; espId: number | null } | null,
    minute: number,
  ) => ({
    id,
    createdAt: new Date(`2026-03-14T10:${String(minute).padStart(2, '0')}:00Z`),
    device,
  });

  const setUp = (attempts: ReturnType<typeof attempt>[]) => {
    const prisma = {
      attempt: { findMany: jest.fn().mockResolvedValue(attempts) },
    };
    const appGateway = {
      setStationIncidents: jest.fn(),
      onAttemptsChanged: jest.fn(),
    };
    const service = new StationIncidentsService(
      prisma as never,
      appGateway as never,
    );
    return { prisma, appGateway, service };
  };

  it('lists each station once, with its latest unresolved attempt', async () => {
    const { prisma, service } = setUp([
      attempt('a1', { name: 'Station 10', espId: 10 }, 1),
      attempt('a2', { name: 'Station 2', espId: 2 }, 2),
      attempt('a3', { name: 'Station 10', espId: 10 }, 3),
    ]);

    expect(await service.getStationIncidents()).toEqual([
      {
        espId: 2,
        deviceName: 'Station 2',
        attemptId: 'a2',
        createdAt: '2026-03-14T10:02:00.000Z',
      },
      {
        espId: 10,
        deviceName: 'Station 10',
        attemptId: 'a3',
        createdAt: '2026-03-14T10:03:00.000Z',
      },
    ]);
    expect(prisma.attempt.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ orderBy: { createdAt: 'asc' } }),
    );
  });

  it('reads only unresolved attempts entered on a station', async () => {
    const { prisma, service } = setUp([]);

    await service.getStationIncidents();

    expect(prisma.attempt.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { status: 'UNRESOLVED', deviceId: { not: null } },
      }),
    );
  });

  it('reads them again whenever the gateway hears attempts changed', async () => {
    const { appGateway, service } = setUp([
      attempt('a1', { name: 'Station 1', espId: 1 }, 1),
    ]);
    service.onModuleInit();
    const listener = appGateway.onAttemptsChanged.mock.calls[0][0];

    const updated = new Promise<void>((resolve) => {
      appGateway.setStationIncidents.mockImplementationOnce(() => resolve());
    });
    listener();
    await updated;

    expect(appGateway.setStationIncidents).toHaveBeenCalledWith([
      expect.objectContaining({ deviceName: 'Station 1' }),
    ]);
  });

  it('keeps live solving going when the read fails', async () => {
    const { prisma, appGateway, service } = setUp([]);
    prisma.attempt.findMany.mockRejectedValue(new Error('connection lost'));

    await expect(service.refresh()).resolves.toBeUndefined();
    expect(appGateway.setStationIncidents).not.toHaveBeenCalled();
  });
});
