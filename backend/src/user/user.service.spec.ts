import { HttpException } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';

import { userDeletionChanges } from '../change-log/cascades';
import { logChanges } from '../change-log/changeLog';
import { DbService } from '../db/db.service';
import { Prisma, Role } from '../generated/prisma/client';
import { WcaService } from '../wca/wca.service';
import { CreateUserDto } from './dto/createUser.dto';
import { UserService } from './user.service';

jest.mock('../change-log/changeLog', () => ({
  ...jest.requireActual('../change-log/changeLog'),
  logChanges: jest.fn(),
}));
jest.mock('../change-log/cascades', () => ({
  ...jest.requireActual('../change-log/cascades'),
  userDeletionChanges: jest.fn(),
}));

describe('UserService', () => {
  let service: UserService;
  let dbService: DbService;
  let wcaService: WcaService;

  beforeEach(async () => {
    jest.mocked(logChanges).mockReset();
    const db = {
      // Runs the work against the same mocks, as one transaction would
      $transaction: jest.fn((work: (tx: unknown) => unknown) => work(db)),
      competition: {
        findFirst: jest.fn().mockResolvedValue({ id: 'comp1' }),
      },
      room: {
        findMany: jest.fn().mockResolvedValue([{ id: 'room1' }]),
      },
      user: {
        findMany: jest.fn(),
        findUnique: jest.fn(),
        create: jest.fn(),
        update: jest.fn(),
        delete: jest.fn(),
      },
    };
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        UserService,
        {
          provide: DbService,
          useValue: db,
        },
        {
          provide: WcaService,
          useValue: {
            getUserInfoByWcaId: jest.fn(),
          },
        },
      ],
    }).compile();

    service = module.get<UserService>(UserService);
    dbService = module.get<DbService>(DbService);
    wcaService = module.get<WcaService>(WcaService);
  });

  it('should be defined', () => {
    expect(service).toBeDefined();
  });

  describe('getAllUsers', () => {
    it('should return all users', async () => {
      const mockUsers = [
        {
          id: 'user1',
          username: 'testuser',
          fullName: 'Test User',
          roles: [Role.ORGANIZER],
          wcaUserId: null,
          createdAt: new Date(),
          updatedAt: new Date(),
          avatarUrl: null,
        },
      ];
      jest.spyOn(dbService.user, 'findMany').mockResolvedValue(
        mockUsers.map((user) => ({
          ...user,
          stageLeadRooms: [{ roomId: 'room1' }],
        })) as any,
      );

      const result = await service.getAllUsers();

      expect(result).toEqual(
        mockUsers.map((user) => ({ ...user, stageLeadRoomIds: ['room1'] })),
      );
      expect(dbService.user.findMany).toHaveBeenCalledWith({
        select: {
          id: true,
          username: true,
          fullName: true,
          roles: true,
          wcaUserId: true,
          teamIdentity: { select: { userId: true } },
          createdAt: true,
          updatedAt: true,
          avatarUrl: true,
          stageLeadRooms: { select: { roomId: true } },
        },
        orderBy: {
          username: 'asc',
        },
      });
    });
  });

  describe('createUser', () => {
    it('should create a user with WCA ID', async () => {
      const userData: CreateUserDto = {
        fullName: 'WCA User',
        wcaId: '123',
        username: undefined,
        password: undefined,
        roles: [Role.ORGANIZER],
      };
      const currentUserId = 'admin1';
      const mockWcaUser = { user: { id: 123, name: 'WCA User' } };

      jest
        .spyOn(dbService.user, 'findUnique')
        .mockResolvedValue({ roles: [Role.ADMIN] } as any);
      jest
        .spyOn(wcaService, 'getUserInfoByWcaId')
        .mockResolvedValue(mockWcaUser as any);
      jest.spyOn(dbService.user, 'create').mockResolvedValue({} as any);

      const result = await service.createUser(userData, currentUserId);

      expect(result).toEqual({ message: 'User created successfully' });
      expect(wcaService.getUserInfoByWcaId).toHaveBeenCalledWith('123');
      expect(dbService.user.create).toHaveBeenCalled();
    });

    it('should create a user with username and password', async () => {
      const userData: CreateUserDto = {
        fullName: 'Local User',
        username: 'localuser',
        password: 'password123',
        wcaId: undefined,
        roles: [Role.ORGANIZER],
      };
      const currentUserId = 'admin1';

      jest
        .spyOn(dbService.user, 'findUnique')
        .mockResolvedValue({ roles: [Role.ADMIN] } as any);
      jest.spyOn(dbService.user, 'create').mockResolvedValue({} as any);

      const result = await service.createUser(userData, currentUserId);

      expect(result).toEqual({ message: 'User created successfully' });
      expect(dbService.user.create).toHaveBeenCalled();
    });

    it('should throw error if username is provided without password', async () => {
      const userData: CreateUserDto = {
        fullName: 'Local User',
        username: 'localuser',
        wcaId: undefined,
        password: undefined,
        roles: [Role.ORGANIZER],
      };
      const currentUserId = 'admin1';

      jest
        .spyOn(dbService.user, 'findUnique')
        .mockResolvedValue({ roles: [Role.ADMIN] } as any);

      await expect(service.createUser(userData, currentUserId)).rejects.toThrow(
        HttpException,
      );
    });

    it('refuses an account with neither a WCA ID nor a password', async () => {
      const userData: CreateUserDto = {
        fullName: 'Nameless User',
        roles: [Role.ORGANIZER],
      };
      jest
        .spyOn(dbService.user, 'findUnique')
        .mockResolvedValue({ roles: [Role.ADMIN] } as any);

      await expect(
        service.createUser(userData, 'admin1'),
      ).rejects.toMatchObject({
        status: 400,
        response: 'Password is required',
      });
      expect(dbService.user.create).not.toHaveBeenCalled();
    });

    it('should throw error if trying to assign higher roles', async () => {
      const userData: CreateUserDto = {
        fullName: 'User',
        username: 'user',
        password: 'password',
        wcaId: undefined,
        roles: [Role.ADMIN],
      };
      const currentUserId = 'organizer1';

      jest
        .spyOn(dbService.user, 'findUnique')
        .mockResolvedValue({ roles: [Role.ORGANIZER] } as any);

      await expect(service.createUser(userData, currentUserId)).rejects.toThrow(
        HttpException,
      );
    });

    it('should throw error if username is already taken', async () => {
      const userData: CreateUserDto = {
        fullName: 'User',
        username: 'existinguser',
        password: 'password',
        wcaId: undefined,
        roles: [Role.ORGANIZER],
      };
      const currentUserId = 'admin1';

      const prismaError = new Prisma.PrismaClientKnownRequestError(
        'Unique constraint failed',
        {
          code: 'P2002',
          clientVersion: '5.0.0',
        },
      );

      jest
        .spyOn(dbService.user, 'findUnique')
        .mockResolvedValue({ roles: [Role.ADMIN] } as any);
      jest.spyOn(dbService.user, 'create').mockRejectedValue(prismaError);

      await expect(service.createUser(userData, currentUserId)).rejects.toThrow(
        HttpException,
      );
    });
  });

  describe('updateUser', () => {
    it('should update a user', async () => {
      const updateData = {
        username: 'updateduser',
        fullName: 'Updated User',
        roles: [Role.ORGANIZER],
      };
      const currentUserId = 'admin1';
      const targetUserId = 'user1';

      jest
        .spyOn(dbService.user, 'findUnique')
        .mockResolvedValue({ roles: [Role.ADMIN], wcaUserId: null } as any);
      jest.spyOn(dbService.user, 'update').mockResolvedValue({} as any);

      const result = await service.updateUser(
        targetUserId,
        updateData,
        currentUserId,
      );

      expect(result).toEqual({ message: 'User updated successfully' });
      expect(dbService.user.update).toHaveBeenCalledWith({
        where: { id: targetUserId },
        data: {
          username: updateData.username,
          fullName: updateData.fullName,
          roles: updateData.roles,
          stageLeadRooms: { deleteMany: {}, create: [] },
        },
      });
    });

    it("replaces a stage lead's rooms", async () => {
      jest
        .spyOn(dbService.room, 'findMany')
        .mockResolvedValue([{ id: 'room1' }, { id: 'room2' }] as any);
      jest
        .spyOn(dbService.user, 'findUnique')
        .mockResolvedValue({ roles: [Role.ADMIN], wcaUserId: null } as any);
      jest.spyOn(dbService.user, 'update').mockResolvedValue({} as any);

      await service.updateUser(
        'user1',
        {
          username: 'lead',
          fullName: 'Lead',
          roles: [Role.STAGE_LEADER],
          stageLeadRoomIds: ['room2'],
        },
        'admin1',
      );

      expect(dbService.user.update).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            stageLeadRooms: { deleteMany: {}, create: [{ roomId: 'room2' }] },
          }),
        }),
      );
    });

    it('refuses a stage lead without rooms', async () => {
      jest
        .spyOn(dbService.user, 'findUnique')
        .mockResolvedValue({ roles: [Role.ADMIN], wcaUserId: null } as any);

      await expect(
        service.updateUser(
          'user1',
          { username: 'lead', fullName: 'Lead', roles: [Role.STAGE_LEADER] },
          'admin1',
        ),
      ).rejects.toThrow('Choose the rooms this stage lead takes attendance in');
      expect(dbService.user.update).not.toHaveBeenCalled();
    });

    it('should throw error if trying to assign higher roles', async () => {
      const updateData = {
        username: 'user',
        fullName: 'User',
        roles: [Role.ADMIN],
      };
      const currentUserId = 'organizer1';
      const targetUserId = 'user1';

      jest
        .spyOn(dbService.user, 'findUnique')
        .mockResolvedValue({ roles: [Role.ORGANIZER] } as any);

      await expect(
        service.updateUser(targetUserId, updateData, currentUserId),
      ).rejects.toThrow(HttpException);
    });
  });

  describe('updatePassword', () => {
    it('should update user password', async () => {
      const userId = 'user1';
      const newPassword = 'newpassword123';

      jest
        .spyOn(dbService.user, 'findUnique')
        .mockResolvedValue({ roles: [Role.ADMIN], wcaUserId: null } as any);
      jest.spyOn(dbService.user, 'update').mockResolvedValue({} as any);

      const result = await service.updatePassword(
        userId,
        newPassword,
        'admin1',
      );

      expect(dbService.user.update).toHaveBeenCalledWith({
        where: { id: userId },
        data: {
          password: expect.any(String),
          tokenVersion: { increment: 1 },
        },
      });
      expect(result).toEqual({ message: 'Password updated successfully' });
    });

    it('refuses a password for an account with a WCA ID', async () => {
      jest
        .spyOn(dbService.user, 'findUnique')
        .mockResolvedValue({ roles: [Role.ADMIN], wcaUserId: 123 } as any);

      await expect(
        service.updatePassword('user1', 'newpassword123', 'admin1'),
      ).rejects.toMatchObject({ status: 400 });
      expect(dbService.user.update).not.toHaveBeenCalled();
    });
  });

  describe('deleteUser', () => {
    it('should delete a user', async () => {
      const userId = 'user1';

      jest
        .spyOn(dbService.user, 'findUnique')
        .mockResolvedValue({ roles: [Role.ADMIN] } as any);
      jest.spyOn(dbService.user, 'delete').mockResolvedValue({} as any);
      const cleared = { result: ['result1'], device: ['device1'] };
      jest.mocked(userDeletionChanges).mockResolvedValue(cleared);

      await service.deleteUser(userId, 'admin1');

      expect(dbService.user.delete).toHaveBeenCalledWith({
        where: { id: userId },
        select: { id: true },
      });
      expect(userDeletionChanges).toHaveBeenCalledWith(expect.anything(), [
        userId,
      ]);
      expect(logChanges).toHaveBeenCalledWith(expect.anything(), cleared);
    });
  });

  describe('changing your own account', () => {
    beforeEach(() => {
      jest.spyOn(dbService.user, 'findUnique').mockResolvedValue({
        roles: [Role.ADMIN, Role.STAFF],
        wcaUserId: null,
      } as any);
      jest.spyOn(dbService.user, 'update').mockResolvedValue({} as any);
    });
    const update = (roles: Role[]) =>
      service.updateUser(
        'admin1',
        { username: 'admin', fullName: 'New Name', roles },
        'admin1',
      );

    it('refuses to delete it', async () => {
      await expect(
        service.deleteUser('admin1', 'admin1'),
      ).rejects.toMatchObject({ status: 403 });
      expect(dbService.user.delete).not.toHaveBeenCalled();
    });

    it('refuses to take away one of its roles', async () => {
      await expect(update([Role.STAFF])).rejects.toMatchObject({
        status: 403,
        message: 'You cannot take away your own roles',
      });
      expect(dbService.user.update).not.toHaveBeenCalled();
    });

    it('still saves the other fields', async () => {
      await update([Role.STAFF, Role.ADMIN]);
      expect(dbService.user.update).toHaveBeenCalled();
    });
  });

  describe('changing a user ranked above the caller', () => {
    // findUnique is called for the target first, then for the caller
    const asOrganizerTargeting = (targetRoles: Role[]) =>
      jest
        .spyOn(dbService.user, 'findUnique')
        .mockImplementation(
          (args: any) =>
            Promise.resolve(
              args.where.id === 'org1'
                ? { roles: [Role.ORGANIZER] }
                : { roles: targetRoles, wcaUserId: null },
            ) as any,
        );

    it.each([[Role.ADMIN], [Role.DELEGATE]])(
      'refuses an organizer resetting the password of a %s',
      async (targetRole) => {
        asOrganizerTargeting([targetRole]);
        await expect(
          service.updatePassword('target1', 'newpassword123', 'org1'),
        ).rejects.toMatchObject({ status: 403 });
        expect(dbService.user.update).not.toHaveBeenCalled();
      },
    );

    it('refuses an organizer demoting an admin', async () => {
      asOrganizerTargeting([Role.ADMIN]);
      await expect(
        service.updateUser(
          'target1',
          { username: 'someone', fullName: 'Some One', roles: [] },
          'org1',
        ),
      ).rejects.toMatchObject({ status: 403 });
      expect(dbService.user.update).not.toHaveBeenCalled();
    });

    it('refuses an organizer deleting a delegate', async () => {
      asOrganizerTargeting([Role.DELEGATE]);
      await expect(service.deleteUser('target1', 'org1')).rejects.toMatchObject(
        { status: 403 },
      );
      expect(dbService.user.delete).not.toHaveBeenCalled();
    });

    it('refuses a delegate resetting the password of an admin', async () => {
      jest
        .spyOn(dbService.user, 'findUnique')
        .mockImplementation(
          (args: any) =>
            Promise.resolve(
              args.where.id === 'del1'
                ? { roles: [Role.DELEGATE] }
                : { roles: [Role.ADMIN] },
            ) as any,
        );
      await expect(
        service.updatePassword('target1', 'newpassword123', 'del1'),
      ).rejects.toMatchObject({ status: 403 });
    });

    it('lets an organizer reset the password of staff', async () => {
      asOrganizerTargeting([Role.STAFF]);
      jest.spyOn(dbService.user, 'update').mockResolvedValue({} as any);
      await service.updatePassword('target1', 'newpassword123', 'org1');
      expect(dbService.user.update).toHaveBeenCalled();
    });

    it('returns 404 for a user that does not exist', async () => {
      jest.spyOn(dbService.user, 'findUnique').mockResolvedValue(null);
      await expect(service.deleteUser('nobody', 'org1')).rejects.toMatchObject({
        status: 404,
      });
    });
  });

  describe('before a competition is imported', () => {
    it('refuses to create users', async () => {
      jest
        .spyOn(dbService.competition, 'findFirst')
        .mockResolvedValue(null as any);
      jest
        .spyOn(dbService.user, 'findUnique')
        .mockResolvedValue({ roles: [Role.ORGANIZER] } as any);
      await expect(
        service.createUser(
          {
            username: 'extra',
            password: 'password123',
            fullName: 'Extra Account',
            roles: [Role.ORGANIZER],
          } as any,
          'org1',
        ),
      ).rejects.toMatchObject({ status: 409 });
      expect(dbService.user.create).not.toHaveBeenCalled();
    });
  });

  describe('getFilteredRoles', () => {
    it('should return all roles for admin', async () => {
      const userId = 'admin1';
      const roles = [Role.ADMIN, Role.DELEGATE, Role.ORGANIZER];

      jest
        .spyOn(dbService.user, 'findUnique')
        .mockResolvedValue({ roles: [Role.ADMIN] } as any);

      const result = await service.getFilteredRoles(userId, roles);

      expect(result).toEqual(roles);
    });

    it('should filter out admin role for delegate', async () => {
      const userId = 'delegate1';
      const roles = [Role.ADMIN, Role.DELEGATE, Role.ORGANIZER];

      jest
        .spyOn(dbService.user, 'findUnique')
        .mockResolvedValue({ roles: [Role.DELEGATE] } as any);

      const result = await service.getFilteredRoles(userId, roles);

      expect(result).toEqual([Role.DELEGATE, Role.ORGANIZER]);
    });

    it('should filter out admin and delegate roles for organizer', async () => {
      const userId = 'organizer1';
      const roles = [Role.ADMIN, Role.DELEGATE, Role.ORGANIZER];

      jest
        .spyOn(dbService.user, 'findUnique')
        .mockResolvedValue({ roles: [Role.ORGANIZER] } as any);

      const result = await service.getFilteredRoles(userId, roles);

      expect(result).toEqual([Role.ORGANIZER]);
    });

    it('should return empty array if user not found', async () => {
      const userId = 'nonexistent';
      const roles = [Role.ORGANIZER];

      jest.spyOn(dbService.user, 'findUnique').mockResolvedValue(null);

      const result = await service.getFilteredRoles(userId, roles);

      expect(result).toEqual([]);
    });
  });
});
