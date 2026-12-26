import { Injectable } from '@nestjs/common';

import { DbService } from '../db/db.service';
import { assertNotWcaAccount } from '../user/wcaAccount';
import { PageTipsDto } from './dto/pageTips.dto';
import { QuickActionDto } from './dto/quickAction.dto';
import { UpdateSettingsDto } from './dto/updateSettings.dto';

@Injectable()
export class SettingsService {
  constructor(private readonly prisma: DbService) {}

  async getSettings(userId: string) {
    return this.prisma.user.findFirst({
      where: { id: userId },
      select: {
        username: true,
        roles: true,
        wcaUserId: true,
        createdAt: true,
        updatedAt: true,
      },
    });
  }
  async updateSettings(userId: string, data: UpdateSettingsDto) {
    const user = await this.prisma.user.findFirst({
      where: { id: userId },
      select: { username: true, wcaUserId: true },
    });
    if (user && data.username !== user.username) assertNotWcaAccount(user);
    return this.prisma.user.update({
      where: { id: userId, teamIdentity: null },
      data: data,
      select: {
        username: true,
        roles: true,
        createdAt: true,
        updatedAt: true,
      },
    });
  }

  /** `enabled` is null until the user answers the welcome */
  async getPageTips(userId: string) {
    const user = await this.prisma.user.findUniqueOrThrow({
      where: { id: userId },
      select: { pageTips: true, seenTips: true },
    });
    return { enabled: user.pageTips, seen: user.seenTips };
  }

  async updatePageTips(userId: string, { enabled, seen }: PageTipsDto) {
    const user = await this.prisma.user.update({
      where: { id: userId },
      data: { pageTips: enabled, seenTips: seen },
      select: { pageTips: true, seenTips: true },
    });
    return { enabled: user.pageTips, seen: user.seenTips };
  }

  async getMyQuickActions(userId: string) {
    return this.prisma.quickAction.findMany({
      where: { OR: [{ userId }, { isShared: true }] },
      include: {
        user: {
          select: {
            id: true,
            fullName: true,
          },
        },
      },
    });
  }

  async createQuickAction(userId: string, data: QuickActionDto) {
    return this.prisma.quickAction.create({
      data: {
        ...data,
        user: {
          connect: {
            id: userId,
          },
        },
      },
    });
  }

  async updateQuickAction(
    userId: string,
    quickActionId: string,
    data: QuickActionDto,
  ) {
    return this.prisma.quickAction.update({
      where: { id: quickActionId, OR: [{ userId }, { isShared: true }] },
      data: data,
    });
  }

  async deleteQuickAction(userId: string, quickActionId: string) {
    return this.prisma.quickAction.delete({
      where: { id: quickActionId, OR: [{ userId }, { isShared: true }] },
    });
  }
}
