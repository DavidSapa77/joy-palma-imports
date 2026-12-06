import { describe, expect, it } from "vitest";

import {
  canSearchReceipts,
  canSeeArchivedProducts,
  escapeLike,
  looksLikeReceiptQuery,
  normalizeSearchQuery,
  receiptNumberFor,
  SEARCH_MAX_LENGTH,
  searchWords,
} from "@/lib/global-search";
import { roleAccess } from "@/lib/permissions";

/** Top-bar search rules (Activity 9, UI spec §4.2). */

describe("normalizeSearchQuery / searchWords", () => {
  it("trims, collapses spaces and caps the length", () => {
    expect(normalizeSearchQuery("  Electric   kettle \n")).toBe("Electric kettle");
    expect(normalizeSearchQuery("x".repeat(500))).toHaveLength(SEARCH_MAX_LENGTH);
    expect(normalizeSearchQuery(undefined)).toBe("");
    expect(normalizeSearchQuery(["kettle"])).toBe("");
  });

  it("splits into lower-case words, at most five", () => {
    expect(searchWords(" Kettle  1.8L ")).toEqual(["kettle", "1.8l"]);
    expect(searchWords("a b c d e f g")).toEqual(["a", "b", "c", "d", "e"]);
    expect(searchWords("   ")).toEqual([]);
  });
});

describe("escapeLike", () => {
  it("makes % _ and \\ literal", () => {
    expect(escapeLike("50%_off\\")).toBe("50\\%\\_off\\\\");
    expect(escapeLike("plain")).toBe("plain");
  });
});

describe("receipts", () => {
  it("only text with a digit searches receipts", () => {
    expect(looksLikeReceiptQuery("R-2026")).toBe(true);
    expect(looksLikeReceiptQuery("0001")).toBe(true);
    expect(looksLikeReceiptQuery("rice")).toBe(false);
    expect(looksLikeReceiptQuery("r")).toBe(false);
  });

  it("short forms mean the six-digit receipt number", () => {
    expect(receiptNumberFor("R-2026-0001")).toBe("R-2026-000001");
    expect(receiptNumberFor("r 2026 15")).toBe("R-2026-000015");
    expect(receiptNumberFor("R20261")).toBe("R-2026-000001");
    expect(receiptNumberFor("R-2026-000123")).toBe("R-2026-000123");
    expect(receiptNumberFor("R-2026-0")).toBeNull();
    expect(receiptNumberFor("kettle 2026")).toBeNull();
    expect(receiptNumberFor("R-2026-1234567")).toBeNull();
  });
});

describe("who sees what", () => {
  it("archived products: Owner, Manager, Viewer — never Sales Staff", () => {
    expect(canSeeArchivedProducts(roleAccess("OWNER"))).toBe(true);
    expect(canSeeArchivedProducts(roleAccess("MANAGER"))).toBe(true);
    expect(canSeeArchivedProducts(roleAccess("VIEWER"))).toBe(true);
    expect(canSeeArchivedProducts(roleAccess("SALES"))).toBe(false);
  });

  it("every role can search receipts (Sales Staff within their own today)", () => {
    for (const role of ["OWNER", "MANAGER", "SALES", "VIEWER"] as const) {
      expect(canSearchReceipts(roleAccess(role)), role).toBe(true);
    }
    expect(canSearchReceipts({ role: "SALES", permissions: ["product.view"] })).toBe(false);
  });
});
