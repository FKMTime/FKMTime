import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  buildGroupAnnouncements,
  GroupAnnouncement,
  GroupAnnouncementSettings,
  settingsOf,
} from 'src/competition/groupAnnouncement';
import { requireImportedCompetition } from 'src/competition/importedCompetition';
import { DbService } from 'src/db/db.service';
import { Competition as Wcif } from 'wcif-helpers';

import {
  AnnouncementPresetDto,
  AnnouncementSettingsDto,
  CreateAnnouncementDto,
} from './dto/announcement.dto';

/** What the screens get for a message an organiser put up */
export interface ManualAnnouncement {
  id: string;
  kind: 'manual';
  roomId: string | null;
  title: string;
  subtitle: string | null;
  chime: boolean;
  screenIds: string[];
  showUntil: string | null;
  createdAt: string;
}

/** A message saved to put up in one click */
export interface AnnouncementPreset {
  id: string;
  title: string;
  subtitle: string | null;
}

/** The messages organisers put up most, saved for every new competition */
export const DEFAULT_PRESETS = [
  { title: 'Lunch break', subtitle: null },
  { title: 'Awards ceremony', subtitle: 'Please come to the main stage' },
  { title: 'Please return your scorecards', subtitle: null },
];

interface AnnouncementRow {
  id: string;
  roomId: string | null;
  title: string;
  subtitle: string | null;
  chime: boolean;
  screenIds: string[];
  showUntil: Date | null;
  createdAt: Date;
}

const toManual = (row: AnnouncementRow): ManualAnnouncement => ({
  id: row.id,
  kind: 'manual',
  roomId: row.roomId,
  title: row.title,
  subtitle: row.subtitle,
  chime: row.chime,
  screenIds: row.screenIds,
  showUntil: row.showUntil?.toISOString() ?? null,
  createdAt: row.createdAt.toISOString(),
});

/**
 * Announcements on the venue screens (SPEC-022): messages an organiser puts
 * up, which stay until their time runs out or someone clears them, and the
 * "starting soon" card called by hand
 */
@Injectable()
export class AnnouncementService {
  constructor(private readonly prisma: DbService) {}

  /** The messages up now, oldest first; a screen that joins shows them too */
  async active(now = new Date()) {
    const rows = await this.prisma.announcement.findMany({
      where: {
        kind: 'manual',
        clearedAt: null,
        OR: [{ showUntil: null }, { showUntil: { gt: now } }],
      },
      orderBy: { createdAt: 'asc' },
    });
    return rows.map(toManual);
  }

  async create(dto: CreateAnnouncementDto, now = new Date()) {
    await requireImportedCompetition(this.prisma, 'announcements');
    const title = dto.title.trim();
    if (!title) throw new BadRequestException('Write what the screens say');
    const roomId = dto.roomId ?? null;
    if (roomId) {
      const room = await this.prisma.room.findUnique({ where: { id: roomId } });
      if (!room) throw new BadRequestException('Pick a room from the list');
    }
    const screenIds = [...new Set(dto.screenIds ?? [])];
    if (screenIds.length > 0) {
      const found = await this.prisma.screen.count({
        where: { id: { in: screenIds } },
      });
      if (found !== screenIds.length) {
        throw new BadRequestException(
          'One of the screens was removed: pick the screens again',
        );
      }
    }
    const row = await this.prisma.announcement.create({
      data: {
        kind: 'manual',
        roomId,
        title,
        subtitle: dto.subtitle?.trim() || null,
        chime: dto.chime ?? true,
        screenIds,
        showUntil:
          dto.seconds === null
            ? null
            : new Date(now.getTime() + dto.seconds * 1000),
        createdAt: now,
      },
    });
    return toManual(row);
  }

  /** Takes it off the screens; clearing one that already ended is fine */
  async clear(id: string, now = new Date()) {
    const row = await this.prisma.announcement.findUnique({ where: { id } });
    if (!row) throw new NotFoundException('This announcement is gone');
    if (!row.clearedAt) {
      await this.prisma.announcement.update({
        where: { id },
        data: { clearedAt: now },
      });
    }
  }

  /**
   * The saved messages, in the order they were saved. The defaults are
   * added once, the first time they're asked for.
   */
  async presets(): Promise<AnnouncementPreset[]> {
    await this.addDefaultPresets();
    const rows = await this.prisma.announcementPreset.findMany({
      orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
    });
    return rows.map(({ id, title, subtitle }) => ({ id, title, subtitle }));
  }

  private async addDefaultPresets() {
    const competition = await this.prisma.competition.findFirst({
      select: { id: true, announcementPresetsAdded: true },
    });
    if (!competition || competition.announcementPresetsAdded) return;
    await this.prisma.$transaction(async (tx) => {
      // Only the request that flips it adds them
      const { count } = await tx.competition.updateMany({
        where: { id: competition.id, announcementPresetsAdded: false },
        data: { announcementPresetsAdded: true },
      });
      if (count === 0) return;
      await tx.announcementPreset.createMany({
        data: DEFAULT_PRESETS.map((preset, sortOrder) => ({
          ...preset,
          sortOrder,
        })),
      });
    });
  }

  async addPreset(dto: AnnouncementPresetDto): Promise<AnnouncementPreset> {
    await requireImportedCompetition(this.prisma, 'saved messages');
    const title = dto.title.trim();
    if (!title) throw new BadRequestException('Write what the screens say');
    const last = await this.prisma.announcementPreset.aggregate({
      _max: { sortOrder: true },
    });
    const row = await this.prisma.announcementPreset.create({
      data: {
        title,
        subtitle: dto.subtitle?.trim() || null,
        sortOrder: (last._max.sortOrder ?? -1) + 1,
      },
    });
    return { id: row.id, title: row.title, subtitle: row.subtitle };
  }

  async removePreset(id: string) {
    const { count } = await this.prisma.announcementPreset.deleteMany({
      where: { id },
    });
    if (count === 0) throw new NotFoundException('This message is gone');
  }

  async settings(): Promise<GroupAnnouncementSettings> {
    const competition = await this.prisma.competition.findFirst({
      select: {
        announcementSeconds: true,
        announceNextGroup: true,
        waitingAreaText: true,
      },
    });
    return settingsOf(competition);
  }

  async updateSettings(dto: AnnouncementSettingsDto) {
    const competition = await this.prisma.competition.findFirst({
      select: { id: true },
    });
    if (!competition) throw new NotFoundException('Import a competition first');
    await this.prisma.competition.update({
      where: { id: competition.id },
      data: {
        announcementSeconds: dto.announcementSeconds,
        announceNextGroup: dto.announceNextGroup,
        waitingAreaText: dto.waitingAreaText?.trim() || null,
      },
    });
    return this.settings();
  }

  /**
   * "Group 4 is starting soon" for the group after the one the room runs,
   * shown by hand: when the automatic card is off, or for a second call
   */
  async nextGroupCard(roomId: string, now = new Date()) {
    const [room, competition] = await Promise.all([
      this.prisma.room.findUnique({
        where: { id: roomId },
        select: { id: true, name: true, color: true, currentGroupIds: true },
      }),
      this.prisma.competition.findFirst({
        select: {
          wcif: true,
          announcementSeconds: true,
          announceNextGroup: true,
          waitingAreaText: true,
        },
      }),
    ]);
    if (!room) throw new NotFoundException('This room is gone');
    const wcif = competition?.wcif as unknown as Wcif | undefined;
    if (!wcif) throw new NotFoundException('Import a competition first');
    if (room.currentGroupIds.length === 0) {
      throw new BadRequestException(`${room.name} has no group running`);
    }
    const settings = { ...settingsOf(competition), announceNextGroup: true };
    const card = room.currentGroupIds
      .flatMap((groupId) =>
        buildGroupAnnouncements(room, groupId, wcif, now, settings),
      )
      .find(
        (announcement): announcement is GroupAnnouncement =>
          announcement.kind === 'groupNext',
      );
    if (!card) {
      throw new BadRequestException(
        `${room.name} has no group after this one in the schedule`,
      );
    }
    return card;
  }
}
