import { describe, expect, it } from "vitest";

import { formatPhone } from "@/lib/phone";
import {
  createUserSchema,
  phoneSchema,
  resetPasswordSchema,
  suggestEmail,
} from "@/lib/validators/users";
import { needsPasswordChange } from "@/server/auth/authenticate";

/** Owner-managed accounts (Activity 7): login-name suggestion, phone numbers, passwords. */

describe("suggestEmail", () => {
  it.each([
    ["Ama Mensah", "ama.joypalmaimports@gmail.com"],
    ["  kofi  ", "kofi.joypalmaimports@gmail.com"],
    ["ABENA Owusu-Ansah", "abena.joypalmaimports@gmail.com"],
    ["Abená", "abena.joypalmaimports@gmail.com"],
    ["Mary-Jane O'Neil", "maryjane.joypalmaimports@gmail.com"],
    ["Kwame2 Boateng", "kwame.joypalmaimports@gmail.com"],
  ])("%s → %s", (name, expected) => {
    expect(suggestEmail(name)).toBe(expected);
  });

  it("is empty when the first name has no letters", () => {
    expect(suggestEmail("")).toBe("");
    expect(suggestEmail("   ")).toBe("");
    expect(suggestEmail("123 Ama")).toBe("");
  });

  it("is a valid email for the Add user form", () => {
    const parsed = createUserSchema.safeParse({
      name: "Ama Mensah",
      email: suggestEmail("Ama Mensah"),
      role: "SALES",
      password: "Long-enough-1",
    });
    expect(parsed.success).toBe(true);
  });
});

describe("phone numbers (Ghana)", () => {
  it.each([
    ["0241234567", "0241234567"],
    ["024 123 4567", "0241234567"],
    ["020-123-4567", "0201234567"],
    ["+233241234567", "+233241234567"],
    ["+233 24 123 4567", "+233241234567"],
    ["", null],
    ["   ", null],
  ])("accepts %j → %j", (input, stored) => {
    expect(phoneSchema.parse(input)).toBe(stored);
  });

  it.each(["12345", "024123456", "02412345678", "+2330241234567", "+44 20 7946 0958", "call me"])(
    "refuses %j",
    (input) => {
      const parsed = phoneSchema.safeParse(input);
      expect(parsed.success).toBe(false);
      expect(parsed.error?.issues[0]?.message).toMatch(/Ghana number/);
    },
  );

  it("is optional on Add user", () => {
    const parsed = createUserSchema.parse({
      name: "Ama",
      email: "ama.joypalmaimports@gmail.com",
      role: "SALES",
      password: "Long-enough-1",
    });
    expect(parsed.phone).toBeNull();
  });

  it("is shown in readable groups", () => {
    expect(formatPhone("0241234567")).toBe("024 123 4567");
    expect(formatPhone("+233241234567")).toBe("+233 24 123 4567");
    expect(formatPhone("12345")).toBe("12345");
  });
});

describe("passwords the Owner sets", () => {
  it("need at least 10 characters (Add user and Reset password)", () => {
    const base = { name: "Ama", email: "ama.joypalmaimports@gmail.com", role: "SALES" };
    expect(createUserSchema.safeParse({ ...base, password: "123456789" }).success).toBe(false);
    expect(createUserSchema.safeParse({ ...base, password: "1234567890" }).success).toBe(true);
    expect(createUserSchema.safeParse(base).success).toBe(false);
    expect(resetPasswordSchema.safeParse({ userId: "u1", password: "short" }).success).toBe(false);
    expect(resetPasswordSchema.safeParse({ userId: "u1", password: "Long-enough-1" }).success).toBe(
      true,
    );
  });

  it("only the Owner is ever asked to choose a new password", () => {
    expect(needsPasswordChange({ role: "OWNER", mustChangePassword: true })).toBe(true);
    expect(needsPasswordChange({ role: "OWNER", mustChangePassword: false })).toBe(false);
    for (const role of ["MANAGER", "SALES", "VIEWER"] as const) {
      expect(needsPasswordChange({ role, mustChangePassword: true })).toBe(false);
    }
  });
});
