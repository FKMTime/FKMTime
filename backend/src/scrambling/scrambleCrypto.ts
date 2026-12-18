import * as CryptoJS from 'crypto-js';

const BLOCK_BYTES = 16;

/** Scrambles are WCA notation: printable ASCII, lines for multi-line puzzles */
const SCRAMBLE_TEXT = /^[\x20-\x7e\t\r\n]+$/;

/**
 * Strips PKCS#7 padding in place, or returns false when it isn't valid.
 * crypto-js's own unpad trusts the last byte blindly, so a wrong password
 * often leaves a few random bytes that pass for text.
 */
const unpad = (data: CryptoJS.lib.WordArray): boolean => {
  const { words, sigBytes } = data;
  const byteAt = (i: number) => (words[i >>> 2] >>> (24 - (i % 4) * 8)) & 0xff;
  if (sigBytes === 0 || sigBytes % BLOCK_BYTES !== 0) return false;
  const padding = byteAt(sigBytes - 1);
  if (padding < 1 || padding > BLOCK_BYTES) return false;
  for (let i = sigBytes - padding; i < sigBytes; i++) {
    if (byteAt(i) !== padding) return false;
  }
  data.sigBytes -= padding;
  return true;
};

/**
 * A scramble as the import encrypted it with the set's password, or null
 * when the password is wrong. AES here carries no integrity check, so a
 * wrong password is told apart by what it decrypts to: valid padding and
 * text that reads as a scramble. Garbage passes both about once in 10^9.
 */
export const decryptScramble = (
  encrypted: string,
  password: string,
): string | null => {
  let data: CryptoJS.lib.WordArray;
  try {
    data = CryptoJS.AES.decrypt(encrypted, password, {
      padding: CryptoJS.pad.NoPadding,
    });
  } catch {
    return null;
  }
  if (!unpad(data)) return null;
  const text = data.toString(CryptoJS.enc.Latin1);
  return SCRAMBLE_TEXT.test(text) && text.includes(' ') ? text : null;
};
