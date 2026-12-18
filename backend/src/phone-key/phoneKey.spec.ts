import { createHash, generateKeyPairSync } from 'crypto';

import {
  isPhoneId,
  isValidCompressedP256,
  phoneIdFromPublicKey,
  publicKeyFromCompressed,
} from './phoneKey';

const newCompressedKey = () => {
  const { publicKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const jwk = publicKey.export({ format: 'jwk' });
  const x = Buffer.from(jwk.x as string, 'base64url');
  const y = Buffer.from(jwk.y as string, 'base64url');
  const compressed = Buffer.concat([
    Buffer.from([y[y.length - 1] % 2 === 0 ? 0x02 : 0x03]),
    x,
  ]);
  return { publicKey, jwk, compressed };
};

describe('phoneIdFromPublicKey', () => {
  it('is the first 8 bytes of the SHA-256 with the top bit set', () => {
    const key = Buffer.alloc(33, 7);
    const digest = createHash('sha256').update(key).digest();
    const expected =
      (digest.readBigUInt64BE(0) & ((1n << 63n) - 1n)) | (1n << 63n);

    expect(phoneIdFromPublicKey(key)).toBe(expected.toString());
  });

  it('always gives an id at or above 2^63, in decimal', () => {
    for (let i = 0; i < 20; i++) {
      const id = phoneIdFromPublicKey(newCompressedKey().compressed);
      expect(id).toMatch(/^\d+$/);
      expect(BigInt(id) >= 1n << 63n).toBe(true);
      expect(BigInt(id) < 1n << 64n).toBe(true);
    }
  });
});

describe('isPhoneId', () => {
  it('tells phone ids from card ids', () => {
    expect(isPhoneId('9223372036854775808')).toBe(true);
    expect(isPhoneId('18446744073709551615')).toBe(true);
    expect(isPhoneId('9223372036854775807')).toBe(false);
    expect(isPhoneId('3004425529')).toBe(false);
    expect(isPhoneId('')).toBe(false);
    expect(isPhoneId('-1')).toBe(false);
  });
});

describe('publicKeyFromCompressed', () => {
  it('gives back the key the compressed point came from', () => {
    const { jwk, compressed } = newCompressedKey();

    const decompressed = publicKeyFromCompressed(compressed).export({
      format: 'jwk',
    });

    expect(decompressed).toEqual(jwk);
  });

  it('refuses bytes that are not a compressed point', () => {
    const { compressed } = newCompressedKey();
    const uncompressedPrefix = Buffer.from(compressed);
    uncompressedPrefix[0] = 0x04;

    expect(isValidCompressedP256(compressed)).toBe(true);
    expect(isValidCompressedP256(compressed.subarray(0, 32))).toBe(false);
    expect(isValidCompressedP256(uncompressedPrefix)).toBe(false);
  });

  it('refuses an x that is not on the curve', () => {
    // x = 1 has no y on P-256: 1 - 3 + b is not a square mod p
    const offCurve = Buffer.alloc(33);
    offCurve[0] = 0x02;
    offCurve[32] = 1;

    expect(isValidCompressedP256(offCurve)).toBe(false);
  });
});
