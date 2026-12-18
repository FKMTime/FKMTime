import { generateKeyPairSync, randomBytes, sign } from 'crypto';

import { NONCE_REUSE_WINDOW_MS, PhoneTapService } from './phone-tap.service';
import { phoneIdFromPublicKey, tapMessage } from './phoneKey';

const compressedKey = () => {
  const { publicKey, privateKey } = generateKeyPairSync('ec', {
    namedCurve: 'P-256',
  });
  const jwk = publicKey.export({ format: 'jwk' });
  const x = Buffer.from(jwk.x as string, 'base64url');
  const y = Buffer.from(jwk.y as string, 'base64url');
  const compressed = Buffer.concat([Buffer.from([0x02 + (y[31] & 1)]), x]);
  return { compressed, privateKey, cardId: phoneIdFromPublicKey(compressed) };
};

const proofFor = (
  phone: ReturnType<typeof compressedKey>,
  espId: number,
  nonce = randomBytes(16),
) => ({
  publicKey: phone.compressed.toString('hex'),
  nonce: nonce.toString('hex'),
  signature: sign('sha256', tapMessage(espId, nonce), {
    key: phone.privateKey,
    dsaEncoding: 'ieee-p1363',
  }).toString('hex'),
});

describe('PhoneTapService', () => {
  const phone = compressedKey();
  let prisma: {
    phoneKey: { findUnique: jest.Mock; update: jest.Mock };
    competition: { findFirst: jest.Mock };
  };
  let service: PhoneTapService;

  beforeEach(() => {
    prisma = {
      phoneKey: {
        findUnique: jest.fn().mockResolvedValue({ id: 'phone-1' }),
        update: jest.fn().mockResolvedValue({}),
      },
      competition: {
        findFirst: jest.fn().mockResolvedValue({ defaultLocale: 'en' }),
      },
    };
    service = new PhoneTapService(prisma as never);
  });

  afterEach(() => jest.useRealTimers());

  it('lets a card tap through untouched', async () => {
    expect(await service.check('123456789', 7, undefined)).toBeNull();
    expect(prisma.phoneKey.findUnique).not.toHaveBeenCalled();
  });

  it('takes a linked phone with a valid proof and records its use', async () => {
    expect(await service.check(phone.cardId, 7, proofFor(phone, 7))).toBeNull();
    expect(prisma.phoneKey.update).toHaveBeenCalledWith({
      where: { id: 'phone-1' },
      data: { lastUsedAt: expect.any(Date) },
    });
  });

  it('refuses a phone id sent without a proof', async () => {
    expect(await service.check(phone.cardId, 7, undefined)).toMatchObject({
      error: true,
      message: 'Phone tap failed, try again',
      errorDetails: { key: 'phoneTapFailed', cardId: phone.cardId },
    });
  });

  it('refuses a proof signed for another station', async () => {
    expect(
      await service.check(phone.cardId, 7, proofFor(phone, 8)),
    ).toMatchObject({ errorDetails: { key: 'phoneTapFailed' } });
  });

  it("refuses a proof whose key isn't the tapped phone id", async () => {
    const other = compressedKey();
    expect(
      await service.check(phone.cardId, 7, proofFor(other, 7)),
    ).toMatchObject({ errorDetails: { key: 'phoneTapFailed' } });
  });

  it('refuses a malformed proof', async () => {
    expect(
      await service.check(phone.cardId, 7, { publicKey: 'zz', nonce: 1 }),
    ).toMatchObject({ errorDetails: { key: 'phoneTapFailed' } });
  });

  it('refuses a nonce the phone used within 10 minutes, then takes it again', async () => {
    jest.useFakeTimers({ now: new Date('2026-05-02T10:00:00Z') });
    const proof = proofFor(phone, 7);

    expect(await service.check(phone.cardId, 7, proof)).toBeNull();
    jest.setSystemTime(Date.now() + NONCE_REUSE_WINDOW_MS - 1000);
    expect(await service.check(phone.cardId, 7, proof)).toMatchObject({
      errorDetails: { key: 'phoneTapFailed' },
    });
    jest.setSystemTime(Date.now() + 2000);
    expect(await service.check(phone.cardId, 7, proof)).toBeNull();
  });

  it('says the phone is not linked when its key is unknown', async () => {
    prisma.phoneKey.findUnique.mockResolvedValue(null);

    expect(
      await service.check(phone.cardId, 7, proofFor(phone, 7)),
    ).toMatchObject({
      status: 404,
      message: 'Phone not linked',
      errorDetails: { key: 'phoneNotLinked', cardId: phone.cardId },
    });
    expect(prisma.phoneKey.update).not.toHaveBeenCalled();
  });

  it('takes the same proof again when the database failed the first time', async () => {
    const proof = proofFor(phone, 7);
    prisma.phoneKey.findUnique.mockRejectedValueOnce(new Error('db down'));

    await expect(service.check(phone.cardId, 7, proof)).rejects.toThrow(
      'db down',
    );
    expect(await service.check(phone.cardId, 7, proof)).toBeNull();
  });

  it('takes only one of two copies of a proof sent at the same time', async () => {
    const proof = proofFor(phone, 7);

    const replies = await Promise.all([
      service.check(phone.cardId, 7, proof),
      service.check(phone.cardId, 7, proof),
    ]);

    expect(replies.filter((reply) => reply === null)).toHaveLength(1);
  });
});
