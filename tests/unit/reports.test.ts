import type { Role } from "@prisma/client";
import { describe, expect, it } from "vitest";

import {
  canOpenReport,
  parseReportParams,
  periodBounds,
  periodLabel,
  periodPhrase,
  previewRows,
  REPORT_PREVIEW_ROWS,
  reportBySlug,
  reportCsvFilename,
  reportQuery,
  reportRange,
  reportsFor,
  REPORTS,
  shiftPeriodDate,
} from "@/lib/reports";
import { roleAccess } from "@/lib/permissions";

/** Role defaults as access (no per-user overrides); null/undefined stay signed out. */
const acc = (role: Role | null | undefined) => (role ? roleAccess(role) : role);

const ACCRA = "Africa/Accra";
const NOW = new Date("2026-12-02T10:00:00Z");
const today = { today: "2026-12-02" };
const daily = reportBySlug("daily")!;
const best = reportBySlug("best-sellers")!;
const slow = reportBySlug("slow-movers")!;
const staff = reportBySlug("staff-activity")!;
const seasonality = reportBySlug("seasonality")!;
const restock = reportBySlug("restock-suggestions")!;
const requested = reportBySlug("most-requested")!;
const at = (iso: string) => new Date(iso);

describe("reports hub", () => {
  it("lists every report for the Owner and Manager", () => {
    expect(reportsFor(acc("OWNER")).map((r) => r.slug)).toEqual(REPORTS.map((r) => r.slug));
    expect(reportsFor(acc("MANAGER"))).toHaveLength(9);
    // The Daily report comes first.
    expect(REPORTS[0]!.slug).toBe("daily");
  });

  it("hides the Daily report and Staff Activity from the Viewer (report.staff)", () => {
    expect(reportsFor(acc("VIEWER")).map((r) => r.slug)).toEqual([
      "best-sellers",
      "slow-movers",
      "monthly-summary",
      "seasonality",
      "categories",
      "most-requested",
      "restock-suggestions",
    ]);
    expect(canOpenReport(acc("VIEWER"), staff)).toBe(false);
    expect(canOpenReport(acc("VIEWER"), daily)).toBe(false);
  });

  it("gives Sales Staff nothing", () => {
    expect(reportsFor(acc("SALES"))).toEqual([]);
    expect(REPORTS.some((r) => canOpenReport(acc("SALES"), r))).toBe(false);
    expect(reportsFor(acc(null))).toEqual([]);
  });

  it("knows only the nine reports", () => {
    expect(reportBySlug("profit-and-loss")).toBeUndefined();
  });
});

describe("parseReportParams", () => {
  it("uses each report's defaults", () => {
    expect(parseReportParams(best, {}, today)).toEqual({
      period: "monthly",
      date: "",
      from: "",
      to: "",
      reset: false,
      category: "",
      sort: "quantity",
      status: "OPEN",
      action: "",
      showAll: false,
    });
    expect(parseReportParams(daily, {}, today).period).toBe("daily");
    expect(parseReportParams(slow, {}, today).period).toBe("monthly");
    expect(parseReportParams(reportBySlug("monthly-summary")!, {}, today).period).toBe("yearly");
    expect(parseReportParams(seasonality, {}, today).period).toBe("yearly");
  });

  it("reads every period and choice", () => {
    for (const period of ["daily", "weekly", "monthly", "yearly"]) {
      expect(parseReportParams(best, { period }, today).period).toBe(period);
    }
    expect(
      parseReportParams(
        best,
        { sort: "revenue", category: "cmx123abc", status: "NOT_AVAILABLE", action: "SEASONAL" },
        today,
      ),
    ).toMatchObject({
      sort: "revenue",
      category: "cmx123abc",
      status: "NOT_AVAILABLE",
      action: "SEASONAL",
    });
    expect(parseReportParams(requested, { status: "ALL" }, today).status).toBe("ALL");
    // "By profit" was removed (no cost price, Dec 2026): old links rank by quantity.
    expect(parseReportParams(best, { sort: "profit" }, today).sort).toBe("quantity");
  });

  it("reads the day the period is built around: date, month or year; never the future", () => {
    const date = (input: Record<string, string>) => parseReportParams(best, input, today).date;
    expect(date({ period: "daily", date: "2026-11-20" })).toBe("2026-11-20");
    expect(date({ period: "monthly", month: "2026-10" })).toBe("2026-10-01");
    expect(date({ period: "yearly", year: "2025" })).toBe("2025-01-01");
    // Today, the future and nonsense all mean "today", written "".
    for (const input of [
      { date: "2026-12-02" },
      { date: "2026-12-25" },
      { date: "2026-02-30" },
      { month: "2026-13" },
      { year: "1999" },
      { year: "2027" },
    ] as Record<string, string>[]) {
      expect(date({ period: "daily", ...input })).toBe("");
    }
    // A custom range has no anchor day.
    expect(date({ period: "custom", from: "2026-11-01", date: "2026-11-20" })).toBe("");
  });

  it("takes a custom range through the shared date parser", () => {
    expect(
      parseReportParams(best, { period: "custom", from: "2026-11-01", to: "2026-11-15" }, today),
    ).toMatchObject({ period: "custom", from: "2026-11-01", to: "2026-11-15", reset: false });
    expect(parseReportParams(best, { period: "custom", from: "2026-11-20" }, today)).toMatchObject({
      period: "custom",
      from: "2026-11-20",
      to: "",
    });
  });

  it("falls back to the default period when the custom range can't be used", () => {
    for (const bad of [
      { from: "2026-02-30", to: "2026-03-01" }, // impossible date
      { from: "2026-11-15", to: "2026-11-01" }, // end before start
      { from: "2027-01-01", to: "2027-01-31" }, // starts after today
      { from: "1999-12-01", to: "1999-12-31" }, // before 2000
      {}, // no dates at all
    ]) {
      expect(parseReportParams(best, { period: "custom", ...bad }, today)).toMatchObject({
        period: "monthly",
        from: "",
        to: "",
        reset: true,
      });
    }
  });

  it("ignores anything unknown (old period names included) instead of failing", () => {
    expect(
      parseReportParams(
        best,
        {
          period: "thisMonth",
          sort: "margin",
          category: "'; DROP TABLE",
          status: "LOST",
          action: "PANIC",
        },
        today,
      ),
    ).toMatchObject({
      period: "monthly",
      sort: "quantity",
      category: "",
      status: "OPEN",
      action: "",
      reset: false,
    });
    expect(parseReportParams(best, { period: ["weekly", "yearly"] }, today).period).toBe("weekly");
  });
});

describe("periods in the business time zone", () => {
  const range = (input: Record<string, string>, tz = ACCRA) =>
    reportRange(parseReportParams(best, input, today), tz, { now: NOW, ...today });

  it("daily, weekly (Monday–Sunday), monthly and yearly around today", () => {
    expect(range({ period: "daily" })).toEqual({
      start: at("2026-12-02T00:00:00Z"),
      end: at("2026-12-03T00:00:00Z"),
    });
    expect(range({ period: "weekly" })).toEqual({
      start: at("2026-11-30T00:00:00Z"),
      end: at("2026-12-07T00:00:00Z"),
    });
    expect(range({ period: "monthly" })).toEqual({
      start: at("2026-12-01T00:00:00Z"),
      end: at("2027-01-01T00:00:00Z"),
    });
    expect(range({ period: "yearly" })).toEqual({
      start: at("2026-01-01T00:00:00Z"),
      end: at("2027-01-01T00:00:00Z"),
    });
  });

  it("around a chosen day, month or year", () => {
    expect(range({ period: "daily", date: "2026-02-28" })).toEqual({
      start: at("2026-02-28T00:00:00Z"),
      end: at("2026-03-01T00:00:00Z"),
    });
    // A Sunday belongs to the week that started the Monday before.
    expect(range({ period: "weekly", date: "2026-11-29" })).toEqual({
      start: at("2026-11-23T00:00:00Z"),
      end: at("2026-11-30T00:00:00Z"),
    });
    expect(range({ period: "monthly", month: "2024-02" })).toEqual({
      start: at("2024-02-01T00:00:00Z"),
      end: at("2024-03-01T00:00:00Z"),
    });
    expect(range({ period: "yearly", year: "2025" })).toEqual({
      start: at("2025-01-01T00:00:00Z"),
      end: at("2026-01-01T00:00:00Z"),
    });
  });

  it("days start at midnight in the business time zone, not UTC", () => {
    // Lagos is UTC+1: 2 Dec 00:00 there is 1 Dec 23:00 UTC.
    expect(range({ period: "daily" }, "Africa/Lagos")).toEqual({
      start: at("2026-12-01T23:00:00Z"),
      end: at("2026-12-02T23:00:00Z"),
    });
    expect(range({ period: "monthly" }, "Africa/Lagos").start).toEqual(at("2026-11-30T23:00:00Z"));
  });

  it("covers a custom range inclusively", () => {
    expect(range({ period: "custom", from: "2026-11-01", to: "2026-11-15" })).toEqual({
      start: at("2026-11-01T00:00:00Z"),
      end: at("2026-11-16T00:00:00Z"),
    });
    expect(range({ period: "custom", from: "2026-11-20" })).toEqual({
      start: at("2026-11-20T00:00:00Z"),
      end: at("2026-12-03T00:00:00Z"),
    });
  });

  it("steps to the previous / next period", () => {
    expect(shiftPeriodDate("daily", "2026-03-01", -1)).toBe("2026-02-28");
    expect(shiftPeriodDate("weekly", "2026-12-02", -1)).toBe("2026-11-25");
    expect(shiftPeriodDate("monthly", "2026-03-31", -1)).toBe("2026-02-01");
    expect(shiftPeriodDate("yearly", "2026-12-02", 1)).toBe("2027-01-01");
    expect(periodBounds("monthly", "2024-02-10")).toEqual({ from: "2024-02-01", to: "2024-02-29" });
  });

  it("labels the period for the heading and the summary", () => {
    const p = (input: Record<string, string>) => parseReportParams(best, input, today);
    expect(periodLabel(p({ period: "daily" }), "2026-12-02")).toBe("Wednesday 2 December 2026");
    expect(periodLabel(p({ period: "weekly" }), "2026-12-02")).toBe("Week of 30 Nov – 6 Dec 2026");
    expect(periodLabel(p({ period: "monthly", month: "2026-11" }), "2026-12-02")).toBe(
      "November 2026",
    );
    expect(periodLabel(p({ period: "yearly" }), "2026-12-02")).toBe("2026");
    expect(
      periodLabel(p({ period: "custom", from: "2026-11-01", to: "2026-11-15" }), "2026-12-02"),
    ).toBe("1 Nov 2026 – 15 Nov 2026");
    expect(periodPhrase(p({ period: "monthly", month: "2026-11" }), "2026-12-02")).toBe(
      "In November 2026",
    );
    expect(periodPhrase(p({ period: "daily" }), "2026-12-02")).toBe("On 2 December 2026");
    expect(periodPhrase(p({ period: "yearly" }), "2026-12-02")).toBe("In 2026");
  });
});

describe("reportQuery / reportCsvFilename", () => {
  const params = parseReportParams(best, {}, today);

  it("keeps URLs short and carries the choices", () => {
    expect(reportQuery(best, params)).toBe("");
    expect(reportQuery(best, params, { period: "weekly", sort: "revenue", category: "c1" })).toBe(
      "?period=weekly&category=c1&sort=revenue",
    );
    expect(reportQuery(best, params, { period: "daily", date: "2026-11-20" })).toBe(
      "?period=daily&date=2026-11-20",
    );
    expect(
      reportQuery(best, params, { period: "custom", from: "2026-11-01", to: "2026-11-15" }),
    ).toBe("?period=custom&from=2026-11-01&to=2026-11-15");
    // Choices that don't belong to a report are left out.
    expect(reportQuery(restock, params, { action: "HOLD", period: "weekly" })).toBe("?action=HOLD");
    expect(reportQuery(requested, params, { status: "ALL" })).toBe("?status=ALL");
    expect(reportQuery(daily, parseReportParams(daily, {}, today))).toBe("");
  });

  it('keeps "Show all" in the URL', () => {
    expect(reportQuery(best, params, { showAll: true })).toBe("?show=all");
    const restockParams = parseReportParams(restock, {}, today);
    expect(reportQuery(restock, restockParams, { showAll: true, action: "HOLD" })).toBe(
      "?action=HOLD&show=all",
    );
  });

  it("names the export after the report and its dates", () => {
    const nov = { start: at("2026-11-01T00:00:00Z"), end: at("2026-12-01T00:00:00Z") };
    expect(reportCsvFilename("best-sellers", nov, ACCRA)).toBe(
      "best-sellers-2026-11-01_2026-11-30.csv",
    );
    expect(reportCsvFilename("restock-suggestions", null, ACCRA, NOW)).toBe(
      "restock-suggestions-2026-12-02.csv",
    );
  });
});

describe("short tables (client decision, Dec 2026)", () => {
  it("reads ?show=all, and nothing else, as Show all", () => {
    expect(parseReportParams(restock, { show: "all" }, today).showAll).toBe(true);
    expect(parseReportParams(best, { show: " all " }, today).showAll).toBe(true);
    expect(parseReportParams(restock, { show: ["all", "x"] }, today).showAll).toBe(true);
    for (const show of [undefined, "", "ALL", "1", "true", "50"]) {
      expect(parseReportParams(restock, { show }, today).showAll).toBe(false);
    }
  });

  it("shows the top 10 unless Show all", () => {
    const rows = Array.from({ length: 120 }, (_, i) => i);
    expect(REPORT_PREVIEW_ROWS).toBe(10);
    const top = previewRows(rows, false);
    expect(top.shown).toEqual(rows.slice(0, 10));
    expect(top.hidden).toBe(110);
    expect(previewRows(rows, true)).toEqual({ shown: rows, hidden: 0 });
    expect(previewRows(rows.slice(0, 10), false)).toEqual({ shown: rows.slice(0, 10), hidden: 0 });
    expect(previewRows([], false)).toEqual({ shown: [], hidden: 0 });
  });
});
