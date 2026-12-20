import {
  HttpException,
  HttpStatus,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import * as bcrypt from 'bcrypt';
import { sha512 } from 'js-sha512';

import { DbService } from '../db/db.service';
import { Role } from '../generated/prisma/client';
import { WcaService } from '../wca/wca.service';
import { JwtAuthDto } from './dto/jwt-auth.dto';
import { LoginDto } from './dto/login.dto';
import { WcaLoginDto } from './dto/wcaLogin.dto';

@Injectable()
export class AuthService {
  constructor(
    private readonly prisma: DbService,
    private readonly jwtService: JwtService,
    private readonly wcaService: WcaService,
  ) {}

  async login(dto: LoginDto) {
    const user = await this.prisma.user.findFirst({
      where: { username: dto.username, teamIdentity: null },
    });

    if (!user || (user.wcaUserId != null && !user.roles.length)) {
      throw new HttpException('Wrong credentials!', HttpStatus.UNAUTHORIZED);
    }

    if (user.wcaAccessToken) {
      throw new HttpException('Already logged in with WCA', 403);
    }

    await this.removeDuplicatedRoles(user.id);

    // Verify password; migrate legacy sha512 hashes to bcrypt on first successful login.
    // An account made through WCA sign-in has no password to match
    const { password } = user;
    const isBcrypt = password?.startsWith('$2');
    const passwordValid =
      password !== null &&
      (isBcrypt
        ? await bcrypt.compare(dto.password, password)
        : sha512(dto.password) === password);

    if (!passwordValid) {
      throw new HttpException('Wrong credentials!', HttpStatus.UNAUTHORIZED);
    }

    if (!isBcrypt) {
      await this.prisma.user.update({
        where: { id: user.id },
        data: { password: await bcrypt.hash(dto.password, 12) },
      });
    }

    const jwt = await this.generateAuthJwt({
      userId: user.id,
      roles: user.roles,
      tokenVersion: user.tokenVersion,
    });

    return {
      token: jwt,
      userInfo: {
        id: user.id,
        username: user.username,
        fullName: user.fullName,
        roles: user.roles,
        avatarUrl: user.avatarUrl || undefined,
      },
    };
  }

  async loginWithWca(data: WcaLoginDto) {
    const token = await this.wcaService.getAccessToken(
      data.code,
      data.redirectUri,
    );
    if (!token) {
      throw new HttpException('The WCA did not accept the sign-in', 400);
    }
    const userInfo = await this.wcaService.getUserInfo(token).catch(() => null);
    if (!userInfo?.me?.id) {
      throw new HttpException('Could not read the WCA account', 502);
    }
    const existingUser = await this.prisma.user.findFirst({
      where: {
        wcaUserId: userInfo.me.id,
      },
    });
    const isDelegate = !!userInfo.me.delegate_status;

    const competition = await this.prisma.competition.findFirst();
    // Admin access belongs to this panel. WCA sign-in cannot grant or revoke it.
    const keepAdminRoles = existingUser?.roles.includes(Role.ADMIN);
    const newRoles: Role[] = [];
    if (!competition) {
      newRoles.push(isDelegate ? Role.DELEGATE : Role.ORGANIZER);
    } else if (!keepAdminRoles) {
      const manageable =
        await this.wcaService.getUpcomingManageableCompetitions(token);
      const managed = manageable.find((c) => c.id === competition.wcaId);
      if (managed) {
        newRoles.push(
          managed.delegates?.some((d) => d.id === userInfo.me.id)
            ? Role.DELEGATE
            : Role.ORGANIZER,
        );
      } else if (existingUser?.roles.length) {
        // The Users page can grant access independently of the WCA.
        newRoles.push(...new Set(existingUser.roles));
      } else {
        throw new HttpException(
          'You are not allowed to manage this competition',
          403,
        );
      }
    }

    if (existingUser) {
      const updated = await this.prisma.user.update({
        where: {
          id: existingUser.id,
        },
        data: {
          fullName: userInfo.me.name,
          wcaAccessToken: token,
          avatarUrl: userInfo.me.avatar.thumb_url,
          roles: keepAdminRoles ? undefined : newRoles,
        },
      });
      const jwt = await this.generateAuthJwt({
        userId: existingUser.id,
        roles: updated.roles,
        tokenVersion: updated.tokenVersion,
      });
      return {
        token: jwt,
        userInfo: {
          id: existingUser.id,
          username: existingUser.username,
          fullName: existingUser.fullName,
          roles: updated.roles,
          wcaAccessToken: token,
          avatarUrl: userInfo.me.avatar.thumb_url,
        },
      };
    } else {
      if (!competition) {
        return await this.createAndReturnUser(
          userInfo.me.id,
          userInfo.me.name,
          token,
          newRoles,
          userInfo.me.avatar.thumb_url,
        );
      } else {
        return await this.createAndReturnUser(
          userInfo.me.id,
          userInfo.me.name,
          token,
          newRoles,
        );
      }
    }
  }

  async removeDuplicatedRoles(userId: string) {
    const user = await this.prisma.user.findFirst({
      where: {
        id: userId,
      },
    });
    if (!user) {
      throw new HttpException('User not found', 404);
    }
    const roles = user.roles.filter(
      (role, index, self) => self.indexOf(role) === index,
    );
    await this.prisma.user.update({
      where: {
        id: userId,
      },
      data: {
        roles: roles,
      },
    });
  }

  async createAndReturnUser(
    wcaUserId: number,
    fullName: string,
    wcaAccessToken: string,
    roles: Role[],
    avatarUrl?: string,
  ) {
    const user = await this.prisma.user.create({
      data: {
        wcaUserId: wcaUserId,
        fullName: fullName,
        roles: roles,
        wcaAccessToken: wcaAccessToken,
        avatarUrl: avatarUrl,
      },
    });
    const jwt = await this.generateAuthJwt({
      userId: user.id,
      roles: user.roles,
      tokenVersion: user.tokenVersion,
    });
    return {
      token: jwt,
      userInfo: {
        id: user.id,
        username: user.username,
        fullName: user.fullName,
        roles: user.roles,
        wcaAccessToken: user.wcaAccessToken,
      },
    };
  }

  async generateAuthJwt(payload: JwtAuthDto): Promise<string> {
    return this.jwtService.sign(payload);
  }

  async validateJwt(token: string): Promise<JwtAuthDto> {
    let verifiedUser: { userId: string; tokenVersion?: number; exp?: number };
    try {
      verifiedUser = await this.jwtService.verifyAsync(token);
    } catch {
      throw new UnauthorizedException();
    }
    const userFromDb = await this.prisma.user.findFirst({
      where: {
        id: verifiedUser.userId,
      },
    });
    // The token outlived its user, or a password change revoked it
    if (!userFromDb || !isCurrentTokenVersion(verifiedUser, userFromDb)) {
      throw new UnauthorizedException();
    }
    return {
      userId: userFromDb.id,
      roles: userFromDb.roles,
      tokenVersion: userFromDb.tokenVersion,
      exp: verifiedUser.exp,
    };
  }

  async userExists(userId: string) {
    return this.prisma.user.findFirst({
      where: {
        id: userId,
      },
    });
  }

  async getUserInfo(userId: string) {
    const user = await this.prisma.user.findFirst({
      where: {
        id: userId,
      },
      select: {
        id: true,
        username: true,
        fullName: true,
        roles: true,
        wcaAccessToken: true,
        avatarUrl: true,
        teamIdentity: { select: { userId: true } },
      },
    });
    if (!user) throw new UnauthorizedException();
    const { teamIdentity, ...profile } = user;
    return teamIdentity ? { ...profile, teamAccount: true } : profile;
  }

  async changePassword(
    userId: string,
    oldPassword: string,
    newPassword: string,
  ) {
    const user = await this.prisma.user.findFirst({
      where: {
        id: userId,
      },
    });
    // Deleted since the guard let the request through
    if (!user) {
      throw new UnauthorizedException();
    }
    const { password } = user;
    const isBcrypt = password?.startsWith('$2');
    const oldValid =
      password !== null &&
      (isBcrypt
        ? await bcrypt.compare(oldPassword, password)
        : sha512(oldPassword) === password);

    if (!oldValid) {
      throw new HttpException('Wrong password', HttpStatus.FORBIDDEN);
    }
    // Signs out every other session; this one gets a fresh token
    const updated = await this.prisma.user.update({
      where: { id: userId },
      data: {
        password: await bcrypt.hash(newPassword, 12),
        tokenVersion: { increment: 1 },
      },
    });
    return {
      message: 'Password changed',
      token: await this.generateAuthJwt({
        userId: updated.id,
        roles: updated.roles,
        tokenVersion: updated.tokenVersion,
      }),
    };
  }
}

/** A token is current when it carries the user's present token version */
export const isCurrentTokenVersion = (
  payload: { tokenVersion?: number },
  user: { tokenVersion: number },
) => (payload.tokenVersion ?? 0) === user.tokenVersion;
