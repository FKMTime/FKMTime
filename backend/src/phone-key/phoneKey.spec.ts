import { createHash, generateKeyPairSync, sign } from 'crypto';

import {
  isPhoneId,
  isValidCompressedP256,
  personWhereCardId,
  phoneIdFromPublicKey,
  publicKeyFromCompressed,
  tapMessage,
  verifyTapSignature,
} from './phoneKey';

const newCompressedKey = () => {
  const { publicKey, privateKey } = generateKeyPairSync('ec', {
    namedCurve: 'P-256',
  });
  const jwk = publicKey.export({ format: 'jwk' });
  const x = Buffer.from(jwk.x as string, 'base64url');
  const y = Buffer.from(jwk.y as string, 'base64url');
  const compressed = Buffer.concat([
    Buffer.from([y[y.length - 1] % 2 === 0 ? 0x02 : 0x03]),
    x,
  ]);
  return { publicKey, privateKey, jwk, compressed };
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

describe('tapMessage', () => {
  it('is the prefix, the station id big-endian and the nonce', () => {
    const nonce = Buffer.alloc(16, 0xaa);

    expect(tapMessage(0x01020304, nonce).toString('hex')).toBe(
      Buffer.from('FKMTime tap v1').toString('hex') +
        '01020304' +
        'aa'.repeat(16),
    );
  });
});

describe('verifyTapSignature', () => {
  const nonce = Buffer.alloc(16, 5);
  const phone = newCompressedKey();
  const signed = (espId: number, n = nonce) =>
    sign('sha256', tapMessage(espId, n), {
      key: phone.privateKey,
      dsaEncoding: 'ieee-p1363',
    });

  it("accepts the phone's signature of a tap on this station", () => {
    expect(
      verifyTapSignature(phone.compressed, 4242, nonce, signed(4242)),
    ).toBe(true);
  });

  it('refuses a signature made for another station', () => {
    expect(
      verifyTapSignature(phone.compressed, 4242, nonce, signed(4243)),
    ).toBe(false);
  });

  it('refuses a signature of another nonce', () => {
    const other = Buffer.alloc(16, 6);
    expect(
      verifyTapSignature(phone.compressed, 4242, nonce, signed(4242, other)),
    ).toBe(false);
  });

  it("refuses another phone's signature", () => {
    const otherPhone = newCompressedKey();
    expect(
      verifyTapSignature(otherPhone.compressed, 4242, nonce, signed(4242)),
    ).toBe(false);
  });

  it('refuses malformed input instead of throwing', () => {
    expect(
      verifyTapSignature(phone.compressed, 4242, nonce, Buffer.alloc(70)),
    ).toBe(false);
    expect(
      verifyTapSignature(Buffer.alloc(33, 9), 4242, nonce, signed(4242)),
    ).toBe(false);
    expect(verifyTapSignature(phone.compressed, -1, nonce, signed(4242))).toBe(
      false,
    );
  });
});

describe('personWhereCardId', () => {
  it('looks a phone id up through the linked phones', () => {
    const id = phoneIdFromPublicKey(Buffer.alloc(33, 1));
    expect(personWhereCardId(id)).toEqual({
      phoneKeys: { some: { cardId: id } },
    });
  });

  it('looks any other card id up on the person', () => {
    expect(personWhereCardId('123456789')).toEqual({ cardId: '123456789' });
  });
});
