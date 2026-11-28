import bcrypt from "bcryptjs";
import { describe, expect, it } from "vitest";

import {
  BCRYPT_ROUNDS,
  DUMMY_PASSWORD_HASH,
  hashPassword,
  needsRehash,
  verifyPassword,
} from "@/lib/password";

describe("password hashing", () => {
  it("hashes at BCRYPT_ROUNDS and verifies", async () => {
    const hash = await hashPassword("Correct-Horse-42");
    expect(bcrypt.getRounds(hash)).toBe(BCRYPT_ROUNDS);
    expect(await verifyPassword("Correct-Horse-42", hash)).toBe(true);
    expect(await verifyPassword("wrong-password", hash)).toBe(false);
  });

  it("keeps the work factor at the OWASP minimum or above", () => {
    expect(BCRYPT_ROUNDS).toBeGreaterThanOrEqual(10);
  });

  it("refuses passwords shorter than the minimum", () => {
    expect(() => hashPassword("short")).toThrow(RangeError);
  });

  it("flags hashes made with another cost for re-hashing", () => {
    expect(needsRehash(bcrypt.hashSync("Correct-Horse-42", 4))).toBe(true);
    expect(needsRehash(bcrypt.hashSync("Correct-Horse-42", BCRYPT_ROUNDS))).toBe(false);
    expect(needsRehash("not-a-hash")).toBe(true);
  });

  it("uses a dummy hash with the same cost, so unknown emails take as long as wrong passwords", async () => {
    expect(bcrypt.getRounds(DUMMY_PASSWORD_HASH)).toBe(BCRYPT_ROUNDS);
    expect(await verifyPassword("anything-at-all", DUMMY_PASSWORD_HASH)).toBe(false);
  });
});
