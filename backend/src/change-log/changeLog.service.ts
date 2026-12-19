import {
  Injectable,
  Logger,
  OnApplicationBootstrap,
  OnApplicationShutdown,
} from '@nestjs/common';

import { DbService } from '../db/db.service';
import { CHAIN_BATCH, chainPending, ensureStream } from './changeLog';

/** How long to wait before trying again to start the log */
const RETRY_MS = 60_000;
/** How often the chainer looks for new entries */
export const CHAIN_POLL_MS = 200;
const CHAIN_RETRY_MS = 5_000;

@Injectable()
export class ChangeLogService
  implements OnApplicationBootstrap, OnApplicationShutdown
{
  private readonly logger = new Logger(ChangeLogService.name);
  private retry: NodeJS.Timeout | null = null;
  private stopped = false;
  private timer: NodeJS.Timeout | null = null;
  private wake: (() => void) | null = null;
  private chaining: Promise<void> = Promise.resolve();
  /** Settles once the first attempt to start the log has finished */
  started: Promise<void> = Promise.resolve();

  constructor(private readonly prisma: DbService) {}

  /**
   * Starts the chainer, which numbers and chains the entries writes leave
   * pending, also those left from before a restart. Then starts the log
   * with a snapshot of everything on the first boot, without holding up the
   * server's start. A failure doesn't stop the server or any write: it is
   * tried again every minute until it succeeds.
   */
  onApplicationBootstrap() {
    this.stopped = false;
    this.chaining = this.chain();
    this.started = this.startLog();
  }

  async onApplicationShutdown() {
    this.stopped = true;
    if (this.retry) clearTimeout(this.retry);
    this.retry = null;
    if (this.timer) clearTimeout(this.timer);
    this.wake?.();
    await this.chaining;
  }

  private async chain() {
    while (!this.stopped) {
      let delay = CHAIN_POLL_MS;
      try {
        if ((await chainPending(this.prisma)) === CHAIN_BATCH) delay = 0;
      } catch (e) {
        this.logger.error(`Could not chain the change log: ${e}`);
        delay = CHAIN_RETRY_MS;
      }
      if (this.stopped) break;
      await new Promise<void>((resolve) => {
        this.wake = resolve;
        this.timer = setTimeout(resolve, delay);
      });
      this.timer = null;
      this.wake = null;
    }
  }

  private async startLog() {
    this.retry = null;
    try {
      await ensureStream(this.prisma);
    } catch (e) {
      this.logger.error(`Could not start the change log: ${e}`);
      if (!this.stopped) {
        this.retry = setTimeout(() => void this.startLog(), RETRY_MS);
      }
    }
  }
}
