import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { requireImportedCompetition } from 'src/competition/importedCompetition';
import { DbService } from 'src/db/db.service';
import { Activity, Competition as Wcif } from 'wcif-helpers';

import { Prisma, Scene } from '../generated/prisma/client';
import { CreateSceneDto, UpdateSceneDto } from './dto/scene.dto';
import { defaultProgram, parseProgram, Program } from './program';
import { ScreenService, ScreenSettings } from './screen.service';

export const DEFAULT_SCENE_NAME = 'Competition';

export interface SceneView {
  id: string;
  name: string;
  programs: Record<string, Program>;
  /** What every screen not in `programs` shows; null: kept as it is */
  otherScreens: Program | null;
  activityId: number | null;
  promptAnsweredAt: string | null;
}

export interface ScenesList {
  scenes: SceneView[];
  activeSceneId: string | null;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** A stored program, or null for one that no longer parses */
const storedProgram = (value: unknown): Program | null => {
  if (value === null || value === undefined) return null;
  try {
    return parseProgram(value);
  } catch {
    return null;
  }
};

const sameProgram = (a: Program | null, b: Program | null) =>
  JSON.stringify(a) === JSON.stringify(b);

const toView = (scene: Scene): SceneView => {
  const programs: Record<string, Program> = {};
  if (isRecord(scene.programs)) {
    for (const [screenId, value] of Object.entries(scene.programs)) {
      const program = storedProgram(value);
      if (program) programs[screenId] = program;
    }
  }
  return {
    id: scene.id,
    name: scene.name,
    programs,
    otherScreens: storedProgram(scene.otherScreens),
    activityId: scene.activityId,
    promptAnsweredAt: scene.promptAnsweredAt?.toISOString() ?? null,
  };
};

/** The program a scene gives a screen; null keeps the screen as it is */
export const sceneProgramFor = (scene: SceneView, screenId: string) =>
  scene.programs[screenId] ?? scene.otherScreens;

const scheduleActivityIds = (wcif: Wcif) => {
  const ids = new Set<number>();
  const visit = (activity: Activity) => {
    ids.add(activity.id);
    activity.childActivities?.forEach(visit);
  };
  wcif.schedule.venues
    .flatMap((venue) => venue.rooms)
    .flatMap((room) => room.activities)
    .forEach(visit);
  return ids;
};

const json = (value: object) => value as unknown as Prisma.InputJsonValue;

const nullableJson = (value: Program | null) =>
  value === null ? Prisma.DbNull : json(value);

/**
 * Scenes (SPEC-022): a saved program for every screen, applied with one
 * click. The scene applied last is the active one; a screen changed by hand
 * after that is marked, until Reset to scene or the next scene.
 */
@Injectable()
export class SceneService {
  private creatingDefault: Promise<unknown> | null = null;

  constructor(
    private readonly prisma: DbService,
    private readonly screenService: ScreenService,
  ) {}

  async list(): Promise<ScenesList> {
    const competition = await this.prisma.competition.findFirst({
      select: { activeSceneId: true },
    });
    // Like the saved messages, the first scene comes with the competition
    if (!competition) return { scenes: [], activeSceneId: null };
    await this.ensureDefault();
    const scenes = await this.prisma.scene.findMany({
      orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
    });
    return {
      scenes: scenes.map(toView),
      activeSceneId: competition.activeSceneId,
    };
  }

  async create(dto: CreateSceneDto) {
    await requireImportedCompetition(this.prisma, 'scenes');
    const data = await this.parse(dto);
    const last = await this.prisma.scene.aggregate({
      _max: { sortOrder: true },
    });
    const scene = await this.prisma.scene.create({
      data: {
        name: dto.name.trim(),
        programs: json(data.programs ?? {}),
        otherScreens: nullableJson(data.otherScreens ?? null),
        activityId: data.activityId ?? null,
        sortOrder: (last._max.sortOrder ?? 0) + 1,
      },
    });
    return toView(scene);
  }

  /** Everything the screens show now, as a new scene */
  async saveCurrent(name: string) {
    const screens = await this.prisma.screen.findMany();
    const programs = Object.fromEntries(
      screens.map((screen) => [
        screen.id,
        this.screenService.settings(screen).program,
      ]),
    );
    return this.create({ name, programs, otherScreens: null });
  }

  async update(id: string, dto: UpdateSceneDto) {
    await this.find(id);
    const data = await this.parse(dto);
    const scene = await this.prisma.scene.update({
      where: { id },
      data: {
        name: dto.name?.trim(),
        programs: data.programs ? json(data.programs) : undefined,
        otherScreens:
          data.otherScreens === undefined
            ? undefined
            : nullableJson(data.otherScreens),
        activityId: data.activityId,
        // A new activity asks again when it starts
        promptAnsweredAt: data.activityId === undefined ? undefined : null,
      },
    });
    return toView(scene);
  }

  async remove(id: string) {
    await this.find(id);
    if ((await this.prisma.scene.count()) <= 1) {
      throw new BadRequestException(
        'A competition keeps at least one scene: add another before deleting this one',
      );
    }
    await this.prisma.$transaction([
      this.prisma.competition.updateMany({
        where: { activeSceneId: id },
        data: { activeSceneId: null },
      }),
      this.prisma.scene.delete({ where: { id } }),
    ]);
  }

  /**
   * Every screen the scene covers gets its program, in one transaction.
   * Returns the screens whose program changed, to send them the new one.
   */
  async apply(id: string, now = new Date()): Promise<ScreenSettings[]> {
    const scene = toView(await this.find(id));
    const [screens, competition] = await Promise.all([
      this.prisma.screen.findMany(),
      this.prisma.competition.findFirst({ select: { id: true } }),
    ]);
    if (!competition) {
      throw new BadRequestException('Import the competition first');
    }
    const changed: ScreenSettings[] = [];
    const writes = screens.map((screen) => {
      const target = sceneProgramFor(scene, screen.id);
      const current = this.screenService.settings(screen);
      if (target && !sameProgram(target, current.program)) {
        changed.push({ ...current, program: target });
      }
      return this.prisma.screen.update({
        where: { id: screen.id },
        data: {
          program: target ? json(target) : undefined,
          sceneOverride: false,
        },
      });
    });
    await this.prisma.$transaction([
      ...writes,
      this.prisma.competition.update({
        where: { id: competition.id },
        data: { activeSceneId: id },
      }),
      this.prisma.scene.update({
        where: { id },
        data: { promptAnsweredAt: scene.activityId ? now : undefined },
      }),
    ]);
    return changed;
  }

  /** "Not now" to the question a scheduled scene asks */
  async answerPrompt(id: string, now = new Date()) {
    await this.find(id);
    await this.prisma.scene.update({
      where: { id },
      data: { promptAnsweredAt: now },
    });
  }

  /** The screen back on what the active scene gives it */
  async resetScreen(screenId: string): Promise<ScreenSettings> {
    const screen = await this.prisma.screen.findUnique({
      where: { id: screenId },
    });
    if (!screen) throw new NotFoundException('This screen was removed');
    const competition = await this.prisma.competition.findFirst({
      select: { activeSceneId: true },
    });
    const scene = competition?.activeSceneId
      ? await this.prisma.scene.findUnique({
          where: { id: competition.activeSceneId },
        })
      : null;
    if (!scene) {
      throw new BadRequestException('No scene is on: apply one first');
    }
    const program = sceneProgramFor(toView(scene), screenId);
    const updated = await this.prisma.screen.update({
      where: { id: screenId },
      data: {
        program: program ? json(program) : undefined,
        sceneOverride: false,
      },
    });
    return this.screenService.settings(updated);
  }

  /** Every competition starts with one scene: each screen on its rotation */
  private async ensureDefault() {
    if ((await this.prisma.scene.count()) > 0) return;
    this.creatingDefault ??= this.prisma.scene
      .create({
        data: {
          name: DEFAULT_SCENE_NAME,
          programs: {},
          otherScreens: json(defaultProgram()),
        },
      })
      .finally(() => {
        this.creatingDefault = null;
      });
    await this.creatingDefault;
  }

  private async find(id: string) {
    const scene = await this.prisma.scene.findUnique({ where: { id } });
    if (!scene) throw new NotFoundException('This scene was deleted');
    return scene;
  }

  private async parse(dto: UpdateSceneDto) {
    let programs: Record<string, Program> | undefined;
    if (dto.programs) {
      const screenIds = new Set(
        (await this.prisma.screen.findMany({ select: { id: true } })).map(
          (screen) => screen.id,
        ),
      );
      programs = {};
      for (const [screenId, value] of Object.entries(dto.programs)) {
        if (!screenIds.has(screenId)) {
          throw new BadRequestException(
            'One of the screens was removed: open the scene again',
          );
        }
        programs[screenId] = parseProgram(value);
      }
    }
    const otherScreens =
      dto.otherScreens === undefined
        ? undefined
        : dto.otherScreens === null
          ? null
          : parseProgram(dto.otherScreens);
    if (dto.activityId) await this.checkActivity(dto.activityId);
    return { programs, otherScreens, activityId: dto.activityId };
  }

  private async checkActivity(activityId: number) {
    const competition = await this.prisma.competition.findFirst({
      select: { wcif: true },
    });
    const wcif = competition?.wcif as unknown as Wcif | undefined;
    if (!wcif || !scheduleActivityIds(wcif).has(activityId)) {
      throw new BadRequestException('Pick an activity from the schedule');
    }
  }
}
