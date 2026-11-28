import bcrypt from "bcryptjs";

/**
 * bcrypt work factor. bcryptjs is pure JavaScript, so it is 2–4× slower than
 * native bcrypt: on the dev machine cost 12 took 500–1,100 ms per check (most
 * of every sign-in), cost 10 takes ≈ 130 ms. 10 is the OWASP minimum for
 * bcrypt; online guessing is limited separately by the login rate limit
 * (5 failures / 15 min per email + IP). Hashes made with another cost still
 * verify (the cost is stored in the hash) and are re-hashed at this cost on
 * the next successful sign-in (see needsRehash).
 */
export const BCRYPT_ROUNDS = 10;

export const MIN_PASSWORD_LENGTH = 8;

export function hashPassword(plain: string): Promise<string> {
  if (plain.length < MIN_PASSWORD_LENGTH) {
    throw new RangeError(`Password must be at least ${MIN_PASSWORD_LENGTH} characters`);
  }
  return bcrypt.hash(plain, BCRYPT_ROUNDS);
}

export function verifyPassword(plain: string, hash: string): Promise<boolean> {
  return bcrypt.compare(plain, hash);
}

/** True when a stored hash was made with a different cost than BCRYPT_ROUNDS. */
export function needsRehash(hash: string): boolean {
  try {
    return bcrypt.getRounds(hash) !== BCRYPT_ROUNDS;
  } catch {
    return true; // not a bcrypt hash we can read
  }
}

/**
 * A bcrypt hash (cost BCRYPT_ROUNDS) of a random string nobody knows. Checked
 * for unknown emails so the response takes as long as a wrong password and
 * never hints whether the account exists. A constant, so the first unknown
 * email doesn't pay for an extra hash. tests/unit/password.test.ts keeps its
 * cost in step with BCRYPT_ROUNDS.
 */
export const DUMMY_PASSWORD_HASH =
  "$2b$10$qLHdTFUCg0Y6/3ktok2/0eC98GXJtGOuIcAqXEyX5lZZzaQV.oUwC";
