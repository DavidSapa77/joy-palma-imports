import { describe, expect, it } from "vitest";

import { compareRestock, needsRestock, restockList } from "@/lib/restock";

const p = (name: string, quantityInStock: number, lowStockThreshold: number | null = null) => ({
  name,
  quantityInStock,
  lowStockThreshold,
});

describe("needs restock (Stock page)", () => {
  it("out of stock always; low at or below the product's own threshold, else the default", () => {
    expect(needsRestock(p("a", 0), 5)).toBe(true);
    expect(needsRestock(p("a", 0, 0), 5)).toBe(true);
    expect(needsRestock(p("a", 5), 5)).toBe(true);
    expect(needsRestock(p("a", 6), 5)).toBe(false);
    expect(needsRestock(p("a", 8, 10), 5)).toBe(true);
    expect(needsRestock(p("a", 3, 2), 5)).toBe(false);
    // A threshold of 0 turns the low warning off, but "out" still counts.
    expect(needsRestock(p("a", 1, 0), 5)).toBe(false);
  });

  it("lists out-of-stock first, then the fewest units, then A–Z, with each status", () => {
    const list = restockList(
      [
        p("Kettle", 3),
        p("Iron", 20),
        p("Blender", 0),
        p("Fan", 3),
        p("Toaster", 0),
        p("Mixer", 9, 10),
      ],
      5,
    );
    expect(list.map((r) => [r.name, r.stockStatus])).toEqual([
      ["Blender", "OUT"],
      ["Toaster", "OUT"],
      ["Fan", "LOW"],
      ["Kettle", "LOW"],
      ["Mixer", "LOW"],
    ]);
  });

  it("an empty or well-stocked catalogue gives an empty list", () => {
    expect(restockList([], 5)).toEqual([]);
    expect(restockList([p("Iron", 20)], 5)).toEqual([]);
    expect(compareRestock(p("a", 0), p("b", 1))).toBeLessThan(0);
  });
});
