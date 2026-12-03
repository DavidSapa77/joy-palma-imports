import { describe, expect, it } from "vitest";

import { getPeriodRange } from "@/lib/dates";
import {
  bucketKeys,
  calendarDaysBetween,
  compareRestock,
  detectSeason,
  detectYearlyPeak,
  expectedUnits,
  marginPct,
  monthSpanLabel,
  monthSpanWithYears,
  percentChange,
  percentOf,
  restockAction,
  restockActionLabel,
  restockDaysLeft,
  restockReason,
  scoreRestock,
  sellThroughPct,
  type RestockCandidate,
} from "@/lib/report-math";

const ACCRA = "Africa/Accra";
const LAGOS = "Africa/Lagos"; // UTC+1: local midnight is 23:00 UTC the day before

describe("percentages", () => {
  it("percentOf rounds to one decimal and is null for a zero whole", () => {
    expect(percentOf(1, 3)).toBe(33.3);
    expect(percentOf(2, 3)).toBe(66.7);
    expect(percentOf(140000, 225000)).toBe(62.2);
    expect(percentOf(5, 0)).toBeNull();
    expect(percentOf(0, 10)).toBe(0);
  });

  it("percentChange compares with the previous period", () => {
    expect(percentChange(123000, 99000)).toBe(24.2);
    expect(percentChange(17, 20)).toBe(-15);
    expect(percentChange(46500, 40000)).toBe(16.3); // 16.25 rounds half up
    expect(percentChange(3, 3)).toBe(0);
    expect(percentChange(0, 0)).toBe(0);
    expect(percentChange(500, 0)).toBeNull(); // nothing to compare with
    expect(percentChange(0, 500)).toBe(-100);
    expect(percentChange(-50, -100)).toBe(50); // a loss halved
  });

  it("marginPct is profit ÷ revenue", () => {
    expect(marginPct(46500, 123000)).toBe(37.8);
    expect(marginPct(40000, 99000)).toBe(40.4);
    expect(marginPct(-1000, 4000)).toBe(-25);
    expect(marginPct(0, 0)).toBeNull();
  });

  it("sellThroughPct is sold ÷ (opening + received)", () => {
    expect(sellThroughPct(14, 48, 20)).toBe(20.6);
    expect(sellThroughPct(5, 5, 0)).toBe(100);
    expect(sellThroughPct(0, 10, 0)).toBe(0);
    expect(sellThroughPct(3, -2, 10)).toBe(30); // a negative opening counts as 0
    expect(sellThroughPct(0, 0, 0)).toBeNull();
  });
});

describe("bucketKeys", () => {
  it("lists every business day of a period", () => {
    const feb = getPeriodRange("custom", ACCRA, { from: "2023-02-01", to: "2023-02-28" });
    const keys = bucketKeys(feb, ACCRA, "day");
    expect(keys).toHaveLength(28);
    expect(keys[0]).toBe("2023-02-01");
    expect(keys.at(-1)).toBe("2023-02-28");
  });

  it("lists months across a year boundary, including partial months", () => {
    const range = getPeriodRange("custom", ACCRA, { from: "2022-12-15", to: "2023-02-03" });
    expect(bucketKeys(range, ACCRA, "month")).toEqual(["2022-12", "2023-01", "2023-02"]);
    const year = getPeriodRange("thisYear", ACCRA, { now: new Date("2024-06-01T00:00:00Z") });
    expect(bucketKeys(year, ACCRA, "month")).toHaveLength(12);
    expect(bucketKeys(year, ACCRA, "day")).toHaveLength(366); // leap year
  });

  it("uses business-time-zone days, not UTC days", () => {
    const range = getPeriodRange("custom", LAGOS, { from: "2023-03-01", to: "2023-03-02" });
    expect(range.start.toISOString()).toBe("2023-02-28T23:00:00.000Z");
    expect(bucketKeys(range, LAGOS, "day")).toEqual(["2023-03-01", "2023-03-02"]);
    expect(bucketKeys(range, LAGOS, "month")).toEqual(["2023-03"]);
  });

  it("is empty for an empty range and refuses absurdly long ones", () => {
    const t = new Date("2023-01-01T00:00:00Z");
    expect(bucketKeys({ start: t, end: t }, ACCRA, "day")).toEqual([]);
    const long = getPeriodRange("custom", ACCRA, { from: "2000-01-01", to: "2023-01-01" });
    expect(() => bucketKeys(long, ACCRA, "day")).toThrow(RangeError);
    expect(bucketKeys(long, ACCRA, "month")).toHaveLength(277);
  });
});

describe("calendarDaysBetween", () => {
  it("counts business calendar days, not 24-hour blocks", () => {
    expect(
      calendarDaysBetween(
        new Date("2022-12-15T10:00:00Z"),
        new Date("2023-03-01T00:00:00Z"),
        ACCRA,
      ),
    ).toBe(76);
    expect(
      calendarDaysBetween(
        new Date("2023-02-27T23:59:00Z"),
        new Date("2023-02-28T00:01:00Z"),
        ACCRA,
      ),
    ).toBe(1);
    expect(
      calendarDaysBetween(
        new Date("2023-02-27T08:00:00Z"),
        new Date("2023-02-27T20:00:00Z"),
        ACCRA,
      ),
    ).toBe(0);
    // 23:30 UTC on 27 Feb is already 28 Feb in Lagos.
    expect(
      calendarDaysBetween(
        new Date("2023-02-27T23:30:00Z"),
        new Date("2023-02-28T12:00:00Z"),
        LAGOS,
      ),
    ).toBe(0);
  });
});

describe("restock score", () => {
  const item = (over: Partial<RestockCandidate> & { name: string }) => ({
    inCatalogue: true,
    unitsSold: 0,
    stock: 0,
    openRequests: 0,
    ...over,
  });

  it("estimates days of stock left over 60 days", () => {
    expect(restockDaysLeft(item({ name: "a", stock: 54, unitsSold: 14 }))).toBe(231);
    expect(restockDaysLeft(item({ name: "a", stock: 10, unitsSold: 30 }))).toBe(20);
    expect(restockDaysLeft(item({ name: "a", stock: 10 }))).toBeNull(); // no sales
    expect(restockDaysLeft(item({ name: "a", stock: 0, unitsSold: 5 }))).toBe(0);
    expect(restockDaysLeft(item({ name: "a", stock: 0, openRequests: 2 }))).toBe(0);
    expect(restockDaysLeft(item({ name: "a", stock: 0 }))).toBeNull(); // nobody wants it
  });

  it("weights velocity 0.5, scarcity 0.3, demand 0.2 against the best in the list", () => {
    const scored = scoreRestock([
      item({ name: "Blender", stock: 54, unitsSold: 14 }),
      item({ name: "Lotion", stock: 85, unitsSold: 15 }),
      item({ name: "Kettle", stock: 36, unitsSold: 3 }),
      item({ name: "Fan", stock: 10 }),
      item({ name: "Iron", stock: 0, unitsSold: 5, openRequests: 3 }),
      item({ name: "Rice cooker", inCatalogue: false, openRequests: 2 }),
      item({ name: "Air fryer", inCatalogue: false, openRequests: 1 }),
    ]);
    const by = Object.fromEntries(scored.map((s) => [s.name, s]));
    expect(by.Blender).toMatchObject({ score: 47, scarcity: 0, demand: 0, daysLeft: 231 });
    expect(by.Blender!.velocity).toBeCloseTo(14 / 15);
    expect(by.Lotion).toMatchObject({ score: 50, velocity: 1, daysLeft: 340, action: "HOLD" });
    expect(by.Kettle).toMatchObject({ score: 10, daysLeft: 720, action: "CONSIDER_STOPPING" });
    expect(by.Fan).toMatchObject({ score: 0, daysLeft: null, action: "CONSIDER_STOPPING" });
    expect(by.Iron).toMatchObject({ score: 67, scarcity: 1, demand: 1, action: "IMPORT_MORE" });
    expect(by["Rice cooker"]).toMatchObject({ score: 43, scarcity: 1, action: "HOLD" });
    expect(by["Air fryer"]).toMatchObject({ score: 37, action: "HOLD" });
    expect(by.Blender!.action).toBe("HOLD"); // sells well, but 231 days of stock

    expect([...scored].sort(compareRestock).map((s) => s.name)).toEqual([
      "Iron",
      "Lotion",
      "Blender",
      "Rice cooker",
      "Air fryer",
      "Kettle",
      "Fan",
    ]);
  });

  it("scores a fast seller that is running out at 100", () => {
    const [top] = scoreRestock([
      item({ name: "Top", stock: 0, unitsSold: 60, openRequests: 4 }),
      item({ name: "Other", stock: 5, unitsSold: 6 }),
    ]);
    expect(top).toMatchObject({ score: 100, action: "IMPORT_MORE" });
  });

  it("is 0 for everything when nothing sold and nothing was asked for", () => {
    const scored = scoreRestock([item({ name: "a", stock: 3 }), item({ name: "b" })]);
    expect(scored.map((s) => s.score)).toEqual([0, 0]);
    expect(scored.map((s) => s.action)).toEqual(["CONSIDER_STOPPING", "HOLD"]);
  });
});

describe("restockAction thresholds", () => {
  const base = { inCatalogue: true, unitsSold: 10, stock: 5, openRequests: 0 };

  it("imports more at score ≥ 40 when stock runs out within 60 days", () => {
    expect(restockAction({ ...base, score: 40, velocity: 0.5, daysLeft: 60 })).toBe("IMPORT_MORE");
    expect(restockAction({ ...base, score: 39, velocity: 0.5, daysLeft: 10 })).toBe("HOLD");
    expect(restockAction({ ...base, score: 80, velocity: 1, daysLeft: 61 })).toBe("HOLD");
  });

  it("needs 3 open requests to import an item that didn't sell", () => {
    const unsold = { ...base, unitsSold: 0, stock: 0, velocity: 0, daysLeft: 0 };
    expect(restockAction({ ...unsold, openRequests: 3, score: 50 })).toBe("IMPORT_MORE");
    expect(restockAction({ ...unsold, openRequests: 2, score: 50 })).toBe("HOLD");
  });

  it("stops importing slow, overstocked catalogue items nobody asks for", () => {
    const slow = { ...base, unitsSold: 2, stock: 50, score: 5, velocity: 0.1 };
    expect(restockAction({ ...slow, daysLeft: 180 })).toBe("CONSIDER_STOPPING");
    expect(restockAction({ ...slow, daysLeft: null })).toBe("CONSIDER_STOPPING");
    expect(restockAction({ ...slow, daysLeft: 179 })).toBe("HOLD");
    expect(restockAction({ ...slow, daysLeft: 400, openRequests: 1 })).toBe("HOLD");
    expect(restockAction({ ...slow, daysLeft: 400, velocity: 0.25 })).toBe("HOLD");
    expect(restockAction({ ...slow, daysLeft: 400, inCatalogue: false })).toBe("HOLD");
    expect(restockAction({ ...slow, stock: 0, daysLeft: null })).toBe("HOLD");
  });
});

describe("seasons (look ahead to last year's coming 90 days)", () => {
  const months = (entries: [string, number][]) =>
    entries.map(([month, units]) => ({ month, units }));
  const umbrellaSeason = detectSeason({
    upcomingUnits: 22,
    yearUnits: 23,
    upcomingMonths: months([
      ["2022-03", 0],
      ["2022-04", 14],
      ["2022-05", 8],
    ]),
  });

  it("detects a peak: ≥ 8 units and ≥ 2× the normal 90-day pace", () => {
    expect(umbrellaSeason).toEqual({
      lookaheadDays: 90,
      upcomingUnits: 22,
      normalUnits: 5.7, // 23 a year ≈ 5.7 per 90 days
      ratio: 3.9,
      peakFrom: "2022-04",
      peakTo: "2022-05", // May sold 8, at least half of April's 14
      peakUnits: 22,
    });
    // Exactly 2×: 180 in 90 days against 365 a year.
    const flat = months([["2025-12", 180]]);
    expect(
      detectSeason({ upcomingUnits: 180, yearUnits: 365, upcomingMonths: flat }),
    ).toMatchObject({ ratio: 2 });
    expect(detectSeason({ upcomingUnits: 179, yearUnits: 365, upcomingMonths: flat })).toBeNull();
    // 1.5× (the old bar) is no longer a season.
    expect(detectSeason({ upcomingUnits: 135, yearUnits: 365, upcomingMonths: flat })).toBeNull();
    // Clearly above normal, but too few units to trust: 8 is the minimum.
    expect(
      detectSeason({ upcomingUnits: 7, yearUnits: 7, upcomingMonths: months([["2025-12", 7]]) }),
    ).toBeNull();
    expect(
      detectSeason({ upcomingUnits: 8, yearUnits: 8, upcomingMonths: months([["2025-12", 8]]) }),
    ).not.toBeNull();
  });

  it("names only the months around the best one", () => {
    const season = detectSeason({
      upcomingUnits: 11,
      yearUnits: 14,
      upcomingMonths: months([
        ["2025-08", 4],
        ["2025-09", 5],
        ["2025-10", 2],
      ]),
    });
    expect(season).toMatchObject({ peakFrom: "2025-08", peakTo: "2025-09", peakUnits: 9 });
    expect(monthSpanLabel("2025-08", "2025-09")).toBe("Aug–Sep");
    expect(monthSpanLabel("2025-12", "2025-12")).toBe("Dec");
    expect(monthSpanLabel("2025-12", "2026-01")).toBe("Dec–Jan");
  });

  it("scores a seasonal product on its expected pace and marks it Seasonal", () => {
    const umbrella = {
      inCatalogue: true,
      unitsSold: 0,
      stock: 7,
      openRequests: 0,
      season: umbrellaSeason,
    };
    expect(expectedUnits(umbrella)).toBe(15); // 22 in 90 days ≈ 15 in 60
    const [scored] = scoreRestock([
      { ...umbrella, name: "Umbrella" },
      { inCatalogue: true, unitsSold: 15, stock: 85, openRequests: 0, name: "Lotion" },
    ]);
    expect(scored).toMatchObject({ score: 66, velocity: 1, daysLeft: 28, action: "SEASONAL" });
    expect(restockReason(scored!)).toBe(
      "Sold 22 in Apr–May last year (about 3.9× its normal pace); 7 in stock",
    );
  });

  it("is never Consider stopping: Hold when the stock already covers the season", () => {
    const [covered] = scoreRestock([
      { inCatalogue: true, unitsSold: 1, stock: 30, openRequests: 0, season: umbrellaSeason },
      { inCatalogue: true, unitsSold: 60, stock: 10, openRequests: 0 },
    ]);
    expect(covered).toMatchObject({ action: "HOLD", velocity: 0.25 });
    expect(restockReason(covered!)).toBe(
      "Sold 1 in the last 60 days, 30 in stock (~120 days); Sold 22 in Apr–May last year — stock covers it",
    );
    // The same product without a season would be "Consider stopping".
    const [plain] = scoreRestock([
      { inCatalogue: true, unitsSold: 1, stock: 30, openRequests: 0 },
      { inCatalogue: true, unitsSold: 60, stock: 10, openRequests: 0 },
    ]);
    expect(plain!.action).toBe("CONSIDER_STOPPING");
  });

  it("labels the badge with the month to import before", () => {
    expect(restockActionLabel("SEASONAL", umbrellaSeason, "2023-03")).toBe(
      "Seasonal — import before April",
    );
    expect(restockActionLabel("SEASONAL", umbrellaSeason, "2023-04")).toBe(
      "Seasonal — in season now",
    );
    expect(restockActionLabel("IMPORT_MORE", null, "2023-04")).toBe("Import more");
    expect(restockActionLabel("CONSIDER_STOPPING", null, "2023-04")).toBe("Consider stopping");
  });
});

describe("restockReason", () => {
  const scored = scoreRestock([
    { name: "Blender", inCatalogue: true, stock: 54, unitsSold: 14, openRequests: 0 },
    { name: "Lotion", inCatalogue: true, stock: 85, unitsSold: 15, openRequests: 0 },
    { name: "Kettle", inCatalogue: true, stock: 36, unitsSold: 3, openRequests: 0 },
    { name: "Fan", inCatalogue: true, stock: 10, unitsSold: 0, openRequests: 0 },
    { name: "Iron", inCatalogue: true, stock: 0, unitsSold: 5, openRequests: 3 },
    { name: "Rice cooker", inCatalogue: false, stock: 0, unitsSold: 0, openRequests: 2 },
    { name: "Air fryer", inCatalogue: false, stock: 0, unitsSold: 0, openRequests: 1 },
  ]);

  it("explains every action in one line", () => {
    expect(Object.fromEntries(scored.map((s) => [s.name, restockReason(s)]))).toEqual({
      Blender: "Sold 14 in the last 60 days, 54 in stock (~231 days); enough stock for now",
      Lotion: "Sold 15 in the last 60 days, 85 in stock (~340 days); enough stock for now",
      Kettle: "Sold 3 in the last 60 days, 36 in stock (~720 days), nobody asking",
      Fan: "No sales in the last 60 days, 10 in stock, nobody asking",
      Iron: "Sold 5 in the last 60 days, out of stock, 3 open requests",
      "Rice cooker":
        "No sales in the last 60 days, not carried, 2 open requests; too few requests to import yet",
      "Air fryer":
        "No sales in the last 60 days, not carried, 1 open request; too few requests to import yet",
    });
  });
});

describe("lead time (Settings → Import lead time)", () => {
  it("compares last year's look-ahead window with the pace for that many days", () => {
    const months = [{ month: "2022-07", units: 8 }];
    // 8 in the window, 9 a year: normal for 90 days = 2.2 → 3.6×; for 150 days = 3.7 → 2.2×.
    expect(detectSeason({ upcomingUnits: 8, yearUnits: 9, upcomingMonths: months })).toMatchObject({
      lookaheadDays: 90,
      ratio: 3.6,
    });
    const long = detectSeason({
      upcomingUnits: 8,
      yearUnits: 9,
      upcomingMonths: months,
      lookaheadDays: 150,
    });
    expect(long).toMatchObject({ lookaheadDays: 150, normalUnits: 3.7, ratio: 2.2 });
    // A long window needs proportionally more: 8 of 16 a year is 2.0× for 90 days, 1.2× for 150.
    expect(detectSeason({ upcomingUnits: 8, yearUnits: 16, upcomingMonths: months })).toMatchObject(
      { ratio: 2 },
    );
    expect(
      detectSeason({ upcomingUnits: 8, yearUnits: 16, upcomingMonths: months, lookaheadDays: 150 }),
    ).toBeNull();
    expect(expectedUnits({ ...base(), season: long })).toBe(3); // 8 per 150 days ≈ 3 per 60
  });

  function base() {
    return { inCatalogue: true, unitsSold: 0, stock: 3, openRequests: 0 };
  }
});

describe("yearly peaks (never Consider stopping)", () => {
  const year = (units: number[], startYear = 2025, startMonth = 12) =>
    units.map((u, i) => {
      const d = new Date(Date.UTC(startYear, startMonth - 1 + i, 1));
      return {
        month: `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`,
        units: u,
      };
    });
  // Kids' school shoes, Dec 2025 → Nov 2026: Jan 1, Mar 1, May 1, Aug 4, Sep 5, Oct 2.
  const shoes = year([0, 1, 0, 1, 0, 1, 0, 0, 4, 5, 2, 0]);

  it("finds the best month ≥ 2× the normal monthly pace and its strong neighbours", () => {
    expect(detectYearlyPeak(shoes, "2026-12")).toEqual({
      peakFrom: "2026-08",
      peakTo: "2026-09", // October's 2 is less than half of September's 5
      peakUnits: 9,
      normalMonthly: 1.2,
      nextPeak: "2027-08",
    });
  });

  it("needs ≥ 8 units in the peak and ≥ 2× the pace", () => {
    expect(detectYearlyPeak(year([0, 0, 0, 0, 0, 0, 0, 0, 7, 0, 0, 0]), "2026-12")).toBeNull();
    // Exactly 2× the monthly pace: 10 of 60 a year (5 a month).
    expect(detectYearlyPeak(year([10, 5, 5, 5, 5, 5, 5, 4, 4, 4, 4, 4]), "2026-12")).toMatchObject({
      peakFrom: "2025-12",
      peakTo: "2025-12",
      peakUnits: 10,
    });
    // Just under 2× (10 of 61), though well over the old 1.5× bar.
    expect(detectYearlyPeak(year([10, 5, 5, 5, 5, 5, 5, 5, 4, 4, 4, 4]), "2026-12")).toBeNull();
    // Flat sales: no month stands out.
    expect(detectYearlyPeak(year(Array.from({ length: 12 }, () => 3)), "2026-12")).toBeNull();
    expect(detectYearlyPeak(year(Array.from({ length: 12 }, () => 0)), "2026-12")).toBeNull();
    expect(detectYearlyPeak(year([8, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]), "2026-12")).toMatchObject({
      peakFrom: "2025-12",
      nextPeak: "2026-12", // this month
    });
  });

  it("keeps a peaked product from Consider stopping and labels the next peak", () => {
    const yearlyPeak = detectYearlyPeak(shoes, "2026-12");
    const [row, plain] = scoreRestock([
      { inCatalogue: true, unitsSold: 2, stock: 21, openRequests: 0, yearlyPeak, name: "Shoes" },
      { inCatalogue: true, unitsSold: 2, stock: 21, openRequests: 0, name: "Plain" },
      { inCatalogue: true, unitsSold: 40, stock: 10, openRequests: 0, name: "Top" },
    ]);
    expect(plain!.action).toBe("CONSIDER_STOPPING");
    expect(row).toMatchObject({ action: "HOLD", score: 3 });
    expect(restockActionLabel(row!.action, null, "2026-12", yearlyPeak)).toBe(
      "Seasonal — next peak August",
    );
    expect(restockReason(row!)).toBe(
      "Sold 9 in Aug–Sep 2026; next peak in Aug — 2 sold in the last 60 days, 21 in stock (~630 days)",
    );
    expect(restockActionLabel("HOLD", null, "2026-08", yearlyPeak)).toBe(
      "Seasonal — next peak August",
    );
    const now = detectYearlyPeak(year([16, 0, 0, 2, 2, 2, 2, 2, 2, 2, 2, 2]), "2026-12");
    expect(restockActionLabel("HOLD", null, "2026-12", now)).toBe("Seasonal — peak this month");
    // A plain Hold or another action keeps its usual label.
    expect(restockActionLabel("HOLD", null, "2026-12", null)).toBe("Hold");
    expect(restockActionLabel("IMPORT_MORE", null, "2026-12", yearlyPeak)).toBe("Import more");
  });

  it("writes spans across a new year with both years", () => {
    expect(monthSpanWithYears("2026-08", "2026-09")).toBe("Aug–Sep 2026");
    expect(monthSpanWithYears("2026-08", "2026-08")).toBe("Aug 2026");
    expect(monthSpanWithYears("2025-12", "2026-01")).toBe("Dec 2025–Jan 2026");
  });
});
