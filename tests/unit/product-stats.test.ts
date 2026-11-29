import { describe, expect, it } from "vitest";

import {
  daysOfStockLeft,
  formatMonth,
  lastMonthKeys,
  lastMonthsRange,
  monthlyUnits,
} from "@/lib/product-stats";

const ACCRA = "Africa/Accra"; // UTC+0 all year, no daylight saving
const at = (iso: string) => new Date(iso);

describe("daysOfStockLeft", () => {
  it("is stock ÷ average daily sales over 30 days, rounded down", () => {
    expect(daysOfStockLeft(17, 3)).toBe(170); // 17 ÷ (3/30)
    expect(daysOfStockLeft(10, 30)).toBe(10); // one a day
    expect(daysOfStockLeft(10, 7)).toBe(42); // 42.86 → 42
    expect(daysOfStockLeft(1, 60)).toBe(0); // half a day left
  });

  it("is null without sales and 0 when out of stock", () => {
    expect(daysOfStockLeft(25, 0)).toBeNull();
    expect(daysOfStockLeft(0, 0)).toBeNull();
    expect(daysOfStockLeft(0, 12)).toBe(0);
  });

  it("supports another window length", () => {
    expect(daysOfStockLeft(14, 7, 7)).toBe(14);
  });
});

describe("lastMonthKeys / lastMonthsRange", () => {
  it("lists the current month and the 11 before it, across the year boundary", () => {
    expect(lastMonthKeys(at("2026-03-15T12:00:00Z"), ACCRA)).toEqual([
      "2025-04",
      "2025-05",
      "2025-06",
      "2025-07",
      "2025-08",
      "2025-09",
      "2025-10",
      "2025-11",
      "2025-12",
      "2026-01",
      "2026-02",
      "2026-03",
    ]);
  });

  it("covers whole calendar months in the business time zone", () => {
    expect(lastMonthsRange(at("2026-11-29T10:00:00Z"), ACCRA)).toEqual({
      start: at("2025-12-01T00:00:00Z"),
      end: at("2026-12-01T00:00:00Z"),
    });
    // Lagos is UTC+1: its months start an hour earlier in UTC.
    expect(lastMonthsRange(at("2026-11-29T10:00:00Z"), "Africa/Lagos")).toEqual({
      start: at("2025-11-30T23:00:00Z"),
      end: at("2026-11-30T23:00:00Z"),
    });
  });

  it("uses the business date of `now`, not the UTC date", () => {
    // 23:30 UTC on 31 Oct is already 1 Nov in Lagos.
    expect(lastMonthKeys(at("2026-10-31T23:30:00Z"), "Africa/Lagos").at(-1)).toBe("2026-11");
    expect(lastMonthKeys(at("2026-10-31T23:30:00Z"), ACCRA).at(-1)).toBe("2026-10");
  });
});

describe("monthlyUnits", () => {
  const now = at("2026-11-29T10:00:00Z");

  it("adds up units per month, with empty months as 0, oldest first", () => {
    const result = monthlyUnits(
      [
        { soldAt: at("2026-11-02T09:00:00Z"), quantity: 3 },
        { soldAt: at("2026-11-20T09:00:00Z"), quantity: 2 },
        { soldAt: at("2026-09-10T09:00:00Z"), quantity: 4 },
        { soldAt: at("2025-12-01T00:00:00Z"), quantity: 1 }, // first instant of the first month
      ],
      now,
      ACCRA,
    );
    expect(result).toHaveLength(12);
    expect(result[0]).toEqual({ month: "2025-12", units: 1 });
    expect(result.at(-1)).toEqual({ month: "2026-11", units: 5 });
    expect(result.find((m) => m.month === "2026-09")?.units).toBe(4);
    expect(result.find((m) => m.month === "2026-10")?.units).toBe(0);
    expect(result.reduce((s, m) => s + m.units, 0)).toBe(10);
  });

  it("puts sales on the right side of a month boundary in Africa/Accra", () => {
    const result = monthlyUnits(
      [
        { soldAt: at("2026-10-31T23:59:59Z"), quantity: 1 }, // 31 Oct, 23:59:59 in Accra
        { soldAt: at("2026-11-01T00:00:00Z"), quantity: 10 }, // 1 Nov, 00:00 in Accra
      ],
      now,
      ACCRA,
    );
    expect(result.find((m) => m.month === "2026-10")?.units).toBe(1);
    expect(result.find((m) => m.month === "2026-11")?.units).toBe(10);
  });

  it("follows the business time zone, not UTC", () => {
    // 23:30 UTC on 31 Oct is 00:30 on 1 Nov in Lagos (UTC+1).
    const lines = [{ soldAt: at("2026-10-31T23:30:00Z"), quantity: 2 }];
    expect(monthlyUnits(lines, now, "Africa/Lagos").at(-1)).toEqual({
      month: "2026-11",
      units: 2,
    });
    expect(monthlyUnits(lines, now, ACCRA).at(-2)).toEqual({ month: "2026-10", units: 2 });
  });

  it("ignores lines outside the 12 months", () => {
    const result = monthlyUnits(
      [
        { soldAt: at("2025-11-30T23:59:59Z"), quantity: 7 }, // the month before the window
        { soldAt: at("2026-12-01T00:00:00Z"), quantity: 7 }, // next month
      ],
      now,
      ACCRA,
    );
    expect(result.every((m) => m.units === 0)).toBe(true);
  });
});

describe("formatMonth", () => {
  it("names the month", () => {
    expect(formatMonth("2026-11")).toBe("Nov 2026");
    expect(formatMonth("2026-01", true)).toBe("Jan");
  });
});
