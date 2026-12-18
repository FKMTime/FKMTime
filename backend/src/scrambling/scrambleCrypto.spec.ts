import * as CryptoJS from 'crypto-js';

import { decryptScramble } from './scrambleCrypto';

describe('decryptScramble', () => {
  // "R U F2 L D2" encrypted with "right-password"; fixed, because the salt
  // makes every encryption different
  const encrypted = 'U2FsdGVkX18/TGGC2YyMZkTZ1gPWaU8a0/KkZBGLTXQ=';

  it('decrypts with the right password', () => {
    expect(decryptScramble(encrypted, 'right-password')).toBe('R U F2 L D2');
  });

  it('decrypts scrambles longer than a block and over several lines', () => {
    const scramble =
      "R U2 F' Rw2 Uw L D2 B' Fw2 R2 U' F2 L'\nRw Uw2 D B2 L2 F R'";
    const stored = CryptoJS.AES.encrypt(scramble, 'right-password').toString();

    expect(decryptScramble(stored, 'right-password')).toBe(scramble);
  });

  it('rejects wrong passwords that decrypt to a few bytes with a space', () => {
    // These used to pass: crypto-js strips padding without checking it,
    // leaving short garbage like " z" that contains a space
    for (const password of ['wrong-2399', 'wrong-24345', 'wrong-59709']) {
      expect(decryptScramble(encrypted, password)).toBeNull();
    }
  });

  it('rejects any wrong password', () => {
    for (let attempt = 1; attempt <= 20000; attempt++) {
      expect(decryptScramble(encrypted, `wrong-${attempt}`)).toBeNull();
    }
  });

  it('rejects something that is not an encrypted scramble', () => {
    expect(decryptScramble('not encrypted', 'right-password')).toBeNull();
  });
});
