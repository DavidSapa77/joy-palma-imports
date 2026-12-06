import "server-only";

import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";

/**
 * Password vault (client decision, Activity 7b): an encrypted copy of each
 * NON-Owner's password, so the Owner can look it up again under Admin → Users
 * → Show password. Sign-in never uses it: that is still the bcrypt hash.
 *
 * - AES-256-GCM, a fresh random 12-byte IV per value, the user's id as
 *   additional authenticated data (a value copied onto another account fails).
 * - Key: PASSWORD_VAULT_KEY, 32 random bytes in base64. Only in the
 *   environment, never in the database or the repo. No key → the feature is
 *   off (nothing is stored, nothing can be shown); everything else works.
 *   Losing or changing the key only means stored copies can't be read any
 *   more: the Owner resets those passwords. Sign-in is unaffected.
 * - Stored as "v1.<iv>.<tag>.<ciphertext>" (base64url parts).
 *
 * The decrypted value is only ever returned by the Show password action
 * (server/users/password-vault.ts); never log it.
 */

const VERSION = "v1";
const IV_BYTES = 12;
const KEY_BYTES = 32;
const TAG_BYTES = 16;

/** The vault key, or null when PASSWORD_VAULT_KEY is unset or not 32 bytes of base64. */
export function getVaultKey(env: Record<string, string | undefined> = process.env): Buffer | null {
  const raw = env.PASSWORD_VAULT_KEY?.trim();
  if (!raw) return null;
  const key = Buffer.from(raw, "base64");
  return key.length === KEY_BYTES ? key : null;
}

export function isVaultEnabled(): boolean {
  return getVaultKey() !== null;
}

export function encryptPassword(password: string, userId: string, key: Buffer): string {
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  cipher.setAAD(Buffer.from(userId, "utf8"));
  const ciphertext = Buffer.concat([cipher.update(password, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return [VERSION, iv, tag, ciphertext]
    .map((p) => (typeof p === "string" ? p : p.toString("base64url")))
    .join(".");
}

/**
 * The password, or null when the value can't be read: wrong key, another
 * user's value, tampered or malformed. Never throws, never says why.
 */
export function decryptPassword(stored: string, userId: string, key: Buffer): string | null {
  try {
    const [version, iv, tag, ciphertext, ...rest] = stored.split(".");
    if (version !== VERSION || !iv || !tag || ciphertext === undefined || rest.length > 0) {
      return null;
    }
    const ivBytes = Buffer.from(iv, "base64url");
    const tagBytes = Buffer.from(tag, "base64url");
    // Full-length IV and tag only (GCM would otherwise accept a truncated tag).
    if (ivBytes.length !== IV_BYTES || tagBytes.length !== TAG_BYTES) return null;
    const decipher = createDecipheriv("aes-256-gcm", key, ivBytes, { authTagLength: TAG_BYTES });
    decipher.setAAD(Buffer.from(userId, "utf8"));
    decipher.setAuthTag(tagBytes);
    return Buffer.concat([
      decipher.update(Buffer.from(ciphertext, "base64url")),
      decipher.final(),
    ]).toString("utf8");
  } catch {
    return null;
  }
}
