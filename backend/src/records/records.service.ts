import { HttpException, HttpStatus, Injectable, Logger } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { DbService } from 'src/db/db.service';
import { StoredWcifService } from 'src/db/storedWcif.service';
import {
  getCountingAttempts,
  getSingleAndAverage,
  toAttemptResult,
} from 'src/result/helpers';
import { TtlCache } from 'src/ttl-cache';
import { continentOfIso2 } from 'src/wca/wcaCountries';
import { Competition as Wcif, getRoundInfoFromWcif } from 'wcif-helpers';

import {
  applyCompetitionBests,
  CompetitionBest,
  parseWcaRecords,
  RecordScope,
  RecordType,
  WORLD,
} from './wcaRecords';

/** The live solving board reads these on load; results move them slowly */
const PUBLIC_RECORDS_TTL_MS = 30_000;
const WCA_TIMEOUT_MS = 15_000;

export interface PublicRecords {
  /** When the stored records were fetched from the WCA; null if never */
  fetchedAt: string | null;
  records: {
    eventId: string;
    type: RecordType;
    scope: RecordScope;
    regionId: string;
    value: number;
    /** Beaten at this competition, after the WCA's records were fetched */
    setHere: boolean;
  }[];
  /** The continent of each competitor's country, for continental records */
  continents: Record<string, string>;
}

/**
 * WCA records for the live solving board's record tags (SPEC-017): fetched
 * from the WCA and kept in the database, so tags work without internet at
 * the venue.
 */
@Injectable()
export class RecordsService {
  private readonly logger = new Logger(RecordsService.name);
  private refreshing: Promise<{ fetchedAt: string; count: number }> | null =
    null;
  private readonly publicRecords = new TtlCache<'records', PublicRecords>(
    PUBLIC_RECORDS_TTL_MS,
  );

  constructor(
    private readonly prisma: DbService,
    private readonly storedWcif: StoredWcifService,
  ) {}

  /**
   * Replaces the stored records with the WCA's. A failed fetch keeps the
   * stored ones and throws, so the person who asked hears it.
   */
  async refresh() {
    // A click while the import's or the daily refresh runs shares it, so two
    // replacements never race on the unique key
    this.refreshing ??= this.fetchAndStore().finally(() => {
      this.refreshing = null;
    });
    return this.refreshing;
  }

  private async fetchAndStore() {
    let body: unknown;
    try {
      const response = await fetch(`${process.env.WCA_ORIGIN}/api/v0/records`, {
        signal: AbortSignal.timeout(WCA_TIMEOUT_MS),
      });
      if (!response.ok) throw new Error(`status ${response.status}`);
      body = await response.json();
    } catch (error) {
      this.logger.warn(`Couldn't fetch WCA records: ${error}`);
      throw new HttpException(
        "Couldn't reach the WCA website. The records fetched before are kept.",
        HttpStatus.BAD_GATEWAY,
      );
    }
    const records = parseWcaRecords(body);
    const fetchedAt = new Date();
    await this.prisma.$transaction([
      this.prisma.wcaRecord.deleteMany(),
      this.prisma.wcaRecord.createMany({
        data: records.map((record) => ({ ...record, fetchedAt })),
      }),
    ]);
    this.publicRecords.clear();
    this.logger.log(`Stored ${records.length} WCA records`);
    return { fetchedAt: fetchedAt.toISOString(), count: records.length };
  }

  /** For refreshes nobody waits on: the import and the daily one */
  async refreshQuietly() {
    try {
      await this.refresh();
    } catch {
      // Logged in refresh; the stored records stay
    }
  }

  @Cron(CronExpression.EVERY_DAY_AT_5AM)
  async refreshDaily() {
    if (!(await this.storedWcif.get())) return;
    await this.refreshQuietly();
  }

  async getFetchedAt() {
    const latest = await this.prisma.wcaRecord.findFirst({
      orderBy: { fetchedAt: 'desc' },
      select: { fetchedAt: true },
    });
    return latest?.fetchedAt.toISOString() ?? null;
  }

  /**
   * The records that matter here: the competition's events, the world, and
   * the competitors' countries and continents, with records beaten at this
   * competition applied
   */
  async getPublicRecords(): Promise<PublicRecords> {
    return this.publicRecords.getOrLoad('records', () => this.loadPublic());
  }

  private async loadPublic(): Promise<PublicRecords> {
    const wcif = await this.storedWcif.get();
    if (!wcif) return { fetchedAt: null, records: [], continents: {} };

    const eventIds = wcif.events.map((event) => event.id);
    const people = await this.prisma.person.findMany({
      where: { canCompete: true, countryIso2: { not: null } },
      select: { countryIso2: true },
      distinct: ['countryIso2'],
    });
    const continents: Record<string, string> = {};
    for (const { countryIso2 } of people) {
      const continentId = countryIso2 && continentOfIso2(countryIso2);
      if (countryIso2 && continentId) continents[countryIso2] = continentId;
    }
    const regionIds = [
      WORLD,
      ...Object.keys(continents),
      ...Object.values(continents),
    ];

    const [stored, fetchedAt, bests] = await Promise.all([
      this.prisma.wcaRecord.findMany({
        where: { eventId: { in: eventIds }, regionId: { in: regionIds } },
        select: {
          eventId: true,
          type: true,
          scope: true,
          regionId: true,
          value: true,
        },
      }),
      this.getFetchedAt(),
      this.getCompetitionBests(wcif),
    ]);

    return {
      fetchedAt,
      records: applyCompetitionBests(
        stored.map((record) => ({
          ...record,
          type: record.type as RecordType,
          scope: record.scope as RecordScope,
        })),
        bests,
      ),
      continents,
    };
  }

  /** Every competitor's single and average so far, round by round */
  private async getCompetitionBests(wcif: Wcif): Promise<CompetitionBest[]> {
    const results = await this.prisma.result.findMany({
      select: {
        eventId: true,
        roundId: true,
        attempts: true,
        person: { select: { countryIso2: true } },
      },
    });
    return results.flatMap((result) => {
      const round = getRoundInfoFromWcif(result.roundId, wcif);
      if (!round) return [];
      const { single, average } = getSingleAndAverage(
        getCountingAttempts(result.attempts).map(toAttemptResult),
        round.format,
      );
      const countryIso2 = result.person.countryIso2;
      return [
        {
          eventId: result.eventId,
          type: 'single' as const,
          value: single,
          countryIso2,
        },
        ...(average !== null
          ? [
              {
                eventId: result.eventId,
                type: 'average' as const,
                value: average,
                countryIso2,
              },
            ]
          : []),
      ];
    });
  }
}
