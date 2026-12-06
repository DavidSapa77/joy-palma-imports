import { randomBytes } from "node:crypto";

import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
const { decryptPassword, encryptPassword, getVaultKey } = await import("@/lib/password-vault");

/** Password vault crypto (Activity 7b): AES-256-GCM, random IV, user id bound in. */

const key = randomBytes(32);
const PASSWORD = "Hq7m-Xc4T-p9Rw";

describe("encryptPassword / decryptPassword", () => {
  it("round-trips, including non-ASCII", () => {
    for (const password of [PASSWORD, "Ama's p@ss — ₵100 ✓", "x".repeat(128)]) {
      const stored = encryptPassword(password, "user-1", key);
      expect(stored).toMatch(/^v1\.[\w-]+\.[\w-]+\.[\w-]+$/);
      expect(stored).not.toContain(password);
      expect(decryptPassword(stored, "user-1", key)).toBe(password);
    }
  });

  it("uses a fresh random IV each time", () => {
    const a = encryptPassword(PASSWORD, "user-1", key);
    const b = encryptPassword(PASSWORD, "user-1", key);
    expect(a).not.toBe(b);
    expect(a.split(".")[1]).not.toBe(b.split(".")[1]);
  });

  it("fails safely (null, no throw) with the wrong key", () => {
    const stored = encryptPassword(PASSWORD, "user-1", key);
    expect(decryptPassword(stored, "user-1", randomBytes(32))).toBeNull();
  });

  it("fails for another user's row (the id is authenticated)", () => {
    const stored = encryptPassword(PASSWORD, "user-1", key);
    expect(decryptPassword(stored, "user-2", key)).toBeNull();
  });

  it("fails for tampered, truncated or malformed values", () => {
    const stored = encryptPassword(PASSWORD, "user-1", key);
    const [v, iv, tag, ct] = stored.split(".") as [string, string, string, string];
    const flip = (s: string) => (s[0] === "A" ? "B" : "A") + s.slice(1);
    for (const bad of [
      [v, iv, tag, flip(ct)].join("."),
      [v, iv, flip(tag), ct].join("."),
      [v, flip(iv), tag, ct].join("."),
      [v, iv, tag.slice(0, 8), ct].join("."), // truncated tag
      ["v2", iv, tag, ct].join("."),
      `${stored}.extra`,
      "",
      "not-a-vault-value",
    ]) {
      expect(decryptPassword(bad, "user-1", key), bad).toBeNull();
    }
  });
});

describe("getVaultKey", () => {
  it("reads 32 bytes of base64 from PASSWORD_VAULT_KEY", () => {
    const raw = randomBytes(32).toString("base64");
    expect(getVaultKey({ PASSWORD_VAULT_KEY: raw })?.equals(Buffer.from(raw, "base64"))).toBe(true);
    expect(getVaultKey({ PASSWORD_VAULT_KEY: ` ${raw}\n` })).not.toBeNull();
  });

  it("is null (feature off) when missing, empty or the wrong length", () => {
    expect(getVaultKey({})).toBeNull();
    expect(getVaultKey({ PASSWORD_VAULT_KEY: "" })).toBeNull();
    expect(getVaultKey({ PASSWORD_VAULT_KEY: randomBytes(16).toString("base64") })).toBeNull();
    expect(getVaultKey({ PASSWORD_VAULT_KEY: "not a key" })).toBeNull();
  });
});
