import { describe, expect, it } from "vitest";

import { computeAdjustment, formatChange } from "@/lib/stock-adjustment-rules";
import {
  adjustmentListQuery,
  adjustStockSchema,
  movementListQuery,
  parseAdjustmentListParams,
  parseMovementListParams,
} from "@/lib/validators/stock-adjustment";

/** Stock adjustment rules (UI spec §4.11): the maths behind the preview and the server. */

describe("computeAdjustment", () => {
  it("remove and add change by the quantity", () => {
    expect(computeAdjustment("remove", 3, 10)).toEqual({ ok: true, change: -3, newQuantity: 7 });
    expect(computeAdjustment("add", 4, 10)).toEqual({ ok: true, change: 4, newQuantity: 14 });
    expect(computeAdjustment("remove", 10, 10)).toEqual({ ok: true, change: -10, newQuantity: 0 });
  });

  it("set counted quantity: change = counted − current", () => {
    expect(computeAdjustment("count", 18, 20)).toEqual({ ok: true, change: -2, newQuantity: 18 });
    expect(computeAdjustment("count", 25, 20)).toEqual({ ok: true, change: 5, newQuantity: 25 });
    expect(computeAdjustment("count", 0, 7)).toEqual({ ok: true, change: -7, newQuantity: 0 });
    expect(computeAdjustment("count", 3, 0)).toEqual({ ok: true, change: 3, newQuantity: 3 });
  });

  it("refuses a change of 0", () => {
    expect(computeAdjustment("remove", 0, 5)).toMatchObject({ ok: false, code: "NO_CHANGE" });
    expect(computeAdjustment("add", 0, 5)).toMatchObject({ ok: false, code: "NO_CHANGE" });
    expect(computeAdjustment("count", 5, 5)).toMatchObject({
      ok: false,
      code: "NO_CHANGE",
      message: expect.stringContaining("same as the current stock (5)"),
    });
  });

  it("refuses a result below zero", () => {
    expect(computeAdjustment("remove", 6, 5)).toEqual({
      ok: false,
      code: "BELOW_ZERO",
      message: "Can't remove 6: only 5 in stock",
    });
  });

  it("rejects fractional or negative quantities outright", () => {
    expect(() => computeAdjustment("remove", 1.5, 5)).toThrow(RangeError);
    expect(() => computeAdjustment("add", -1, 5)).toThrow(RangeError);
  });

  it("formats changes with a sign", () => {
    expect(formatChange(3)).toBe("+3");
    expect(formatChange(-2)).toBe("−2");
    expect(formatChange(0)).toBe("0");
  });
});

describe("adjustStockSchema", () => {
  const valid = { productId: "p1", mode: "remove", quantity: " 2 ", reason: "DAMAGED", note: "" };

  it("parses the dialog's text", () => {
    expect(adjustStockSchema.parse(valid)).toEqual({
      productId: "p1",
      mode: "remove",
      quantity: 2,
      reason: "DAMAGED",
      note: null,
    });
  });

  it('needs a note when the reason is "Other"', () => {
    const result = adjustStockSchema.safeParse({ ...valid, reason: "OTHER", note: "  " });
    expect(result.success).toBe(false);
    expect(result.error?.issues[0]).toMatchObject({
      path: ["note"],
      message: 'Add a note when the reason is "Other"',
    });
    expect(adjustStockSchema.safeParse({ ...valid, reason: "OTHER", note: "Rats" }).success).toBe(
      true,
    );
  });

  it.each([
    ["negative", { quantity: "-2" }],
    ["fractional", { quantity: "1.5" }],
    ["blank", { quantity: "" }],
    ["unknown mode", { mode: "set" }],
    ["unknown reason", { reason: "BROKEN" }],
    ["no product", { productId: "" }],
  ])("rejects %s", (_label, override) => {
    expect(adjustStockSchema.safeParse({ ...valid, ...override }).success).toBe(false);
  });
});

describe("list filters", () => {
  const today = { today: "2026-12-01" };
  it("adjustments: keeps valid filters, drops invalid ones", () => {
    expect(
      parseAdjustmentListParams(
        {
          from: "2026-11-01",
          to: "2026-11-30",
          q: " lamp ",
          reason: "THEFT",
          page: "3",
        },
        today,
      ),
    ).toEqual({
      from: "2026-11-01",
      to: "2026-11-30",
      q: "lamp",
      productId: "",
      reason: "THEFT",
      id: "",
      page: 3,
    });
    expect(
      parseAdjustmentListParams({ reason: "BROKEN", productId: "a b", page: "x" }, today),
    ).toMatchObject({ reason: "", productId: "", page: 1 });
    expect(adjustmentListQuery({ reason: "LOST", page: 2 })).toBe("?reason=LOST&page=2");
  });

  it("movements: type filter and query string", () => {
    expect(
      parseMovementListParams({ type: "SALE_VOID", productId: "abc123" }, today),
    ).toMatchObject({
      type: "SALE_VOID",
      productId: "abc123",
    });
    expect(parseMovementListParams({ type: "REFUND" }, today).type).toBe("");
    expect(movementListQuery({ type: "STOCK_IN", q: "fan", page: 1 })).toBe("?q=fan&type=STOCK_IN");
    expect(movementListQuery({})).toBe("");
  });
});
