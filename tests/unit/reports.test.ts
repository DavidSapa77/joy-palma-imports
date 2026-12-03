import type { Role } from "@prisma/client";
import { describe, expect, it } from "vitest";

import {
  canOpenReport,
  parseReportParams,
  reportBySlug,
  reportCsvFilename,
  reportQuery,
  reportRange,
  reportsFor,
  REPORTS,
} from "@/lib/reports";
import { roleAccess } from "@/lib/permissions";

/** Role defaults as access (no per-user overrides); null/undefined stay signed out. */
const acc = (role: Role | null | undefined) => (role ? roleAccess(role) : role);

const ACCRA = "Africa/Accra";
const NOW = new Date("2026-12-02T10:00:00Z");
const today = { today: "2026-12-02" };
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
    expect(reportsFor(acc("MANAGER"))).toHaveLength(8);
  });

  it("hides Staff Activity from the Viewer (report.staff)", () => {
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
  });

  it("gives Sales Staff nothing", () => {
    expect(reportsFor(acc("SALES"))).toEqual([]);
    expect(REPORTS.some((r) => canOpenReport(acc("SALES"), r))).toBe(false);
    expect(reportsFor(acc(null))).toEqual([]);
  });

  it("knows only the eight reports", () => {
    expect(reportBySlug("profit-and-loss")).toBeUndefined();
  });
});

describe("parseReportParams", () => {
  it("uses each report's defaults", () => {
    expect(parseReportParams(best, {}, today)).toEqual({
      period: "thisMonth",
      from: "",
      to: "",
      reset: false,
      category: "",
      sort: "quantity",
      status: "OPEN",
      action: "",
      year: 0,
    });
    expect(parseReportParams(slow, {}, today).period).toBe("last90Days");
    expect(parseReportParams(reportBySlug("monthly-summary")!, {}, today).period).toBe(
      "last12Months",
    );
  });

  it("reads every preset and choice", () => {
    for (const period of [
      "thisWeek",
      "thisMonth",
      "lastMonth",
      "thisQuarter",
      "thisYear",
      "last12Months",
      "last90Days",
    ]) {
      expect(parseReportParams(best, { period }, today).period).toBe(period);
    }
    expect(
      parseReportParams(
        best,
        { sort: "profit", category: "cmx123abc", status: "DISMISSED", action: "SEASONAL" },
        today,
      ),
    ).toMatchObject({
      sort: "profit",
      category: "cmx123abc",
      status: "DISMISSED",
      action: "SEASONAL",
    });
    expect(parseReportParams(requested, { status: "ALL" }, today).status).toBe("ALL");
  });

  it("takes a custom range through the shared date parser", () => {
    expect(
      parseReportParams(best, { period: "custom", from: "2026-11-01", to: "2026-11-15" }, today),
    ).toMatchObject({ period: "custom", from: "2026-11-01", to: "2026-11-15", reset: false });
    // Only a start: up to today.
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
        period: "thisMonth",
        from: "",
        to: "",
        reset: true,
      });
    }
  });

  it("ignores anything unknown instead of failing", () => {
    expect(
      parseReportParams(
        best,
        {
          period: "forever",
          sort: "margin",
          category: "'; DROP TABLE",
          status: "LOST",
          action: "PANIC",
          year: "1066",
        },
        today,
      ),
    ).toMatchObject({
      period: "thisMonth",
      sort: "quantity",
      category: "",
      status: "OPEN",
      action: "",
      year: 0,
      reset: false,
    });
    expect(parseReportParams(best, { period: ["lastMonth", "thisYear"] }, today).period).toBe(
      "lastMonth",
    );
  });

  it("reads a seasonality year up to this one", () => {
    expect(parseReportParams(seasonality, { year: "2025" }, today).year).toBe(2025);
    expect(parseReportParams(seasonality, { year: "2027" }, today).year).toBe(0);
    expect(parseReportParams(seasonality, { year: "25" }, today).year).toBe(0);
  });
});

describe("reportRange", () => {
  const range = (input: Record<string, string>) =>
    reportRange(parseReportParams(best, input, today), ACCRA, { now: NOW, ...today });

  it("turns presets into business-time-zone ranges", () => {
    expect(range({})).toEqual({
      start: at("2026-12-01T00:00:00Z"),
      end: at("2027-01-01T00:00:00Z"),
    });
    expect(range({ period: "lastMonth" })).toEqual({
      start: at("2026-11-01T00:00:00Z"),
      end: at("2026-12-01T00:00:00Z"),
    });
    expect(range({ period: "thisQuarter" }).start).toEqual(at("2026-10-01T00:00:00Z"));
    expect(range({ period: "last12Months" }).start).toEqual(at("2026-01-01T00:00:00Z"));
    expect(range({ period: "thisWeek" })).toEqual({
      start: at("2026-11-30T00:00:00Z"), // Monday
      end: at("2026-12-07T00:00:00Z"),
    });
  });

  it("covers the last 90 days including today", () => {
    expect(range({ period: "last90Days" })).toEqual({
      start: at("2026-09-04T00:00:00Z"),
      end: at("2026-12-03T00:00:00Z"),
    });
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
});

describe("reportQuery / reportCsvFilename", () => {
  const params = parseReportParams(best, {}, today);

  it("keeps URLs short and carries the choices", () => {
    expect(reportQuery(best, params)).toBe("");
    expect(
      reportQuery(best, params, { period: "lastMonth", sort: "revenue", category: "c1" }),
    ).toBe("?period=lastMonth&category=c1&sort=revenue");
    expect(
      reportQuery(best, params, { period: "custom", from: "2026-11-01", to: "2026-11-15" }),
    ).toBe("?period=custom&from=2026-11-01&to=2026-11-15");
    // Choices that don't belong to a report are left out.
    expect(reportQuery(restock, params, { action: "HOLD", period: "lastMonth" })).toBe(
      "?action=HOLD",
    );
    expect(reportQuery(seasonality, params, { year: 2025, period: "lastMonth" })).toBe(
      "?year=2025",
    );
    expect(reportQuery(requested, params, { status: "ALL" })).toBe("?period=thisMonth&status=ALL");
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
