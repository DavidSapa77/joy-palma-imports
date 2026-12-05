import { describe, expect, it } from "vitest";

import {
  changeDirection,
  dashboardHref,
  firstName,
  formatChange,
  greeting,
  parseDashboardParams,
  trendKeyLabel,
} from "@/lib/dashboard";

const ACCRA = "Africa/Accra";

describe("parseDashboardParams / dashboardHref", () => {
  it("defaults to today and 30 days", () => {
    expect(parseDashboardParams({})).toEqual({ period: "today", trend: "30d" });
    expect(dashboardHref({ period: "today", trend: "30d" })).toBe("/dashboard");
  });

  it("reads every period and trend view from the URL", () => {
    for (const period of ["today", "thisWeek", "thisMonth", "thisYear"] as const) {
      expect(parseDashboardParams({ period }).period).toBe(period);
    }
    expect(parseDashboardParams({ trend: "12m" }).trend).toBe("12m");
    expect(parseDashboardParams({ period: ["thisYear", "today"] }).period).toBe("thisYear");
  });

  it("ignores unknown values instead of failing", () => {
    expect(parseDashboardParams({ period: "last12Months", trend: "7d" })).toEqual({
      period: "today",
      trend: "30d",
    });
    expect(parseDashboardParams({ period: "custom" }).period).toBe("today");
    // "Last month" was removed (Dec 2026): old links fall back to today.
    expect(parseDashboardParams({ period: "lastMonth" }).period).toBe("today");
  });

  it("keeps the other choice when switching one", () => {
    expect(dashboardHref({ period: "thisMonth", trend: "12m" })).toBe(
      "/dashboard?period=thisMonth&trend=12m",
    );
    expect(dashboardHref({ period: "thisYear", trend: "30d" })).toBe("/dashboard?period=thisYear");
    expect(dashboardHref({ period: "today", trend: "12m" })).toBe("/dashboard?trend=12m");
  });
});

describe("greeting and names", () => {
  it("greets by the business time of day", () => {
    expect(greeting(new Date("2026-12-01T06:00:00Z"), ACCRA)).toBe("Good morning");
    expect(greeting(new Date("2026-12-01T11:59:00Z"), ACCRA)).toBe("Good morning");
    expect(greeting(new Date("2026-12-01T12:00:00Z"), ACCRA)).toBe("Good afternoon");
    expect(greeting(new Date("2026-12-01T17:00:00Z"), ACCRA)).toBe("Good evening");
    expect(greeting(new Date("2026-12-01T23:30:00Z"), ACCRA)).toBe("Good evening");
    // 11:30 UTC is already 12:30 in Lagos (UTC+1).
    expect(greeting(new Date("2026-12-01T11:30:00Z"), "Africa/Lagos")).toBe("Good afternoon");
  });

  it("uses the first name", () => {
    expect(firstName("Olu Owner")).toBe("Olu");
    expect(firstName("  Joy  ")).toBe("Joy");
  });
});

describe("KPI change", () => {
  it("is up, down, flat or none", () => {
    expect(changeDirection(12.5)).toBe("up");
    expect(changeDirection(-3)).toBe("down");
    expect(changeDirection(0)).toBe("flat");
    expect(changeDirection(null)).toBe("none");
  });

  it("formats the percentage, with — when there is nothing to compare with", () => {
    expect(formatChange(12.5)).toBe("+12.5%");
    expect(formatChange(-3)).toBe("−3%");
    expect(formatChange(1234.5)).toBe("+1,234.5%");
    expect(formatChange(0)).toBe("0%");
    expect(formatChange(null)).toBe("—");
  });
});

describe("labels", () => {
  it("labels trend days and months", () => {
    expect(trendKeyLabel("2026-11-05")).toBe("5 Nov");
    expect(trendKeyLabel("2026-11")).toBe("Nov 2026");
    expect(trendKeyLabel("2026-11", true)).toBe("Nov");
  });
});
