import type { Role } from "@prisma/client";
import { describe, expect, it } from "vitest";

import { MAX_PESEWAS } from "@/lib/money";
import { MoneyCalculationError } from "@/lib/sale-math";
import {
  businessToday,
  canBackdateStockIn,
  DuplicateLineError,
  findDuplicateLines,
  mergeStockInLines,
  resolveReceivedAt,
  stockInTotals,
} from "@/lib/stock-in-rules";
import {
  parseStockInListParams,
  stockInFormSchema,
  stockInListQuery,
} from "@/lib/validators/stock-in";
import { roleAccess } from "@/lib/permissions";

/** Role defaults as access (no per-user overrides); null/undefined stay signed out. */
const acc = (role: Role | null | undefined) => (role ? roleAccess(role) : role);

/** Stock-in rules (UI spec §4.10): totals, duplicate lines, back-dating. */

describe("stockInTotals", () => {
  it("adds up units and quantity × unit cost in pesewas", () => {
    expect(
      stockInTotals([
        { quantity: 10, unitCost: 2_800 },
        { quantity: 3, unitCost: 125_050 },
        { quantity: 1, unitCost: 0 },
      ]),
    ).toEqual({ totalUnits: 14, totalCost: 28_000 + 375_150 });
  });

  it("is zero for no lines", () => {
    expect(stockInTotals([])).toEqual({ totalUnits: 0, totalCost: 0 });
  });

  it("refuses fractions, zero quantities and totals too large to store", () => {
    expect(() => stockInTotals([{ quantity: 1.5, unitCost: 100 }])).toThrow(MoneyCalculationError);
    expect(() => stockInTotals([{ quantity: 0, unitCost: 100 }])).toThrow(MoneyCalculationError);
    expect(() => stockInTotals([{ quantity: 1, unitCost: 10.5 }])).toThrow(MoneyCalculationError);
    expect(() =>
      stockInTotals([
        { quantity: 1, unitCost: MAX_PESEWAS },
        { quantity: 1, unitCost: 1 },
      ]),
    ).toThrow(/too large/);
  });
});

describe("duplicate lines", () => {
  it("finds products on more than one line, ignoring empty lines", () => {
    expect(
      findDuplicateLines([
        { productId: "a", unitCost: 100 },
        { productId: "", unitCost: 100 },
        { productId: "b", unitCost: 100 },
        { productId: "", unitCost: 100 },
        { productId: "a", unitCost: 100 },
        { productId: "b", unitCost: 200 },
      ]),
    ).toEqual([
      { productId: "a", lines: [0, 4], conflictingCost: false },
      { productId: "b", lines: [2, 5], conflictingCost: true },
    ]);
  });

  it("merges lines with the same unit cost into the first one", () => {
    expect(
      mergeStockInLines([
        { productId: "a", quantity: 2, unitCost: 100 },
        { productId: "b", quantity: 1, unitCost: 50 },
        { productId: "a", quantity: 5, unitCost: 100 },
      ]),
    ).toEqual([
      { productId: "a", quantity: 7, unitCost: 100 },
      { productId: "b", quantity: 1, unitCost: 50 },
    ]);
  });

  it("does not change the lines it was given", () => {
    const lines = [
      { productId: "a", quantity: 2, unitCost: 100 },
      { productId: "a", quantity: 3, unitCost: 100 },
    ];
    mergeStockInLines(lines);
    expect(lines[0]!.quantity).toBe(2);
  });

  it("rejects the same product with different unit costs, with a clear message", () => {
    const call = () =>
      mergeStockInLines([
        { productId: "a", quantity: 2, unitCost: 100 },
        { productId: "a", quantity: 3, unitCost: 120 },
      ]);
    expect(call).toThrow(DuplicateLineError);
    expect(call).toThrow("The same product is on lines 1 and 2 with different unit costs.");
  });
});

describe("back-dating", () => {
  const TZ = "Africa/Accra"; // UTC+0
  const now = new Date("2026-11-30T15:20:00Z");

  it("follows the sale back-dating rule: Owner and Manager only", () => {
    expect(canBackdateStockIn(acc("OWNER"))).toBe(true);
    expect(canBackdateStockIn(acc("MANAGER"))).toBe(true);
    expect(canBackdateStockIn(acc("SALES"))).toBe(false);
    expect(canBackdateStockIn(acc("VIEWER"))).toBe(false);
    expect(canBackdateStockIn(acc(null))).toBe(false);
  });

  it("today means now, for everyone", () => {
    for (const role of ["OWNER", "SALES"] as const) {
      expect(resolveReceivedAt(acc(role), "2026-11-30", { now, timeZone: TZ })).toEqual({
        ok: true,
        receivedAt: now,
        backdated: false,
      });
    }
  });

  it("an earlier day is midday business time, Owner/Manager only", () => {
    expect(resolveReceivedAt(acc("MANAGER"), "2026-10-02", { now, timeZone: TZ })).toEqual({
      ok: true,
      receivedAt: new Date("2026-10-02T12:00:00Z"),
      backdated: true,
    });
    expect(
      resolveReceivedAt(acc("OWNER"), "2026-10-02", { now, timeZone: "America/New_York" }),
    ).toMatchObject({ ok: true, receivedAt: new Date("2026-10-02T16:00:00Z") });
    expect(resolveReceivedAt(acc("SALES"), "2026-11-29", { now, timeZone: TZ })).toMatchObject({
      ok: false,
      code: "BACKDATE_FORBIDDEN",
    });
  });

  it("never allows a future date", () => {
    for (const role of ["OWNER", "MANAGER"] as const) {
      expect(resolveReceivedAt(acc(role), "2026-12-01", { now, timeZone: TZ })).toMatchObject({
        ok: false,
        code: "FUTURE_DATE",
        message: "The date can't be in the future",
      });
    }
  });

  it("uses the business calendar day, not UTC", () => {
    // 23:30 UTC on 30 Nov is already 1 Dec in Lagos (UTC+1).
    const late = new Date("2026-11-30T23:30:00Z");
    expect(businessToday(late, "Africa/Lagos")).toBe("2026-12-01");
    expect(
      resolveReceivedAt(acc("OWNER"), "2026-12-01", { now: late, timeZone: "Africa/Lagos" }),
    ).toMatchObject({
      ok: true,
      backdated: false,
    });
  });
});

describe("stockInFormSchema", () => {
  const valid = {
    date: "2026-11-30",
    supplier: "  Guangzhou Trading ",
    note: "",
    updateCostPrice: true,
    lines: [{ productId: "p1", quantity: "12", unitCost: "1,250.50" }],
  };

  it("turns text into whole quantities and pesewas", () => {
    expect(stockInFormSchema.parse(valid)).toEqual({
      date: "2026-11-30",
      supplier: "Guangzhou Trading",
      note: null,
      updateCostPrice: true,
      lines: [{ productId: "p1", quantity: 12, unitCost: 125_050 }],
    });
  });

  it.each([
    ["no product", { productId: "", quantity: "1", unitCost: "1" }, "Choose a product"],
    ["zero quantity", { productId: "p", quantity: "0", unitCost: "1" }, "Enter a whole number"],
    [
      "fractional quantity",
      { productId: "p", quantity: "1.5", unitCost: "1" },
      "Enter a whole number",
    ],
    ["blank cost", { productId: "p", quantity: "1", unitCost: "" }, "Enter the unit cost"],
    ["negative cost", { productId: "p", quantity: "1", unitCost: "-5" }, "Enter the unit cost as"],
  ])("rejects %s", (_label, line, message) => {
    const result = stockInFormSchema.safeParse({ ...valid, lines: [line] });
    expect(result.success).toBe(false);
    expect(result.error?.issues[0]?.message).toContain(message);
  });

  it("needs at least one line and a valid date", () => {
    expect(stockInFormSchema.safeParse({ ...valid, lines: [] }).error?.issues[0]?.message).toBe(
      "Add at least one product",
    );
    expect(stockInFormSchema.safeParse({ ...valid, date: "30/11/2026" }).success).toBe(false);
  });
});

describe("history filters", () => {
  const today = { today: "2026-12-01" };
  it("keeps valid filters and drops invalid ones; a reversed range resets the dates", () => {
    expect(
      parseStockInListParams(
        { from: "2026-11-01", to: "2026-11-30", supplier: " Accra ", page: "2" },
        today,
      ),
    ).toEqual({ from: "2026-11-01", to: "2026-11-30", supplier: "Accra", page: 2 });
    expect(
      parseStockInListParams({ from: "2026-11-30", to: "2026-11-01", supplier: "x" }, today),
    ).toEqual({ from: "", to: "", supplier: "x", page: 1 });
    expect(parseStockInListParams({ from: "yesterday", page: "-1" }, today)).toEqual({
      from: "",
      to: "",
      supplier: "",
      page: 1,
    });
  });

  it("builds the query string without empty values", () => {
    expect(stockInListQuery({ from: "2026-11-01", to: "", supplier: "Accra", page: 1 })).toBe(
      "?from=2026-11-01&supplier=Accra",
    );
    expect(stockInListQuery({ page: 3 })).toBe("?page=3");
    expect(stockInListQuery({})).toBe("");
  });
});
