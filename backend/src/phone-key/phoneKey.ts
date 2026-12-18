import { createHash, createPublicKey, ECDH, KeyObject, verify } from 'crypto';

/** A compressed P-256 public key: a 0x02/0x03 prefix and the x coordinate */
export const COMPRESSED_P256_LENGTH = 33;

/** Phone ids have the top bit of 64 set; card ids never reach it */
const PHONE_ID_FLAG = 1n << 63n;

/**
 * The id a phone is known by wherever a card id goes: the first 8 bytes of
 * SHA-256(public key), big-endian, with the top bit set. Written in decimal,
 * as card ids are.
 */
export const phoneIdFromPublicKey = (publicKey: Uint8Array): string => {
  const digest = createHash('sha256').update(publicKey).digest();
  return (digest.readBigUInt64BE(0) | PHONE_ID_FLAG).toString();
};

/** Whether a decimal card id is in the range phone ids use */
export const isPhoneId = (cardId: string): boolean => {
  if (!/^\d+$/.test(cardId)) return false;
  return BigInt(cardId) >= PHONE_ID_FLAG;
};

/**
 * The public key a compressed P-256 point stands for. Throws when the bytes
 * are not a point on the curve.
 */
export const publicKeyFromCompressed = (compressed: Uint8Array): KeyObject => {
  if (
    compressed.length !== COMPRESSED_P256_LENGTH ||
    (compressed[0] !== 0x02 && compressed[0] !== 0x03)
  ) {
    throw new Error('Not a compressed P-256 public key');
  }
  const uncompressed = ECDH.convertKey(
    Buffer.from(compressed),
    'prime256v1',
    undefined,
    undefined,
    'uncompressed',
  ) as Buffer;
  return createPublicKey({
    key: {
      kty: 'EC',
      crv: 'P-256',
      x: uncompressed.subarray(1, 33).toString('base64url'),
      y: uncompressed.subarray(33, 65).toString('base64url'),
    },
    format: 'jwk',
  });
};

export const isValidCompressedP256 = (compressed: Uint8Array): boolean => {
  try {
    publicKeyFromCompressed(compressed);
    return true;
  } catch {
    return false;
  }
};

/** Finds the person a card id belongs to, a phone's included */
export const personWhereCardId = (cardId: string) =>
  isPhoneId(cardId) ? { phoneKeys: { some: { cardId } } } : { cardId };

/** What a phone signs for a tap: this, then the station id and the nonce */
export const TAP_MESSAGE_PREFIX = 'FKMTime tap v1';
export const TAP_NONCE_LENGTH = 16;
/** r and s, 32 bytes each */
export const TAP_SIGNATURE_LENGTH = 64;

/** The bytes a phone signs when tapped on the station with this ESP id */
export const tapMessage = (espId: number, nonce: Uint8Array): Buffer => {
  const stationId = Buffer.alloc(4);
  stationId.writeUInt32BE(espId >>> 0);
  return Buffer.concat([
    Buffer.from(TAP_MESSAGE_PREFIX, 'ascii'),
    stationId,
    Buffer.from(nonce),
  ]);
};

/**
 * Whether the signature is the phone's ECDSA P-256 / SHA-256 signature of a
 * tap on this station with this nonce. False for anything malformed.
 */
export const verifyTapSignature = (
  publicKey: Uint8Array,
  espId: number,
  nonce: Uint8Array,
  signature: Uint8Array,
): boolean => {
  if (
    nonce.length !== TAP_NONCE_LENGTH ||
    signature.length !== TAP_SIGNATURE_LENGTH ||
    !Number.isInteger(espId) ||
    espId < 0 ||
    espId > 0xffffffff
  ) {
    return false;
  }
  try {
    return verify(
      'sha256',
      tapMessage(espId, nonce),
      { key: publicKeyFromCompressed(publicKey), dsaEncoding: 'ieee-p1363' },
      signature,
    );
  } catch {
    return false;
  }
};
