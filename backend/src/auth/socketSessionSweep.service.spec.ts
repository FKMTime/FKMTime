import { Role } from '../generated/prisma/client';
import { SocketSessionSweepService } from './socketSessionSweep.service';

describe('SocketSessionSweepService', () => {
  const socketFor = (userId: string, roles: Role[], sessionId?: string) => ({
    data: {
      session: {
        userId,
        roles,
        tokenVersion: 0,
        exp: Date.now() / 1000 + 3600,
        sessionId,
      },
    },
    disconnect: jest.fn(),
  });

  it('disconnects sockets whose user lost access, and only those', async () => {
    const stillAdmin = socketFor('admin', [Role.ADMIN], 'open');
    const loggedOut = socketFor('admin', [Role.ADMIN], 'ended');
    const demoted = socketFor('demoted', [Role.ADMIN]);
    const deleted = socketFor('deleted', [Role.ORGANIZER]);
    const anonymous = { data: {}, disconnect: jest.fn() };
    const gateway = {
      server: {
        fetchSockets: jest
          .fn()
          .mockResolvedValue([
            stillAdmin,
            loggedOut,
            demoted,
            deleted,
            anonymous,
          ]),
      },
    };
    const prisma = {
      user: {
        findMany: jest.fn().mockResolvedValue([
          { id: 'admin', roles: [Role.ADMIN], tokenVersion: 0 },
          { id: 'demoted', roles: [], tokenVersion: 0 },
        ]),
      },
      endedSession: {
        findMany: jest.fn().mockResolvedValue([{ id: 'ended' }]),
      },
    };

    await new SocketSessionSweepService(
      gateway as never,
      prisma as never,
    ).sweep();

    expect(stillAdmin.disconnect).not.toHaveBeenCalled();
    expect(loggedOut.disconnect).toHaveBeenCalledWith(true);
    expect(demoted.disconnect).toHaveBeenCalledWith(true);
    expect(deleted.disconnect).toHaveBeenCalledWith(true);
    expect(anonymous.disconnect).not.toHaveBeenCalled();
  });
});
