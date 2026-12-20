import { Injectable, Logger } from '@nestjs/common';
import { CloudAuthService } from 'src/cloud/cloud-auth.service';
import { DbService } from 'src/db/db.service';

/** How long one request to the cloud may take */
const CLOUD_TIMEOUT_MS = 15_000;

/** One person as the cloud lists them */
export interface CloudPersonHistory {
  wcaUserId: number;
  competed: number;
  judged: number;
  scrambled: number;
  ran: number;
}

const COUNTS = ['competed', 'judged', 'scrambled', 'ran'] as const;

const isCount = (value: unknown): value is number =>
  Number.isInteger(value) && (value as number) >= 0;

/**
 * Fetches how many earlier FKMTime competitions each person took part in,
 * per role, from the FKMTime cloud. Runs after an import and after every
 * sync with the WCA. A failed fetch leaves the counts stored before; after
 * a successful one, people the cloud doesn't list are unknown again.
 */
@Injectable()
export class PersonHistoryService {
  private readonly logger = new Logger(PersonHistoryService.name);
  /** Refreshes run one after another, so two never race on the table */
  private queue: Promise<unknown> = Promise.resolve();

  constructor(
    private readonly prisma: DbService,
    private readonly cloudAuth: CloudAuthService,
  ) {}

  /** Never throws: without the cloud the counts just stay unknown */
  async refreshQuietly(): Promise<void> {
    if (!this.cloudAuth.isConfigured()) return;
    const run = this.queue
      .catch(() => undefined)
      .then(() => this.fetchAndStore());
    this.queue = run;
    try {
      await run;
    } catch (error) {
      this.logger.warn(
        `Couldn't fetch earlier FKMTime competitions from the cloud: ${error}`,
      );
    }
  }

  private async fetchAndStore() {
    const persons = await this.fetchHistory();
    await this.store(persons);
  }

  private async fetchHistory(): Promise<unknown[]> {
    let response = await this.request();
    if (response.status === 401) {
      // The token was revoked or expired early: one new one
      this.cloudAuth.invalidateToken();
      response = await this.request();
    }
    if (!response.ok) throw new Error(`status ${response.status}`);
    const body = (await response.json()) as { persons?: unknown };
    if (!Array.isArray(body?.persons)) {
      throw new Error('no persons in the response');
    }
    return body.persons;
  }

  private async request() {
    return fetch(`${this.cloudAuth.origin()}/api/venue/v1/person-history`, {
      headers: {
        Authorization: `Bearer ${await this.cloudAuth.getToken()}`,
        Accept: 'application/json',
      },
      signal: AbortSignal.timeout(CLOUD_TIMEOUT_MS),
    });
  }

  /**
   * Replaces all stored counts with the ones listed, so nobody keeps counts
   * the cloud no longer sends. Entries without a whole, non-negative count
   * for every role, or for people not here, are skipped.
   */
  async store(entries: unknown[]): Promise<number> {
    const valid = new Map<number, CloudPersonHistory>();
    for (const entry of entries) {
      const history = entry as Partial<CloudPersonHistory> | null;
      if (
        !history ||
        !Number.isInteger(history.wcaUserId) ||
        !COUNTS.every((role) => isCount(history[role]))
      ) {
        this.logger.warn(
          'Skipped a person the cloud listed without their counts',
        );
        continue;
      }
      valid.set(history.wcaUserId as number, history as CloudPersonHistory);
    }
    const persons = await this.prisma.person.findMany({
      where: { wcaUserId: { in: [...valid.keys()] } },
      select: { id: true, wcaUserId: true },
    });
    const fetchedAt = new Date();
    const rows = persons.flatMap((person) => {
      const history =
        person.wcaUserId === null ? undefined : valid.get(person.wcaUserId);
      if (!history) return [];
      return [
        {
          personId: person.id,
          competed: history.competed,
          judged: history.judged,
          scrambled: history.scrambled,
          ran: history.ran,
          fetchedAt,
        },
      ];
    });
    await this.prisma.$transaction([
      this.prisma.fKMTimeHistory.deleteMany(),
      this.prisma.fKMTimeHistory.createMany({ data: rows }),
    ]);
    return rows.length;
  }
}
