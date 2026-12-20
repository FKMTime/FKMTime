import {
  Injectable,
  Logger,
  OnApplicationBootstrap,
  OnApplicationShutdown,
} from '@nestjs/common';

import { CloudAuthService } from '../cloud/cloud-auth.service';
import { DbService } from '../db/db.service';
import { entryJson, resendSnapshot, startStream } from './changeLog';
import { ChangeLogService } from './changeLog.service';
import { Uplink, UplinkStore } from './uplink';

/** How the panel describes the uplink */
export interface UplinkStatus {
  state: 'off' | 'upToDate' | 'behind';
  /** When the cloud last acknowledged a batch */
  lastSentAt: string | null;
  /** Why sending stopped or fails, if it does */
  problem: string | null;
  /** Entries the cloud refused since the server started */
  rejected: number;
  /** Whether retrying would send sooner than waiting */
  canRetry: boolean;
}

/** The uplink's reads and writes. It sees only chained entries. */
export const dbUplinkStore = (db: DbService): UplinkStore => ({
  stream: () =>
    db.cloudUplink.findUnique({
      where: { id: 1 },
      select: { streamId: true, ackedSeq: true },
    }),
  competitionId: async () =>
    (await db.competition.findFirst({ select: { wcaId: true } }))?.wcaId ??
    null,
  entriesAfter: async (seq, take) =>
    (
      await db.changeLogEntry.findMany({
        where: { seq: { gt: seq } },
        orderBy: { seq: 'asc' },
        take,
      })
    ).map((row) => ({ entry: entryJson(row), chain: row.chain })),
  chainAt: async (seq) =>
    (
      await db.changeLogEntry.findFirst({
        where: { seq: { lte: seq } },
        orderBy: { seq: 'desc' },
        select: { chain: true },
      })
    )?.chain ?? null,
  streamStart: async () => {
    // A stream starts with a snapshot no resend asked for
    const [row] = await db.$queryRaw<Array<{ seq: bigint | null }>>`
      SELECT max(seq) AS seq FROM change_log_entry
      WHERE entity = 'snapshot' AND entity_id = 'begin'
        AND data->>'resendId' IS NULL`;
    return row?.seq ? row.seq - 1n : 0n;
  },
  acknowledge: async (streamId, ack, at) => {
    await db.cloudUplink.updateMany({
      where: { id: 1, streamId },
      data: { ackedSeq: ack, lastSentAt: at, lastAckAt: at },
    });
  },
  setError: async (error) => {
    await db.cloudUplink.updateMany({
      where: { id: 1 },
      data: { lastError: error },
    });
  },
  startStream: async () => {
    await startStream(db);
  },
  resend: async (resendId, streamId) =>
    (await resendSnapshot(db, resendId, streamId)).outcome,
});

/**
 * Sends the change log to the FKMTime cloud while the cloud is configured,
 * one request at a time, in the background
 */
@Injectable()
export class UplinkService
  implements OnApplicationBootstrap, OnApplicationShutdown
{
  private readonly logger = new Logger(UplinkService.name);
  private readonly uplink: Uplink;
  private stopped = false;
  private timer: NodeJS.Timeout | null = null;
  private wake: (() => void) | null = null;
  private retryNow = false;
  private running: Promise<void> = Promise.resolve();

  constructor(
    private readonly prisma: DbService,
    private readonly cloudAuth: CloudAuthService,
    private readonly changeLog: ChangeLogService,
  ) {
    this.uplink = new Uplink({
      store: dbUplinkStore(prisma),
      auth: cloudAuth,
      fetch: (input, init) => fetch(input, init),
      now: Date.now,
      log: (message) => this.logger.warn(message),
    });
  }

  onApplicationBootstrap() {
    this.running = this.run();
  }

  async onApplicationShutdown() {
    this.stopped = true;
    this.uplink.abort();
    if (this.timer) clearTimeout(this.timer);
    this.wake?.();
    await this.running;
  }

  private async run() {
    await this.changeLog.started;
    while (!this.stopped) {
      let delay: number;
      try {
        delay = await this.uplink.step();
      } catch (e) {
        this.logger.error(`Cloud uplink failed: ${e}`);
        delay = 5_000;
      }
      if (this.stopped) break;
      if (this.retryNow) {
        // Pressed while a step ran: the step may have stopped it again
        this.retryNow = false;
        this.uplink.retry();
        continue;
      }
      await new Promise<void>((resolve) => {
        this.wake = resolve;
        this.timer = setTimeout(resolve, delay);
      });
      // A retry wakes it early: the timer would keep the process up
      if (this.timer) clearTimeout(this.timer);
      this.timer = null;
      this.wake = null;
    }
  }

  /**
   * Sends now instead of after the backoff or an hour's stop; not when the
   * cloud couldn't read the last batch, which would only go again as it was
   */
  retry() {
    this.uplink.retry();
    if (this.wake) this.wake();
    else this.retryNow = true;
  }

  async status(): Promise<UplinkStatus> {
    if (!this.cloudAuth.isConfigured()) {
      return {
        state: 'off',
        lastSentAt: null,
        problem: null,
        rejected: 0,
        canRetry: false,
      };
    }
    const uplink = await this.prisma.cloudUplink.findUnique({
      where: { id: 1 },
    });
    const last = await this.prisma.changeLogEntry.findFirst({
      orderBy: { seq: 'desc' },
      select: { seq: true },
    });
    const pending = await this.prisma.changeLogPending.findFirst({
      select: { id: true },
    });
    const upToDate =
      !!uplink &&
      !uplink.lastError &&
      !pending &&
      uplink.ackedSeq >= (last?.seq ?? 0n);
    return {
      state: upToDate ? 'upToDate' : 'behind',
      lastSentAt: uplink?.lastAckAt?.toISOString() ?? null,
      problem: uplink?.lastError ?? null,
      rejected: this.uplink.rejected,
      canRetry: this.uplink.canRetry,
    };
  }
}
