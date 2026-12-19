import {
  Injectable,
  Logger,
  OnApplicationBootstrap,
  OnApplicationShutdown,
} from '@nestjs/common';

import { DbService, runInTransaction } from '../db/db.service';
import { ensureStream } from './changeLog';

/** How long to wait before trying again to start the log */
const RETRY_MS = 60_000;

@Injectable()
export class ChangeLogService
  implements OnApplicationBootstrap, OnApplicationShutdown
{
  private readonly logger = new Logger(ChangeLogService.name);
  private retry: NodeJS.Timeout | null = null;
  /** Settles once the first attempt to start the log has finished */
  started: Promise<void> = Promise.resolve();

  constructor(private readonly prisma: DbService) {}

  /**
   * Starts the log with a snapshot of everything on the first boot, in its
   * own transaction, without holding up the server's start. A failure
   * doesn't stop the server or any write: it is tried again every minute
   * until it succeeds.
   */
  onApplicationBootstrap() {
    this.started = this.startLog();
  }

  onApplicationShutdown() {
    if (this.retry) clearTimeout(this.retry);
    this.retry = null;
  }

  private async startLog() {
    this.retry = null;
    try {
      await runInTransaction(this.prisma, ({ db }) => ensureStream(db), {
        timeout: 120_000,
      });
    } catch (e) {
      this.logger.error(`Could not start the change log: ${e}`);
      this.retry = setTimeout(() => void this.startLog(), RETRY_MS);
    }
  }
}
