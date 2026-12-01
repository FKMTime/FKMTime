import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { Interval } from '@nestjs/schedule';
import { AppGateway, StationIncident } from 'src/app.gateway';
import { DbService } from 'src/db/db.service';

import { AttemptStatus } from '../generated/prisma/client';

/** A write path that doesn't announce itself still shows within this */
const BACKSTOP_INTERVAL_MS = 5000;

/**
 * The stations with an attempt waiting for a delegate, so the staff live
 * solving board keeps their card red until the attempt is resolved, through
 * station packets and page reloads (SPEC-017). Read again whenever the
 * gateway hears attempts may have changed, and on a slow interval for
 * anything else that resolves one.
 */
@Injectable()
export class StationIncidentsService implements OnModuleInit {
  private readonly logger = new Logger(StationIncidentsService.name);
  private refreshing: Promise<void> | null = null;
  private refreshAgain = false;

  constructor(
    private readonly prisma: DbService,
    private readonly appGateway: AppGateway,
  ) {}

  onModuleInit() {
    this.appGateway.onAttemptsChanged(() => void this.refresh());
  }

  @Interval(BACKSTOP_INTERVAL_MS)
  async backstop() {
    await this.refresh();
  }

  /** Re-reads the incidents; a call while one runs reads once more after it */
  async refresh(): Promise<void> {
    if (this.refreshing) {
      this.refreshAgain = true;
      return this.refreshing;
    }
    this.refreshing = (async () => {
      try {
        do {
          this.refreshAgain = false;
          this.appGateway.setStationIncidents(await this.getStationIncidents());
        } while (this.refreshAgain);
      } catch (error) {
        // The interval tries again; live solving goes on without it
        this.logger.warn(`Couldn't read station incidents: ${error}`);
      } finally {
        this.refreshing = null;
      }
    })();
    return this.refreshing;
  }

  /** One entry per station: its most recent unresolved attempt */
  async getStationIncidents(): Promise<StationIncident[]> {
    const attempts = await this.prisma.attempt.findMany({
      where: { status: AttemptStatus.UNRESOLVED, deviceId: { not: null } },
      select: {
        id: true,
        createdAt: true,
        device: { select: { name: true, espId: true } },
      },
      orderBy: { createdAt: 'asc' },
    });
    const byDevice = new Map<string, StationIncident>();
    for (const attempt of attempts) {
      if (!attempt.device) continue;
      byDevice.set(attempt.device.name, {
        espId: attempt.device.espId,
        deviceName: attempt.device.name,
        attemptId: attempt.id,
        createdAt: attempt.createdAt.toISOString(),
      });
    }
    return [...byDevice.values()].sort((a, b) =>
      a.deviceName.localeCompare(b.deviceName, undefined, { numeric: true }),
    );
  }
}
