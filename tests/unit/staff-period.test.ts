import { describe, expect, it } from "vitest";

import {
  parseStaffPeriod,
  staffPeriodLabel,
  staffPeriodQuery,
  staffPeriodRange,
} from "@/lib/staff-period";

const TZ = "Africa/Accra"; // UTC+0, no DST
// Saturday 5 December 2026, 14:30 in Accra.
const NOW = new Date("2026-12-05T14:30:00Z");
const today = "2026-12-05";
const iso = (d: Date) => d.toISOString();

describe("staff page periods", () => {
  it("Today is the default, and unknown periods fall back to it", () => {
    expect(parseStaffPeriod({}, { today })).toEqual({ key: "today", from: "", to: "" });
    expect(parseStaffPeriod({ period: "lastYear" }, { today }).key).toBe("today");
    expect(parseStaffPeriod({ period: ["thisWeek", "x"] }, { today }).key).toBe("thisWeek");
  });

  it("ranges are half-open business days", () => {
    const range = (key: "today" | "thisWeek" | "thisMonth" | "monthToDate") =>
      staffPeriodRange({ key, from: "", to: "" }, TZ, NOW);
    expect([iso(range("today").start), iso(range("today").end)]).toEqual([
      "2026-12-05T00:00:00.000Z",
      "2026-12-06T00:00:00.000Z",
    ]);
    // Monday 30 Nov – Sunday 6 Dec.
    expect([iso(range("thisWeek").start), iso(range("thisWeek").end)]).toEqual([
      "2026-11-30T00:00:00.000Z",
      "2026-12-07T00:00:00.000Z",
    ]);
    expect([iso(range("thisMonth").start), iso(range("thisMonth").end)]).toEqual([
      "2026-12-01T00:00:00.000Z",
      "2027-01-01T00:00:00.000Z",
    ]);
    // So far: 1 Dec up to the end of today.
    expect([iso(range("monthToDate").start), iso(range("monthToDate").end)]).toEqual([
      "2026-12-01T00:00:00.000Z",
      "2026-12-06T00:00:00.000Z",
    ]);
  });

  it("uses the business time zone", () => {
    const lagos = staffPeriodRange({ key: "today", from: "", to: "" }, "Africa/Lagos", NOW);
    expect(iso(lagos.start)).toBe("2026-12-04T23:00:00.000Z");
  });

  it("custom ranges go through the shared date parser; unusable ones mean Today", () => {
    const custom = parseStaffPeriod(
      { period: "custom", from: "2026-11-01", to: "2026-11-30" },
      { today },
    );
    expect(custom).toEqual({ key: "custom", from: "2026-11-01", to: "2026-11-30" });
    const range = staffPeriodRange(custom, TZ, NOW);
    expect([iso(range.start), iso(range.end)]).toEqual([
      "2026-11-01T00:00:00.000Z",
      "2026-12-01T00:00:00.000Z",
    ]);
    // Only one end: a single day / up to today.
    expect(parseStaffPeriod({ period: "custom", from: "2026-12-01" }, { today })).toEqual({
      key: "custom",
      from: "2026-12-01",
      to: today,
    });
    for (const bad of [
      { from: "2026-02-30" },
      { from: "2026-11-30", to: "2026-11-01" },
      { from: "2999-01-01" },
      {},
    ]) {
      expect(parseStaffPeriod({ period: "custom", ...bad }, { today }).key).toBe("today");
    }
  });

  it("labels and query strings", () => {
    expect(staffPeriodLabel({ key: "monthToDate", from: "", to: "" })).toBe("This month so far");
    expect(staffPeriodLabel({ key: "custom", from: "2026-11-01", to: "2026-11-30" })).toBe(
      "2026-11-01 – 2026-11-30",
    );
    expect(staffPeriodQuery({ key: "today", from: "", to: "" })).toBe("");
    expect(staffPeriodQuery({ key: "custom", from: "2026-11-01", to: "2026-11-30" })).toBe(
      "?period=custom&from=2026-11-01&to=2026-11-30",
    );
  });
});
