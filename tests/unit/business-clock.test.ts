import { describe, expect, it } from "vitest";

import { isValidTimeZone } from "@/lib/validators/settings";

import {
  distantTimeZone,
  midDayTimeZone,
  minutesFromMidnight,
  minutesIntoDay,
} from "../support/business-clock";

/** The helper that keeps date-dependent tests away from business midnight. */

const MINUTE = 60_000;

describe("midDayTimeZone", () => {
  it("is always at least 11 hours from a business midnight (any time of day, every season)", () => {
    let worst = Infinity;
    // Every 10 minutes of a day in each season (northern and southern DST on and off).
    for (const day of [
      Date.UTC(2026, 0, 15),
      Date.UTC(2026, 3, 15),
      Date.UTC(2026, 6, 15),
      Date.UTC(2026, 9, 15),
    ]) {
      for (let t = day; t < day + 24 * 60 * MINUTE; t += 10 * MINUTE) {
        const at = new Date(t);
        worst = Math.min(worst, minutesFromMidnight(midDayTimeZone(at), at));
      }
    }
    expect(worst).toBeGreaterThanOrEqual(11 * 60);
  });

  it("is around midday right at UTC midnight and at Accra/UTC 23:59", () => {
    for (const iso of ["2026-12-04T00:00:00Z", "2026-12-03T23:59:00Z", "2026-03-29T01:30:00Z"]) {
      const at = new Date(iso);
      const tz = midDayTimeZone(at);
      expect(minutesIntoDay(tz, at), `${iso} → ${tz}`).toBeGreaterThanOrEqual(11 * 60);
      expect(minutesIntoDay(tz, at), `${iso} → ${tz}`).toBeLessThanOrEqual(13 * 60);
    }
  });

  it("only picks zones the app's Settings accept", () => {
    const start = Date.UTC(2026, 5, 1);
    const picked = new Set<string>();
    for (let t = start; t < start + 24 * 60 * MINUTE; t += 10 * MINUTE) {
      picked.add(midDayTimeZone(new Date(t)));
    }
    for (const tz of picked) expect(isValidTimeZone(tz), tz).toBe(true);
  });
});

describe("distantTimeZone", () => {
  it("is a valid zone about half a day away", () => {
    const at = new Date("2026-12-04T10:00:00Z");
    const business = midDayTimeZone(at);
    const other = distantTimeZone(business, at);
    expect(isValidTimeZone(other)).toBe(true);
    const gap = Math.abs(minutesIntoDay(other, at) - minutesIntoDay(business, at));
    expect(Math.min(gap, 24 * 60 - gap)).toBeGreaterThanOrEqual(6 * 60);
  });
});
