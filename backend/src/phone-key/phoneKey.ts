import { createHash, createPublicKey, ECDH, KeyObject } from 'crypto';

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
