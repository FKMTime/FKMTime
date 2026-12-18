import {
  forwardRef,
  HttpException,
  HttpStatus,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { Interval } from '@nestjs/schedule';
import { CloudAuthService } from 'src/cloud/cloud-auth.service';
import { DbService } from 'src/db/db.service';
import { PersonService } from 'src/person/person.service';

import { isValidCompressedP256, phoneIdFromPublicKey } from './phoneKey';

/** How long one request to the cloud may take */
const CLOUD_TIMEOUT_MS = 15_000;
export const PHONE_KEYS_REFRESH_INTERVAL_MS = 15 * 60_000;
/** Keys fetched from the cloud; others are left alone by a fetch */
export const CLOUD_SOURCE = 'cloud';
/** Phones the station tester plays */
export const TESTER_SOURCE = 'tester';

/** One key as the cloud lists it */
export interface CloudPhoneKey {
  wcaUserId: number;
  phoneId: string;
  /** Compressed P-256 public key, base64url without padding */
  publicKey: string;
  createdAt: string;
}

export interface PhoneKeysRefreshSummary {
  added: number;
  removed: number;
  total: number;
}

interface ValidKey {
  personId: string;
  cardId: string;
  publicKey: Buffer;
  createdAt: Date;
}

const hex = (bytes: Uint8Array) => Buffer.from(bytes).toString('hex');

/**
 * Keeps the phones people tap on stations in line with the FKMTime cloud.
 * Fetched after every sync with the WCA, every 15 minutes and on request.
 * A failed fetch keeps the phones stored before, so taps work offline.
 */
@Injectable()
export class PhoneKeyService {
  private readonly logger = new Logger(PhoneKeyService.name);
  /** The last list the cloud sent and its ETag, for If-None-Match */
  private lastKeys: CloudPhoneKey[] | null = null;
  private etag: string | null = null;
  private fetchedAt: Date | null = null;
  /** Refreshes run one after another, so two never race on the table */
  private queue: Promise<unknown> = Promise.resolve();

  constructor(
    private readonly prisma: DbService,
    private readonly cloudAuth: CloudAuthService,
    @Inject(forwardRef(() => PersonService))
    private readonly personService: PersonService,
  ) {}

  status() {
    return {
      configured: this.cloudAuth.isConfigured(),
      fetchedAt: this.fetchedAt?.toISOString() ?? null,
    };
  }

  /**
   * Fetches the phones and replaces the stored cloud ones. A failed fetch
   * keeps them and throws, so the person who asked hears it.
   */
  async refresh(): Promise<PhoneKeysRefreshSummary> {
    if (!this.cloudAuth.isConfigured()) {
      throw new HttpException(
        'This server is not connected to the FKMTime cloud',
        HttpStatus.CONFLICT,
      );
    }
    const run = this.queue
      .catch(() => undefined)
      .then(() => this.fetchAndStore());
    this.queue = run;
    return run;
  }

  /** For refreshes nobody waits on: after a sync and the periodic one */
  async refreshQuietly() {
    if (!this.cloudAuth.isConfigured()) return;
    try {
      await this.refresh();
    } catch {
      // Logged in fetchAndStore; the stored phones stay
    }
  }

  @Interval(PHONE_KEYS_REFRESH_INTERVAL_MS)
  async refreshPeriodically() {
    if (!this.cloudAuth.isConfigured()) return;
    if (!(await this.prisma.competition.findFirst({ select: { id: true } })))
      return;
    await this.refreshQuietly();
  }

  private async fetchAndStore() {
    let keys: CloudPhoneKey[];
    try {
      keys = await this.fetchKeys();
    } catch (error) {
      this.logger.warn(`Couldn't fetch phones from the cloud: ${error}`);
      throw new HttpException(
        "Couldn't reach the FKMTime cloud. The phones fetched before are kept.",
        HttpStatus.BAD_GATEWAY,
      );
    }
    let summary: Awaited<ReturnType<PhoneKeyService['store']>>;
    try {
      summary = await this.store(keys);
    } catch (error) {
      this.logger.error(`Couldn't save phones from the cloud: ${error}`);
      throw new HttpException(
        "Couldn't save the phones from the FKMTime cloud. The phones saved before are kept.",
        HttpStatus.INTERNAL_SERVER_ERROR,
      );
    }
    this.fetchedAt = new Date();
    return summary;
  }

  /** The cloud's list; the last one again when it answers 304 */
  private async fetchKeys(): Promise<CloudPhoneKey[]> {
    let response = await this.request();
    if (response.status === 401) {
      // The token was revoked or expired early: one new one
      this.cloudAuth.invalidateToken();
      response = await this.request();
    }
    if (response.status === 304 && this.lastKeys) return this.lastKeys;
    if (!response.ok) throw new Error(`status ${response.status}`);
    const body = (await response.json()) as { keys?: unknown };
    if (!Array.isArray(body?.keys)) throw new Error('no keys in the response');
    this.lastKeys = body.keys as CloudPhoneKey[];
    this.etag = response.headers.get('etag');
    return this.lastKeys;
  }

  private async request() {
    const headers: Record<string, string> = {
      Authorization: `Bearer ${await this.cloudAuth.getToken()}`,
      Accept: 'application/json',
    };
    // Without the list kept in memory a 304 would leave nothing to store
    if (this.etag && this.lastKeys) headers['If-None-Match'] = this.etag;
    return fetch(`${this.cloudAuth.origin()}/api/venue/v1/phone-keys`, {
      headers,
      signal: AbortSignal.timeout(CLOUD_TIMEOUT_MS),
    });
  }

  /**
   * Replaces the stored cloud phones with `keys` in one transaction. Keys
   * whose phone id doesn't match their public key, that aren't a valid
   * P-256 point, or whose person isn't here are skipped.
   */
  async store(keys: CloudPhoneKey[]): Promise<PhoneKeysRefreshSummary> {
    const wcaUserIds = [
      ...new Set(
        keys
          .map((key) => key?.wcaUserId)
          .filter((id): id is number => Number.isInteger(id)),
      ),
    ];
    const persons = await this.prisma.person.findMany({
      where: { wcaUserId: { in: wcaUserIds } },
      select: { id: true, wcaUserId: true },
    });
    const personIdByWcaUserId = new Map(
      persons.map((person) => [person.wcaUserId, person.id]),
    );

    const valid = new Map<string, ValidKey>();
    for (const key of keys) {
      const parsed = this.validate(key, personIdByWcaUserId);
      if (parsed) valid.set(hex(parsed.publicKey), parsed);
    }

    const summary = await this.prisma.$transaction(async (tx) => {
      const stored = await tx.phoneKey.findMany();
      const storedCloud = new Map(
        stored
          .filter((row) => row.source === CLOUD_SOURCE)
          .map((row) => [hex(row.publicKey), row]),
      );
      const otherSources = new Set(
        stored
          .filter((row) => row.source !== CLOUD_SOURCE)
          .map((row) => hex(row.publicKey)),
      );
      const toRemove = [...storedCloud.entries()]
        .filter(([publicKey]) => !valid.has(publicKey))
        .map(([, row]) => row.id);
      await tx.phoneKey.deleteMany({ where: { id: { in: toRemove } } });

      let added = 0;
      for (const [publicKey, key] of valid) {
        if (otherSources.has(publicKey)) {
          this.logger.warn(
            `Skipped phone ${key.cardId}: it is already linked here`,
          );
          continue;
        }
        const existing = storedCloud.get(publicKey);
        if (existing) {
          if (existing.personId !== key.personId) {
            await tx.phoneKey.update({
              where: { id: existing.id },
              data: { personId: key.personId },
            });
          }
          continue;
        }
        await tx.phoneKey.create({
          data: {
            personId: key.personId,
            cardId: key.cardId,
            publicKey: new Uint8Array(key.publicKey),
            source: CLOUD_SOURCE,
            createdAt: key.createdAt,
          },
        });
        added++;
      }
      const total = await tx.phoneKey.count({
        where: { source: CLOUD_SOURCE },
      });
      return { added, removed: toRemove.length, total };
    });
    // Station lookups of phone ids go through the card cache
    this.personService.invalidateCardCache();
    if (summary.added || summary.removed) {
      this.logger.log(
        `Phones from the cloud: ${summary.added} added, ${summary.removed} removed, ${summary.total} in all`,
      );
    }
    return summary;
  }

  /**
   * Links a phone the station tester plays to a person, so its taps can be
   * tried without a real phone. Returns the phone id it taps with.
   */
  async linkTesterPhone(personId: string, publicKeyHex: string) {
    const publicKey = /^[0-9a-f]{66}$/i.test(publicKeyHex)
      ? Buffer.from(publicKeyHex, 'hex')
      : null;
    if (!publicKey || !isValidCompressedP256(publicKey)) {
      throw new HttpException(
        'Not a compressed P-256 public key',
        HttpStatus.BAD_REQUEST,
      );
    }
    const person = await this.prisma.person.findUnique({
      where: { id: personId },
      select: { id: true },
    });
    if (!person) throw new NotFoundException('Person not found');
    const cardId = phoneIdFromPublicKey(publicKey);
    await this.prisma.phoneKey.upsert({
      where: { publicKey: new Uint8Array(publicKey) },
      create: {
        personId,
        cardId,
        publicKey: new Uint8Array(publicKey),
        source: TESTER_SOURCE,
      },
      update: { personId },
    });
    this.personService.invalidateCardCache();
    return { cardId };
  }

  private validate(
    key: CloudPhoneKey,
    personIdByWcaUserId: Map<number | null, string>,
  ): ValidKey | null {
    if (
      !key ||
      !Number.isInteger(key.wcaUserId) ||
      typeof key.publicKey !== 'string' ||
      typeof key.phoneId !== 'string'
    ) {
      this.logger.warn('Skipped a phone the cloud listed without its details');
      return null;
    }
    const publicKey = Buffer.from(key.publicKey, 'base64url');
    if (!isValidCompressedP256(publicKey)) {
      this.logger.warn(
        `Skipped phone ${key.phoneId}: its key is not a valid P-256 public key`,
      );
      return null;
    }
    const cardId = phoneIdFromPublicKey(publicKey);
    if (cardId !== key.phoneId) {
      this.logger.warn(
        `Skipped phone ${key.phoneId}: its key gives phone id ${cardId}`,
      );
      return null;
    }
    const personId = personIdByWcaUserId.get(key.wcaUserId);
    if (!personId) {
      // Not registered here, or not accepted
      return null;
    }
    const createdAt = new Date(key.createdAt);
    return {
      personId,
      cardId,
      publicKey,
      createdAt: Number.isNaN(createdAt.getTime()) ? new Date() : createdAt,
    };
  }
}
