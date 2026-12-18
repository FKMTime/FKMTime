import { Injectable, Logger, OnApplicationBootstrap } from '@nestjs/common';

import { DbService, runInTransaction } from '../db/db.service';
import { ensureStream } from './changeLog';

@Injectable()
export class ChangeLogService implements OnApplicationBootstrap {
  private readonly logger = new Logger(ChangeLogService.name);

  constructor(private readonly prisma: DbService) {}

  /**
   * Starts the log with a snapshot of everything on the first boot. A failure
   * doesn't stop the server: the next write that logs a change starts it.
   */
  async onApplicationBootstrap() {
    try {
      await runInTransaction(this.prisma, ({ db }) => ensureStream(db), {
        timeout: 120_000,
      });
    } catch (e) {
      this.logger.error(`Could not start the change log: ${e}`);
    }
  }
}
