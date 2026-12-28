import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { createHash, randomBytes, randomInt } from 'crypto';
import { requireImportedCompetition } from 'src/competition/importedCompetition';
import { DbService } from 'src/db/db.service';

import { Prisma, Screen } from '../generated/prisma/client';
import { AddScreenDto, UpdateScreenDto } from './dto/screen.dto';
import { defaultProgram, parseProgram, Program } from './program';

/** Letters and digits nobody mixes up on a TV across the hall */
const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const CODE_LENGTH = 4;
export const PAIRING_CODE_MS = 10 * 60 * 1000;

/** What a screen reports it shows, for the thumbnail in the panel */
export interface ScreenShowing {
  kind:
    | 'live'
    | 'results'
    | 'h2h'
    | 'nowNext'
    | 'volunteers'
    | 'schedule'
    | 'startingSoon'
    | 'message'
    | 'blank'
    | 'identify'
    | 'announcement';
  roundId?: string;
  text?: string;
  subtitle?: string;
}

export interface ScreenStatus {
  showing: ScreenShowing | null;
  /** False while the browser blocks sound until someone clicks */
  soundAllowed: boolean;
  /** The browser window, "1920x1080" */
  size: string | null;
}

/** Everything a screen needs to show its program */
export interface ScreenSettings {
  id: string;
  name: string;
  roomId: string | null;
  program: Program;
  theme: string;
  soundEnabled: boolean;
  volume: number;
  announcements: boolean;
}

export interface ScreenView extends ScreenSettings {
  roomName: string | null;
  /** Changed by hand after the active scene was applied */
  sceneOverride: boolean;
  online: boolean;
  lastSeenAt: string | null;
  status: ScreenStatus | null;
}

export interface WaitingScreen {
  code: string;
  expiresAt: string;
}

const SHOWING_KINDS: ScreenShowing['kind'][] = [
  'live',
  'results',
  'h2h',
  'nowNext',
  'volunteers',
  'schedule',
  'startingSoon',
  'message',
  'blank',
  'identify',
  'announcement',
];

const short = (value: unknown, max = 200) =>
  typeof value === 'string' ? value.slice(0, max) : undefined;

export const hashToken = (token: string) =>
  createHash('sha256').update(token).digest('hex');

/** A status a screen sent, trimmed to what the panel shows */
export const sanitizeStatus = (input: unknown): ScreenStatus => {
  const record = (input ?? {}) as Record<string, unknown>;
  const showing = (record.showing ?? null) as Record<string, unknown> | null;
  const kind = showing?.kind as ScreenShowing['kind'];
  return {
    showing:
      showing && SHOWING_KINDS.includes(kind)
        ? {
            kind,
            roundId: short(showing.roundId, 40),
            text: short(showing.text),
            subtitle: short(showing.subtitle),
          }
        : null,
    soundAllowed: record.soundAllowed === true,
    size: short(record.size, 20) ?? null,
  };
};

@Injectable()
export class ScreenService {
  /** Codes shown by screens nobody has added yet, by code */
  private readonly pending = new Map<
    string,
    { socketId: string; expiresAt: number }
  >();
  /** Sockets of each connected screen, by screen id */
  private readonly online = new Map<string, Set<string>>();
  private readonly statuses = new Map<string, ScreenStatus>();

  constructor(private readonly prisma: DbService) {}

  /** A new code for a screen that has no token, replacing its old one */
  requestCode(socketId: string, now = Date.now()): WaitingScreen {
    const previous = this.forgetCode(socketId);
    this.prune(now);
    let code = '';
    do {
      code = Array.from(
        { length: CODE_LENGTH },
        () => CODE_ALPHABET[randomInt(CODE_ALPHABET.length)],
      ).join('');
    } while (code === previous || this.pending.has(code));
    const expiresAt = now + PAIRING_CODE_MS;
    this.pending.set(code, { socketId, expiresAt });
    return { code, expiresAt: new Date(expiresAt).toISOString() };
  }

  waiting(now = Date.now()): WaitingScreen[] {
    this.prune(now);
    return [...this.pending].map(([code, { expiresAt }]) => ({
      code,
      expiresAt: new Date(expiresAt).toISOString(),
    }));
  }

  /** The screen a token belongs to, marked online; null for a removed one */
  async connect(token: string, socketId: string) {
    if (typeof token !== 'string' || token === '') return null;
    const screen = await this.prisma.screen.findUnique({
      where: { tokenHash: hashToken(token) },
    });
    if (!screen) return null;
    this.forgetCode(socketId);
    await this.markOnline(screen.id, socketId);
    return this.settings(screen);
  }

  async markOnline(screenId: string, socketId: string) {
    const sockets = this.online.get(screenId) ?? new Set();
    sockets.add(socketId);
    this.online.set(screenId, sockets);
    await this.prisma.screen.update({
      where: { id: screenId },
      data: { lastSeenAt: new Date() },
    });
  }

  /**
   * Forget a socket that went away. True when the panel should hear about
   * it: a waiting code is gone or a screen went offline.
   */
  async dropSocket(socketId: string, screenId?: string) {
    let changed = this.forgetCode(socketId) !== undefined;
    if (screenId) {
      const sockets = this.online.get(screenId);
      if (sockets?.delete(socketId) && sockets.size === 0) {
        this.online.delete(screenId);
        this.statuses.delete(screenId);
        await this.prisma.screen
          .update({
            where: { id: screenId },
            data: { lastSeenAt: new Date() },
          })
          .catch(() => undefined);
        changed = true;
      }
    }
    return changed;
  }

  recordStatus(screenId: string, status: unknown) {
    this.statuses.set(screenId, sanitizeStatus(status));
  }

  async list(): Promise<{ screens: ScreenView[]; waiting: WaitingScreen[] }> {
    const screens = await this.prisma.screen.findMany({
      include: { room: { select: { name: true } } },
      orderBy: { createdAt: 'asc' },
    });
    return {
      screens: screens.map((screen) => ({
        ...this.settings(screen),
        roomName: screen.room?.name ?? null,
        sceneOverride: screen.sceneOverride,
        online: this.online.has(screen.id),
        lastSeenAt: screen.lastSeenAt?.toISOString() ?? null,
        status: this.statuses.get(screen.id) ?? null,
      })),
      waiting: this.waiting(),
    };
  }

  /** Add the screen showing `code`; its socket gets the token */
  async add(dto: AddScreenDto, now = Date.now()) {
    await requireImportedCompetition(this.prisma, 'screens');
    this.prune(now);
    const code = dto.code.trim().toUpperCase();
    const pending = this.pending.get(code);
    if (!pending) {
      throw new NotFoundException(
        'No screen shows this code. Codes run out after 10 minutes: check the screen for a new one.',
      );
    }
    await this.checkRoom(dto.roomId);
    const token = randomBytes(32).toString('base64url');
    const screen = await this.prisma.screen.create({
      data: {
        name: dto.name.trim(),
        roomId: dto.roomId ?? null,
        tokenHash: hashToken(token),
        program: (dto.program
          ? parseProgram(dto.program)
          : defaultProgram()) as unknown as Prisma.InputJsonValue,
        theme: dto.theme,
        soundEnabled: dto.soundEnabled,
        volume: dto.volume,
        announcements: dto.announcements,
      },
    });
    this.pending.delete(code);
    return {
      socketId: pending.socketId,
      token,
      settings: this.settings(screen),
    };
  }

  async update(id: string, dto: UpdateScreenDto) {
    const before = await this.prisma.screen.findUniqueOrThrow({
      where: { id },
    });
    await this.checkRoom(dto.roomId);
    const program = dto.program ? parseProgram(dto.program) : undefined;
    // A new program by hand moves the screen off the active scene
    const programChanged =
      program !== undefined &&
      JSON.stringify(program) !== JSON.stringify(this.settings(before).program);
    const screen = await this.prisma.screen.update({
      where: { id },
      data: {
        name: dto.name?.trim(),
        roomId: dto.roomId,
        program: program as unknown as Prisma.InputJsonValue | undefined,
        sceneOverride: programChanged ? true : undefined,
        theme: dto.theme,
        soundEnabled: dto.soundEnabled,
        volume: dto.volume,
        announcements: dto.announcements,
      },
    });
    return this.settings(screen);
  }

  async remove(id: string) {
    await this.prisma.screen.delete({ where: { id } });
    this.online.delete(id);
    this.statuses.delete(id);
  }

  async assertExists(id: string) {
    await this.prisma.screen.findUniqueOrThrow({ where: { id } });
  }

  /** The room a screen shows; null: every room */
  async roomOf(id: string) {
    const { roomId } = await this.prisma.screen.findUniqueOrThrow({
      where: { id },
      select: { roomId: true },
    });
    return roomId;
  }

  isOnline(id: string) {
    return this.online.has(id);
  }

  settings(screen: Screen): ScreenSettings {
    let program: Program;
    try {
      program = parseProgram(screen.program);
    } catch {
      program = defaultProgram();
    }
    return {
      id: screen.id,
      name: screen.name,
      roomId: screen.roomId,
      program,
      theme: screen.theme,
      soundEnabled: screen.soundEnabled,
      volume: screen.volume,
      announcements: screen.announcements,
    };
  }

  private async checkRoom(roomId: string | null | undefined) {
    if (!roomId) return;
    const room = await this.prisma.room.findUnique({ where: { id: roomId } });
    if (!room) throw new BadRequestException('Pick a room from the list');
  }

  private forgetCode(socketId: string) {
    for (const [code, pending] of this.pending) {
      if (pending.socketId === socketId) {
        this.pending.delete(code);
        return code;
      }
    }
  }

  private prune(now: number) {
    for (const [code, { expiresAt }] of this.pending) {
      if (expiresAt <= now) this.pending.delete(code);
    }
  }
}
