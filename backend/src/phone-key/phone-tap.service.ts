import { Injectable, Logger } from '@nestjs/common';
import { DbService } from 'src/db/db.service';
import { getTranslation } from 'src/translations/translations';

import {
  isPhoneId,
  phoneIdFromPublicKey,
  verifyTapSignature,
} from './phoneKey';

/** A nonce a phone signed is refused for this long after it was used */
export const NONCE_REUSE_WINDOW_MS = 10 * 60_000;

/** What a station sends along with a phone tap, hex-encoded */
export interface PhoneProof {
  /** Compressed P-256 public key, 33 bytes */
  publicKey: string;
  /** 16 bytes the station picked for this tap */
  nonce: string;
  /** ECDSA r and s, 32 bytes each */
  signature: string;
}

export interface PhoneTapRejection {
  message: string;
  shouldResetTime: false;
  status: number;
  error: true;
  errorDetails: { key: string; cardId: string };
}

const hexBytes = (value: unknown, length: number): Buffer | null =>
  typeof value === 'string' &&
  new RegExp(`^[0-9a-f]{${length * 2}}$`, 'i').test(value)
    ? Buffer.from(value, 'hex')
    : null;

/**
 * Checks a tap before it is treated as a card: a phone id is only taken
 * with a valid signature from the phone it belongs to, made for this
 * station, with a nonce that phone hasn't used in the last 10 minutes.
 */
@Injectable()
export class PhoneTapService {
  private readonly logger = new Logger(PhoneTapService.name);
  /** Public key and nonce, to when they may be used again */
  private readonly usedNonces = new Map<string, number>();

  constructor(private readonly prisma: DbService) {}

  /** Null when the tap may go on as a card tap, else the reply to send */
  async check(
    cardId: string,
    espId: number,
    phone: unknown,
  ): Promise<PhoneTapRejection | null> {
    const id = String(cardId);
    if (phone == null) {
      return isPhoneId(id)
        ? this.reject('phoneTapFailed', id, espId, 'no proof for a phone id')
        : null;
    }
    const proof = phone as Partial<PhoneProof>;
    const publicKey = hexBytes(proof.publicKey, 33);
    const nonce = hexBytes(proof.nonce, 16);
    const signature = hexBytes(proof.signature, 64);
    if (!publicKey || !nonce || !signature) {
      return this.reject('phoneTapFailed', id, espId, 'malformed proof');
    }
    if (phoneIdFromPublicKey(publicKey) !== id) {
      return this.reject('phoneTapFailed', id, espId, 'id is not the key');
    }
    if (!verifyTapSignature(publicKey, espId, nonce, signature)) {
      return this.reject('phoneTapFailed', id, espId, 'bad signature');
    }
    if (this.nonceUsed(publicKey, nonce)) {
      return this.reject('phoneTapFailed', id, espId, 'nonce used before');
    }
    const phoneKey = await this.prisma.phoneKey.findUnique({
      where: { publicKey: new Uint8Array(publicKey) },
      select: { id: true },
    });
    if (!phoneKey) {
      return this.reject('phoneNotLinked', id, espId, 'key not linked');
    }
    await this.prisma.phoneKey.update({
      where: { id: phoneKey.id },
      data: { lastUsedAt: new Date() },
    });
    // Used up only once the proof and the key checked out, so a failed
    // lookup can be retried; checked again here because the same proof may
    // have arrived while this one waited for the database
    if (!this.useNonce(publicKey, nonce)) {
      return this.reject('phoneTapFailed', id, espId, 'nonce used before');
    }
    return null;
  }

  private nonceKey(publicKey: Buffer, nonce: Buffer) {
    return `${publicKey.toString('hex')}:${nonce.toString('hex')}`;
  }

  /** True when the phone used this nonce within the window */
  private nonceUsed(publicKey: Buffer, nonce: Buffer) {
    const now = Date.now();
    for (const [key, until] of this.usedNonces) {
      if (until <= now) this.usedNonces.delete(key);
    }
    return this.usedNonces.has(this.nonceKey(publicKey, nonce));
  }

  /** Records the nonce; false when it was recorded within the window */
  private useNonce(publicKey: Buffer, nonce: Buffer) {
    if (this.nonceUsed(publicKey, nonce)) return false;
    this.usedNonces.set(
      this.nonceKey(publicKey, nonce),
      Date.now() + NONCE_REUSE_WINDOW_MS,
    );
    return true;
  }

  private async reject(
    key: 'phoneTapFailed' | 'phoneNotLinked',
    cardId: string,
    espId: number,
    reason: string,
  ): Promise<PhoneTapRejection> {
    this.logger.warn(
      `Phone tap ${cardId} on station ${espId} refused: ${reason}`,
    );
    const competition = await this.prisma.competition.findFirst({
      select: { defaultLocale: true },
    });
    return {
      message: getTranslation(key, competition?.defaultLocale ?? 'en'),
      shouldResetTime: false,
      status: key === 'phoneNotLinked' ? 404 : 401,
      error: true,
      errorDetails: { key, cardId },
    };
  }
}
