import { Injectable, Logger } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { DbService } from 'src/db/db.service';

/** How long one avatar download may take */
const DOWNLOAD_TIMEOUT_MS = 10_000;
/** Downloads at a time, to be gentle on the WCA's avatar host */
const CONCURRENT_DOWNLOADS = 4;
/** WCA thumbnails are a few kB; anything far bigger isn't one */
export const MAX_AVATAR_BYTES = 1024 * 1024;
/**
 * Served from our own origin, so only plain raster images: an SVG or an
 * HTML error page must never be stored and handed back
 */
export const AVATAR_CONTENT_TYPES = new Set([
  'image/jpeg',
  'image/png',
  'image/gif',
  'image/webp',
]);

export interface StoredAvatar {
  contentType: string;
  data: Uint8Array<ArrayBuffer>;
}

/**
 * Keeps a copy of every competitor's WCA avatar thumbnail in the database,
 * so the live boards show avatars at a venue without internet (SPEC-017).
 * Each run brings the copies in line with the people's avatar URLs: new and
 * changed avatars are downloaded, copies of avatars that are gone deleted.
 */
@Injectable()
export class AvatarCacheService {
  private readonly logger = new Logger(AvatarCacheService.name);
  private running: Promise<void> | null = null;
  private runAgain = false;

  constructor(private readonly prisma: DbService) {}

  /**
   * Brings the copies up to date. A call while one runs makes it go once
   * more afterwards, so a sync that lands mid-run isn't missed.
   */
  async refresh(): Promise<void> {
    if (this.running) {
      this.runAgain = true;
      return this.running;
    }
    this.running = (async () => {
      try {
        do {
          this.runAgain = false;
          await this.reconcile();
        } while (this.runAgain);
      } finally {
        this.running = null;
      }
    })();
    return this.running;
  }

  /** For runs nobody waits on: after an import or a sync, and hourly */
  async refreshQuietly() {
    try {
      await this.refresh();
    } catch (error) {
      this.logger.warn(`Couldn't update the avatar copies: ${error}`);
    }
  }

  /** Fills in what an earlier run couldn't, e.g. before the venue had internet */
  @Cron(CronExpression.EVERY_HOUR)
  async refreshHourly() {
    await this.refreshQuietly();
  }

  async getByRegistrantId(registrantId: number) {
    return this.prisma.person.findUnique({
      where: { registrantId },
      select: {
        avatarUrl: true,
        cachedAvatar: {
          select: { sourceUrl: true, contentType: true, data: true },
        },
      },
    });
  }

  private async reconcile() {
    const [persons, copies] = await Promise.all([
      this.prisma.person.findMany({
        where: { avatarUrl: { not: null } },
        select: { id: true, avatarUrl: true },
      }),
      // The images themselves stay in the database: only what's needed to
      // tell which are current
      this.prisma.personAvatar.findMany({
        select: { personId: true, sourceUrl: true },
      }),
    ]);
    const wanted = new Map(
      persons.flatMap((p) => (p.avatarUrl ? [[p.id, p.avatarUrl]] : [])),
    );
    const stale = copies
      .filter((copy) => wanted.get(copy.personId) !== copy.sourceUrl)
      .map((copy) => copy.personId);
    if (stale.length > 0) {
      await this.prisma.personAvatar.deleteMany({
        where: { personId: { in: stale } },
      });
    }
    const current = new Set(
      copies
        .filter((copy) => wanted.get(copy.personId) === copy.sourceUrl)
        .map((copy) => copy.personId),
    );
    const missing = [...wanted].filter(([personId]) => !current.has(personId));
    let stored = 0;
    for (let i = 0; i < missing.length; i += CONCURRENT_DOWNLOADS) {
      const batch = missing.slice(i, i + CONCURRENT_DOWNLOADS);
      const results = await Promise.all(
        batch.map(([personId, url]) => this.store(personId, url)),
      );
      stored += results.filter(Boolean).length;
    }
    if (missing.length > 0) {
      this.logger.log(
        `Stored ${stored} of ${missing.length} missing avatar copies`,
      );
    }
  }

  /** Downloads and stores one avatar; false when it couldn't */
  private async store(personId: string, url: string) {
    const avatar = await downloadAvatar(url);
    if (!avatar) return false;
    const data = {
      sourceUrl: url,
      contentType: avatar.contentType,
      data: avatar.data,
      fetchedAt: new Date(),
    };
    try {
      await this.prisma.personAvatar.upsert({
        where: { personId },
        create: { personId, ...data },
        update: data,
      });
      return true;
    } catch (error) {
      // The person was removed by a sync meanwhile
      this.logger.warn(`Couldn't store an avatar copy: ${error}`);
      return false;
    }
  }
}

/**
 * Downloads an avatar thumbnail; null when it fails, isn't a plain raster
 * image or is too big, so that person keeps the WCA link until next time
 */
export const downloadAvatar = async (
  url: string,
): Promise<StoredAvatar | null> => {
  try {
    const response = await fetch(url, {
      signal: AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS),
    });
    if (!response.ok) return null;
    const contentType = (response.headers.get('content-type') ?? '')
      .split(';')[0]
      .trim()
      .toLowerCase();
    if (!AVATAR_CONTENT_TYPES.has(contentType)) return null;
    const declared = Number(response.headers.get('content-length'));
    if (declared > MAX_AVATAR_BYTES) return null;
    const data = new Uint8Array(await response.arrayBuffer());
    if (data.byteLength === 0 || data.byteLength > MAX_AVATAR_BYTES) {
      return null;
    }
    return { contentType, data };
  } catch {
    return null;
  }
};
