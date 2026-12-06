import { describe, expect, it } from "vitest";

import { generatePassword, GENERATED_PASSWORD_PATTERN } from "@/lib/generate-password";
import { NEW_PASSWORD_MIN_LENGTH } from "@/lib/validators/auth";

describe("generatePassword", () => {
  const samples = Array.from({ length: 500 }, generatePassword);

  it("has the xxxx-xxxx-xxxx shape and passes the new-password rules (≥ 10 chars)", () => {
    for (const p of samples) {
      expect(p).toMatch(GENERATED_PASSWORD_PATTERN);
      expect(p.length).toBeGreaterThanOrEqual(NEW_PASSWORD_MIN_LENGTH);
    }
  });

  it("always mixes upper case, lower case and digits, without look-alike characters", () => {
    for (const p of samples) {
      expect(p).toMatch(/[A-Z]/);
      expect(p).toMatch(/[a-z]/);
      expect(p).toMatch(/[0-9]/);
      expect(p).not.toMatch(/[0O1lI]/);
    }
  });

  it("doesn't repeat", () => {
    expect(new Set(samples).size).toBe(samples.length);
  });
});
