import { HttpException, Injectable } from '@nestjs/common';
import * as bcrypt from 'bcrypt';
import { requireImportedCompetition } from 'src/competition/importedCompetition';
import { WcaService } from 'src/wca/wca.service';

import { userDeletionChanges } from '../change-log/cascades';
import { logChanges } from '../change-log/changeLog';
import { DbService, runInTransaction } from '../db/db.service';
import { Prisma, Role } from '../generated/prisma/client';
import { CreateUserDto } from './dto/createUser.dto';
import { UpdateUserDto } from './dto/updateUser.dto';
import { resolveStageLeadRooms, StageLeadRoomsInput } from './stageLeadRooms';
import { assertNotWcaAccount } from './wcaAccount';

@Injectable()
export class UserService {
  constructor(
    private readonly prisma: DbService,
    private readonly wcaService: WcaService,
  ) {}

  async getAllUsers() {
    const users = await this.prisma.user.findMany({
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
    // No rooms is all rooms (SPEC-016)
    return users.map(({ stageLeadRooms, teamIdentity, ...user }) => ({
      ...(teamIdentity && { teamAccount: true }),
      ...user,
      stageLeadRoomIds: stageLeadRooms.map(({ roomId }) => roomId),
    }));
  }

  /** The rooms to save for a stage lead; refuses one without a choice */
  private async stageLeadRoomIds(roles: Role[], input: StageLeadRoomsInput) {
    const rooms = await this.prisma.room.findMany({ select: { id: true } });
    return resolveStageLeadRooms(
      roles,
      input,
      rooms.map(({ id }) => id),
    );
  }

  async createUser(data: CreateUserDto, userId: string) {
    // Until a competition is imported, anyone who signs in with the WCA gets
    // a role (see AuthService.loginWithWca), so accounts made then could
    // outlive the import. Accounts can only be added once the instance is set up.
    await requireImportedCompetition(this.prisma, 'users');
    const filteredRoles = await this.getFilteredRoles(userId, data.roles);
    if (filteredRoles.length !== data.roles.length) {
      throw new HttpException(
        'You cannot assign roles higher than your own',
        403,
      );
    }
    const roomIds = await this.stageLeadRoomIds(data.roles, data);
    const stageLeadRooms = {
      create: roomIds.map((roomId) => ({ roomId })),
    };
    if (data.wcaId) {
      const userInfo = await this.wcaService.getUserInfoByWcaId(data.wcaId);
      if (!userInfo?.user) {
        throw new HttpException('WCA user not found', 404);
      }
      if (data.username || data.password) {
        assertNotWcaAccount({ wcaUserId: userInfo.user.id });
      }
      await this.prisma.user.create({
        data: {
          fullName: data.fullName,
          wcaUserId: userInfo.user.id,
          roles: data.roles,
          stageLeadRooms,
        },
      });
      return {
        message: 'User created successfully',
      };
    }
    // An account without a WCA ID signs in with a password
    if (!data.password) {
      throw new HttpException('Password is required', 400);
    }
    try {
      await this.prisma.user.create({
        data: {
          username: data.username ? data.username : null,
          fullName: data.fullName,
          password: await bcrypt.hash(data.password, 12),
          roles: data.roles,
          stageLeadRooms,
        },
      });
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError) {
        if (e.code === 'P2002') {
          throw new HttpException('Username already taken', 409);
        }
      }
      throw e;
    }
    return {
      message: 'User created successfully',
    };
  }

  async updateUser(id: string, data: UpdateUserDto, userId: string) {
    await this.assertCanManage(userId, id);
    const filteredRoles = await this.getFilteredRoles(userId, data.roles);
    const user = await this.prisma.user.findUnique({
      where: { id: id },
    });
    if (!user) {
      throw new HttpException('User not found', 404);
    }

    if (
      (!data.username || data.username.length === 0) &&
      user.wcaUserId === null
    ) {
      throw new HttpException({ message: ['Username must not be empty'] }, 400);
    }
    // The panel sends the username along with every edit
    if (data.username && data.username !== user.username) {
      assertNotWcaAccount(user);
    }
    if (filteredRoles.length !== data.roles.length) {
      throw new HttpException(
        'You cannot assign roles higher than your own',
        403,
      );
    }
    // Someone else has to do it, so nobody locks themselves out by mistake
    // and the panel always keeps someone who can manage it
    if (
      id === userId &&
      user.roles.some((role) => !data.roles.includes(role))
    ) {
      throw new HttpException('You cannot take away your own roles', 403);
    }
    const roomIds = await this.stageLeadRoomIds(data.roles, data);
    try {
      await this.prisma.user.update({
        where: { id: id },
        data: {
          // Empty only for a WCA account, which has none to save
          username: data.username || undefined,
          fullName: data.fullName,
          roles: data.roles,
          // Replaced, and cleared for anyone who is no longer a stage lead
          stageLeadRooms: {
            deleteMany: {},
            create: roomIds.map((roomId) => ({ roomId })),
          },
        },
      });
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError) {
        if (e.code === 'P2002') {
          throw new HttpException('Username already taken', 409);
        }
      }
      throw e;
    }
    return {
      message: 'User updated successfully',
    };
  }

  async updatePassword(id: string, password: string, userId: string) {
    assertNotWcaAccount(await this.assertCanManage(userId, id));
    await this.prisma.user.update({
      where: { id: id },
      // Signs the user out everywhere
      data: {
        password: await bcrypt.hash(password, 12),
        tokenVersion: { increment: 1 },
      },
    });
    return {
      message: 'Password updated successfully',
    };
  }

  async endTeamSessions(id: string) {
    const { count } = await this.prisma.user.updateMany({
      where: { id, teamIdentity: { isNot: null } },
      data: { tokenVersion: { increment: 1 } },
    });
    if (!count) throw new HttpException('Team account not found', 404);
  }

  async deleteUser(id: string, userId: string) {
    if (id === userId) {
      throw new HttpException('You cannot delete your own account', 403);
    }
    await this.assertCanManage(userId, id);
    return runInTransaction(this.prisma, async ({ db }) => {
      // Results and devices that name them are cleared with them
      const changes = await userDeletionChanges(db, [id]);
      const deleted = await db.user.delete({
        where: { id: id },
        select: { id: true },
      });
      await logChanges(db, changes);
      return deleted;
    });
  }

  /**
   * Refuses to act on a user who holds a role the caller could not grant,
   * so an organizer cannot reset, rename, demote or delete a delegate or an
   * admin, and a delegate cannot do it to an admin.
   */
  private async assertCanManage(userId: string, targetId: string) {
    const target = await this.prisma.user.findUnique({
      where: { id: targetId },
      select: {
        roles: true,
        wcaUserId: true,
        teamIdentity: { select: { userId: true } },
      },
    });
    if (target?.teamIdentity) {
      throw new HttpException('Manage team accounts in FKMTime Auth', 403);
    }
    if (!target) {
      throw new HttpException('User not found', 404);
    }
    const allowed = await this.getFilteredRoles(userId, target.roles);
    if (allowed.length !== target.roles.length) {
      throw new HttpException(
        'You cannot change a user with roles higher than your own',
        403,
      );
    }
    return target;
  }

  async getFilteredRoles(userId: string, roles: Role[]) {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { roles: true },
    });
    if (!user) return [];
    if (user.roles.includes(Role.ADMIN)) return roles;
    if (user.roles.includes(Role.DELEGATE))
      return roles.filter((role) => role !== Role.ADMIN);
    if (
      user.roles.includes(Role.ORGANIZER) &&
      !user.roles.includes(Role.DELEGATE)
    )
      return roles.filter(
        (role) => role !== Role.ADMIN && role !== Role.DELEGATE,
      );
    else return [];
  }
}
