import { Injectable, Logger } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { DbService } from 'src/db/db.service';
import { StoredWcifService } from 'src/db/storedWcif.service';

/** The WCA counts every result of each person asked for, which takes a while */
const WCA_TIMEOUT_MS = 30_000;
/** One page of the WCA's list of people */
const PEOPLE_PER_REQUEST = 25;
const DAY_MS = 24 * 60 * 60 * 1000;

/** What a person did at WCA competitions before this one */
export interface CareerCounts {
  competitions: number;
  podiums: number;
  nationalRecords: number;
  continentalRecords: number;
  worldRecords: number;
}

const isCount = (value: unknown): value is number =>
  Number.isInteger(value) && (value as number) >= 0;

/** Career counts by WCA ID; entries without every count are left out */
export const parseCareers = (body: unknown): Map<string, CareerCounts> => {
  if (!Array.isArray(body)) throw new Error('no list of people');
  const careers = new Map<string, CareerCounts>();
  for (const entry of body) {
    const wcaId: unknown = entry?.person?.wca_id;
    const counts = {
      competitions: entry?.competition_count,
      podiums: entry?.medals?.total,
      nationalRecords: entry?.records?.national,
      continentalRecords: entry?.records?.continental,
      worldRecords: entry?.records?.world,
    };
    if (typeof wcaId === 'string' && Object.values(counts).every(isCount)) {
      careers.set(wcaId, counts);
    }
  }
  return careers;
};

/**
 * Keeps what every competitor did before this competition, from their WCA
 * profile, in the database, so it can be shown at a venue without internet.
 * Counts are brought up to date daily until the competition starts and stay
 * as they are from then on; people still missing are asked for every hour.
 */
@Injectable()
export class WcaCareerService {
  private readonly logger = new Logger(WcaCareerService.name);
  private running: Promise<void> | null = null;
  private runAgain = false;

  constructor(
    private readonly prisma: DbService,
    private readonly storedWcif: StoredWcifService,
  ) {}

  /** For runs nobody waits on: after an import or a sync, and hourly */
  @Cron(CronExpression.EVERY_HOUR)
  async refreshQuietly(): Promise<void> {
    try {
      await this.refresh();
    } catch (error) {
      this.logger.warn(`Couldn't fetch careers from the WCA: ${error}`);
    }
  }

  /**
   * A call while one runs makes it go once more afterwards, so people a sync
   * adds in the meantime aren't missed.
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
          await this.fetchDue();
        } while (this.runAgain);
      } finally {
        this.running = null;
      }
    })();
    return this.running;
  }

  private async fetchDue() {
    const wcif = await this.storedWcif.get();
    if (!wcif) return;
    const hasStarted =
      new Date(wcif.schedule.startDate).getTime() <= Date.now();
    const due = await this.prisma.person.findMany({
      where: {
        canCompete: true,
        wcaId: { not: null },
        OR: [
          { wcaCareer: null },
          ...(hasStarted
            ? []
            : [
                {
                  wcaCareer: {
                    fetchedAt: { lt: new Date(Date.now() - DAY_MS) },
                  },
                },
              ]),
        ],
      },
      select: { id: true, wcaId: true },
    });
    for (let i = 0; i < due.length; i += PEOPLE_PER_REQUEST) {
      await this.fetchAndStore(due.slice(i, i + PEOPLE_PER_REQUEST));
    }
  }

  private async fetchAndStore(people: { id: string; wcaId: string | null }[]) {
    const wcaIds = people.map((person) => person.wcaId).join(',');
    const response = await fetch(
      `${process.env.WCA_ORIGIN}/api/v0/persons?per_page=${PEOPLE_PER_REQUEST}&wca_ids=${encodeURIComponent(wcaIds)}`,
      { signal: AbortSignal.timeout(WCA_TIMEOUT_MS) },
    );
    if (!response.ok) throw new Error(`status ${response.status}`);
    const careers = parseCareers(await response.json());
    const fetchedAt = new Date();
    await this.prisma.$transaction(
      people.flatMap(({ id, wcaId }) => {
        const counts = wcaId === null ? undefined : careers.get(wcaId);
        if (!counts) return [];
        const data = { ...counts, fetchedAt };
        return [
          this.prisma.wcaCareer.upsert({
            where: { personId: id },
            create: { personId: id, ...data },
            update: data,
          }),
        ];
      }),
    );
  }
}
