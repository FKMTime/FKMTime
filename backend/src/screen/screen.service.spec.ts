import { ConflictException, NotFoundException } from '@nestjs/common';
import { DbService } from 'src/db/db.service';

import {
  PAIRING_CODE_MS,
  sanitizeStatus,
  ScreenService,
} from './screen.service';

describe('ScreenService pairing codes', () => {
  const service = (competition: { id: string } | null = { id: 'c1' }) =>
    new ScreenService({
      competition: { findFirst: async () => competition },
    } as unknown as DbService);

  it('gives each waiting screen its own code from letters nobody mixes up', () => {
    const screens = service();
    const codes = new Set(
      Array.from({ length: 50 }, (_, i) => screens.requestCode(`s${i}`).code),
    );
    expect(codes.size).toBe(50);
    for (const code of codes) expect(code).toMatch(/^[A-HJ-NP-Z2-9]{4}$/);
  });

  it('replaces the code of a screen that asks again', () => {
    const screens = service();
    const first = screens.requestCode('s1');
    const second = screens.requestCode('s1');
    expect(screens.waiting().map((w) => w.code)).toEqual([second.code]);
    expect(first.code).not.toBe(second.code);
  });

  it('forgets a code after 10 minutes', async () => {
    const screens = service();
    const now = Date.now();
    const { code } = screens.requestCode('s1', now);
    expect(screens.waiting(now + PAIRING_CODE_MS - 1)).toHaveLength(1);
    expect(screens.waiting(now + PAIRING_CODE_MS)).toEqual([]);
    await expect(
      screens.add({ code, name: 'Stage' }, now + PAIRING_CODE_MS),
    ).rejects.toThrow(NotFoundException);
  });

  it('adds no screen before the competition is imported', async () => {
    const screens = service(null);
    const { code } = screens.requestCode('s1');
    await expect(screens.add({ code, name: 'Stage' })).rejects.toThrow(
      ConflictException,
    );
    // The code still works once the import is done
    expect(screens.waiting().map((w) => w.code)).toEqual([code]);
  });

  it('forgets the code of a screen that went away', async () => {
    const screens = service();
    screens.requestCode('s1');
    expect(await screens.dropSocket('s1')).toBe(true);
    expect(screens.waiting()).toEqual([]);
    expect(await screens.dropSocket('s1')).toBe(false);
  });
});

describe('sanitizeStatus', () => {
  it('keeps what the panel shows and drops the rest', () => {
    expect(
      sanitizeStatus({
        showing: { kind: 'message', text: 'Lunch', html: '<b>' },
        soundAllowed: true,
        size: '1920x1080',
        extra: 1,
      }),
    ).toEqual({
      showing: {
        kind: 'message',
        text: 'Lunch',
        roundId: undefined,
        subtitle: undefined,
      },
      soundAllowed: true,
      size: '1920x1080',
    });
  });

  it('ignores a kind it does not know and garbage', () => {
    expect(sanitizeStatus({ showing: { kind: 'video' } }).showing).toBeNull();
    expect(sanitizeStatus('nonsense')).toEqual({
      showing: null,
      soundAllowed: false,
      size: null,
    });
  });
});
