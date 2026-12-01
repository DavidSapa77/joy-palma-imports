import { describe, expect, it } from "vitest";

import { dateRangeWhere, isIsoDate, parseDateRange } from "@/lib/date-filter";

/** The one date-range parser behind every list's ?from / ?to (lib/date-filter.ts). */

const today = { today: "2026-12-01" };

describe("isIsoDate", () => {
  it("accepts real calendar dates only", () => {
    expect(isIsoDate("2026-11-30")).toBe(true);
    expect(isIsoDate("2028-02-29")).toBe(true); // leap year
    for (const bad of [
      "2026-02-30",
      "2026-02-29",
      "2026-04-31",
      "2026-13-01",
      "2026-00-10",
      "2026-1-5",
      "26-01-05",
      "yesterday",
      "",
      "2026-11-30T00:00",
      " 2026-11-30",
    ]) {
      expect(isIsoDate(bad), bad).toBe(false);
    }
    expect(isIsoDate(undefined)).toBe(false);
    expect(isIsoDate(20261130)).toBe(false);
  });
});

describe("parseDateRange", () => {
  it("keeps a valid range, either end alone, or nothing", () => {
    expect(parseDateRange("2026-11-01", "2026-11-30", today)).toEqual({
      from: "2026-11-01",
      to: "2026-11-30",
      reset: false,
    });
    expect(parseDateRange("2026-11-01", undefined, today)).toEqual({
      from: "2026-11-01",
      to: "",
      reset: false,
    });
    expect(parseDateRange("", "2026-11-30", today)).toEqual({
      from: "",
      to: "2026-11-30",
      reset: false,
    });
    expect(parseDateRange(undefined, "  ", today)).toEqual({ from: "", to: "", reset: false });
    // A single day, and a range that runs past today, are fine.
    expect(parseDateRange("2026-12-01", "2026-12-01", today).reset).toBe(false);
    expect(parseDateRange("2026-11-20", "2027-01-31", today).reset).toBe(false);
  });

  it("resets the whole date filter for impossible dates", () => {
    expect(parseDateRange("2026-02-30", "2026-11-30", today)).toEqual({
      from: "",
      to: "",
      reset: true,
    });
    expect(parseDateRange("2026-11-01", "2026-04-31", today)).toEqual({
      from: "",
      to: "",
      reset: true,
    });
    expect(parseDateRange("last week", undefined, today).reset).toBe(true);
  });

  it("resets an end before the start", () => {
    expect(parseDateRange("2026-11-30", "2026-11-01", today)).toEqual({
      from: "",
      to: "",
      reset: true,
    });
  });

  it("resets a range that starts in the future or before 2000", () => {
    expect(parseDateRange("2026-12-02", undefined, today).reset).toBe(true);
    expect(parseDateRange("2030-01-01", "2030-12-31", today).reset).toBe(true);
    expect(parseDateRange("1999-12-31", "2026-11-30", today).reset).toBe(true);
    expect(parseDateRange("", "0001-01-01", today).reset).toBe(true);
  });

  it("takes the first of repeated values and trims", () => {
    expect(parseDateRange(["2026-11-01", "2026-02-30"], " 2026-11-02 ", today)).toEqual({
      from: "2026-11-01",
      to: "2026-11-02",
      reset: false,
    });
  });
});

describe("dateRangeWhere", () => {
  const ctx = { timeZone: "Africa/Accra", today: "2026-12-01" };

  it("is null without a date filter", () => {
    expect(dateRangeWhere({ from: "", to: "" }, ctx)).toBeNull();
  });

  it("covers whole business days, half-open", () => {
    expect(dateRangeWhere({ from: "2026-11-01", to: "2026-11-30" }, ctx)).toEqual({
      gte: new Date("2026-11-01T00:00:00Z"),
      lt: new Date("2026-12-01T00:00:00Z"),
    });
    // Only "from": up to the end of today.
    expect(dateRangeWhere({ from: "2026-11-30", to: "" }, ctx)?.lt).toEqual(
      new Date("2026-12-02T00:00:00Z"),
    );
    // Only "to": from the earliest date.
    expect(dateRangeWhere({ from: "", to: "2026-11-30" }, ctx)?.gte).toEqual(
      new Date("2000-01-01T00:00:00Z"),
    );
  });

  it("never throws: an unusable filter means no date filter", () => {
    expect(dateRangeWhere({ from: "2026-02-30", to: "" }, ctx)).toBeNull();
    expect(dateRangeWhere({ from: "2026-11-30", to: "2026-11-01" }, ctx)).toBeNull();
  });
});
