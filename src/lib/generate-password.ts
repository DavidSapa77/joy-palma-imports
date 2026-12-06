/**
 * Strong passwords for the Owner's "Generate" button (Add user, Reset password;
 * UI spec §4.14). Runs in the browser and on the server (Web Crypto).
 *
 * Format: three groups of four, e.g. "Hq7m-Xc4T-p9Rw" — 12 random characters
 * from a 57-symbol alphabet without look-alikes (0/O, 1/l/I), ≈ 70 bits of
 * entropy, with at least one upper-case letter, lower-case letter and digit.
 * Easy to read out or type on a phone.
 */
const UPPER = "ABCDEFGHJKLMNPQRSTUVWXYZ";
const LOWER = "abcdefghijkmnopqrstuvwxyz";
const DIGITS = "23456789";
const ALPHABET = UPPER + LOWER + DIGITS;

export const GENERATED_PASSWORD_PATTERN = /^[A-Za-z0-9]{4}-[A-Za-z0-9]{4}-[A-Za-z0-9]{4}$/;

/** A uniformly random index below `n` (rejection sampling, no modulo bias). */
function randomIndex(n: number): number {
  const limit = Math.floor(256 / n) * n;
  const byte = new Uint8Array(1);
  for (;;) {
    globalThis.crypto.getRandomValues(byte);
    if (byte[0]! < limit) return byte[0]! % n;
  }
}

export function generatePassword(): string {
  for (;;) {
    const s = Array.from({ length: 12 }, () => ALPHABET[randomIndex(ALPHABET.length)]!).join("");
    if (/[A-Z]/.test(s) && /[a-z]/.test(s) && /[0-9]/.test(s)) {
      return `${s.slice(0, 4)}-${s.slice(4, 8)}-${s.slice(8)}`;
    }
  }
}
