import { describe, expect, it } from "vitest";

import {
  effectiveLowStockThreshold,
  stockBadgeLabel,
  stockStatus,
  type StockStatus,
} from "@/lib/stock-status";

describe("effectiveLowStockThreshold", () => {
  it("uses the product's own threshold when it has one", () => {
    expect(effectiveLowStockThreshold(10, 5)).toBe(10);
    expect(effectiveLowStockThreshold(0, 5)).toBe(0);
  });
  it("falls back to the business default (Settings) when the product has none", () => {
    expect(effectiveLowStockThreshold(null, 5)).toBe(5);
    expect(effectiveLowStockThreshold(undefined, 3)).toBe(3);
  });
});

describe("stockStatus", () => {
  const cases: [quantity: number, own: number | null, def: number, expected: StockStatus][] = [
    // Business default 5, product has no threshold
    [0, null, 5, "OUT"],
    [1, null, 5, "LOW"],
    [5, null, 5, "LOW"], // at the threshold counts as low
    [6, null, 5, "IN_STOCK"],
    // Product threshold overrides the default (either way)
    [8, 10, 5, "LOW"],
    [10, 10, 5, "LOW"],
    [11, 10, 5, "IN_STOCK"],
    [3, 2, 5, "IN_STOCK"],
    [2, 2, 5, "LOW"],
    // Threshold 0 turns the low warning off, but 0 is still out of stock
    [1, 0, 5, "IN_STOCK"],
    [0, 0, 5, "OUT"],
    [1, null, 0, "IN_STOCK"],
  ];
  it.each(cases)("%i in stock, own threshold %s, default %i → %s", (qty, own, def, expected) => {
    expect(stockStatus(qty, own, def)).toBe(expected);
  });

  it("treats a negative quantity (never expected; CHECK constraint) as out of stock", () => {
    expect(stockStatus(-1, null, 5)).toBe("OUT");
  });
});

describe("stockBadgeLabel", () => {
  it("reads like the UI spec: '12 in stock', '2 left', 'Out of stock'", () => {
    expect(stockBadgeLabel(12, "IN_STOCK")).toBe("12 in stock");
    expect(stockBadgeLabel(1250, "IN_STOCK")).toBe("1,250 in stock");
    expect(stockBadgeLabel(2, "LOW")).toBe("2 left");
    expect(stockBadgeLabel(0, "OUT")).toBe("Out of stock");
  });
});
