import { Injectable, UnauthorizedException } from '@nestjs/common';
import { DbService } from 'src/db/db.service';

import { StaffActivityStatus, StaffRole } from '../generated/prisma/client';
import { hashToken } from './screen.service';

/** The volunteer jobs the slide calls people for, in its column order */
const ROLES = [
  { role: StaffRole.JUDGE, key: 'judges' },
  { role: StaffRole.SCRAMBLER, key: 'scramblers' },
  { role: StaffRole.RUNNER, key: 'runners' },
] as const;

export interface MissingVolunteer {
  name: string;
  /** The station a judge was assigned to, when there is one */
  station: string | null;
}

export interface MissingInRole {
  role: (typeof ROLES)[number]['key'];
  /** Everyone assigned to the job in the group; replacements add nobody */
  total: number;
  missing: MissingVolunteer[];
}

export interface MissingInGroup {
  roomId: string;
  roomName: string;
  roomColor: string;
  groupId: string;
  roles: MissingInRole[];
}

/**
 * The volunteers assigned to the groups running that haven't shown up, for
 * the missing volunteers slide on a venue screen (SPEC-022). Someone who
 * isn't coming today (no-show) or was replaced isn't called, but whoever is
 * expected in their place is (SPEC-024).
 */
@Injectable()
export class VolunteersService {
  constructor(private readonly prisma: DbService) {}

  /** The paired screen a token belongs to, or 401 */
  async screenFor(token: unknown) {
    const screen =
      typeof token === 'string' && token !== ''
        ? await this.prisma.screen.findUnique({
            where: { tokenHash: hashToken(token) },
            select: { roomId: true },
          })
        : null;
    if (!screen) throw new UnauthorizedException('This screen was removed');
    return screen;
  }

  /** Missing volunteers in the screen's room, or in every room */
  async missing(roomId: string | null): Promise<MissingInGroup[]> {
    const rooms = await this.prisma.room.findMany({
      where: roomId ? { id: roomId } : {},
      orderBy: { name: 'asc' },
    });
    const groupIds = [...new Set(rooms.flatMap((r) => r.currentGroupIds))];
    if (groupIds.length === 0) return [];
    const activities = await this.prisma.staffActivity.findMany({
      where: {
        groupId: { in: groupIds },
        role: { in: ROLES.map((r) => r.role) },
      },
      select: {
        personId: true,
        groupId: true,
        role: true,
        isAssigned: true,
        status: true,
        noShow: true,
        replacedById: true,
        person: { select: { name: true } },
        device: { select: { name: true } },
      },
      orderBy: { person: { name: 'asc' } },
    });
    return rooms.flatMap((room) =>
      room.currentGroupIds.map((groupId) => ({
        roomId: room.id,
        roomName: room.name,
        roomColor: room.color,
        groupId,
        roles: ROLES.map(({ role, key }) => {
          const inRole = activities.filter(
            (a) => a.groupId === groupId && a.role === role,
          );
          const replacementIds = new Set(inRole.map((a) => a.replacedById));
          return {
            role: key,
            total: inRole.filter((a) => a.isAssigned).length,
            missing: inRole
              .filter(
                (a) =>
                  (a.isAssigned || replacementIds.has(a.personId)) &&
                  a.status === StaffActivityStatus.ABSENT &&
                  !a.noShow &&
                  a.replacedById === null,
              )
              .map((a) => ({
                name: a.person.name,
                station: a.device?.name ?? null,
              })),
          };
        }),
      })),
    );
  }
}
