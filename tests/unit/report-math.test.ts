import { describe, expect, it } from "vitest";

import { getPeriodRange } from "@/lib/dates";
import {
  bucketKeys,
  calendarDaysBetween,
  compareRestock,
  marginPct,
  percentChange,
  percentOf,
  restockAction,
  restockDaysLeft,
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
    expect(by.Kettle).toMatchObject({ score: 10, daysLeft: 720, action: "STOP_IMPORTING" });
    expect(by.Fan).toMatchObject({ score: 0, daysLeft: null, action: "STOP_IMPORTING" });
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
    expect(scored.map((s) => s.action)).toEqual(["STOP_IMPORTING", "HOLD"]);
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
    expect(restockAction({ ...slow, daysLeft: 180 })).toBe("STOP_IMPORTING");
    expect(restockAction({ ...slow, daysLeft: null })).toBe("STOP_IMPORTING");
    expect(restockAction({ ...slow, daysLeft: 179 })).toBe("HOLD");
    expect(restockAction({ ...slow, daysLeft: 400, openRequests: 1 })).toBe("HOLD");
    expect(restockAction({ ...slow, daysLeft: 400, velocity: 0.25 })).toBe("HOLD");
    expect(restockAction({ ...slow, daysLeft: 400, inCatalogue: false })).toBe("HOLD");
    expect(restockAction({ ...slow, stock: 0, daysLeft: null })).toBe("HOLD");
  });
});
