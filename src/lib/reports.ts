import type { RequestStatus } from "@prisma/client";

import { dateRangeWhere, parseDateRange } from "@/lib/date-filter";
import { getPeriodRange, toBusinessDate, type DateRange, type PeriodPreset } from "@/lib/dates";
import { type Access, can, type Permission } from "@/lib/permissions";
import { RESTOCK_ACTIONS, type RestockAction } from "@/lib/report-math";
import { REQUEST_STATUSES } from "@/lib/request-rules";

/**
 * Reports hub and report pages (UI spec §4.13): which reports exist, who may
 * open them, and the choices kept in the URL. Pure, so pages, the CSV
 * export route and the tests share one parser.
 */

export const REPORT_SLUGS = [
  "best-sellers",
  "slow-movers",
  "monthly-summary",
  "seasonality",
  "categories",
  "most-requested",
  "restock-suggestions",
  "staff-activity",
] as const;
export type ReportSlug = (typeof REPORT_SLUGS)[number];

export type ReportIcon =
  "trophy" | "hourglass" | "calendar" | "sun" | "shapes" | "message" | "package" | "users";

export type ReportDefinition = {
  slug: ReportSlug;
  title: string;
  description: string;
  icon: ReportIcon;
  /** Needed on top of report.revenue (the /reports guard). */
  permission: Permission;
  /** Which period control the page shows. */
  periodKind: "range" | "year" | "none";
  defaultPeriod: ReportPeriod;
};

export const REPORTS: readonly ReportDefinition[] = [
  {
    slug: "best-sellers",
    title: "Best Sellers",
    description: "What sells most — by units, revenue or profit.",
    icon: "trophy",
    permission: "report.revenue",
    periodKind: "range",
    defaultPeriod: "thisMonth",
  },
  {
    slug: "slow-movers",
    title: "Slow Movers",
    description: "Stock that isn't selling, and the money tied up in it.",
    icon: "hourglass",
    permission: "report.revenue",
    periodKind: "range",
    defaultPeriod: "last90Days",
  },
  {
    slug: "monthly-summary",
    title: "Monthly Summary",
    description: "Revenue, cost of goods and gross profit, month by month.",
    icon: "calendar",
    permission: "report.revenue",
    periodKind: "range",
    defaultPeriod: "last12Months",
  },
  {
    slug: "seasonality",
    title: "Seasonality",
    description: "Which months each product sells in.",
    icon: "sun",
    permission: "report.revenue",
    periodKind: "year",
    defaultPeriod: "last12Months",
  },
  {
    slug: "categories",
    title: "Categories",
    description: "Units, revenue and profit for each category.",
    icon: "shapes",
    permission: "report.revenue",
    periodKind: "range",
    defaultPeriod: "thisMonth",
  },
  {
    slug: "most-requested",
    title: "Most Requested",
    description: "What customers ask for that you don't have.",
    icon: "message",
    permission: "request.view",
    periodKind: "range",
    defaultPeriod: "last90Days",
  },
  {
    slug: "restock-suggestions",
    title: "Restock Suggestions",
    description: "What to import more of — and what to stop buying.",
    icon: "package",
    permission: "report.revenue",
    periodKind: "none",
    defaultPeriod: "thisMonth",
  },
  {
    slug: "staff-activity",
    title: "Staff Activity",
    description: "Sales, revenue and voids recorded by each staff member.",
    icon: "users",
    permission: "report.staff",
    periodKind: "range",
    defaultPeriod: "thisMonth",
  },
];

export function reportBySlug(slug: string): ReportDefinition | undefined {
  return REPORTS.find((r) => r.slug === slug);
}

/** May this user open this report? (report.revenue for /reports, plus the report's own permission.) */
export function canOpenReport(role: Access | null | undefined, report: ReportDefinition): boolean {
  return can(role, "report.revenue") && can(role, report.permission);
}

/** The hub: only the reports this user may open. */
export function reportsFor(role: Access | null | undefined): ReportDefinition[] {
  return REPORTS.filter((r) => canOpenReport(role, r));
}

// ---------------------------------------------------------------------------
// Period picker (UI spec §4.13)

export const REPORT_PERIODS = [
  "thisWeek",
  "thisMonth",
  "lastMonth",
  "thisQuarter",
  "thisYear",
  "last12Months",
  "last90Days",
  "custom",
] as const;
export type ReportPeriod = (typeof REPORT_PERIODS)[number];

export const REPORT_PERIOD_LABELS: Readonly<Record<ReportPeriod, string>> = {
  thisWeek: "This week",
  thisMonth: "This month",
  lastMonth: "Last month",
  thisQuarter: "This quarter",
  thisYear: "This year",
  last12Months: "Last 12 months",
  last90Days: "Last 90 days",
  custom: "Custom",
};

export const BEST_SELLER_SORT_PARAMS = ["quantity", "revenue", "profit"] as const;
export type BestSellerSortParam = (typeof BEST_SELLER_SORT_PARAMS)[number];

export type ReportParams = {
  period: ReportPeriod;
  /** Custom range, inclusive "yyyy-MM-dd" (lib/date-filter.ts); "" otherwise. */
  from: string;
  to: string;
  /** A custom range was given but couldn't be used, so the default period applies. */
  reset: boolean;
  category: string;
  sort: BestSellerSortParam;
  status: RequestStatus | "ALL";
  action: RestockAction | "";
  /** Seasonality: a calendar year, or 0 for the last 12 months. */
  year: number;
  /** "Show all" rows of a long report (`?show=all`); otherwise only the top ones (REPORT_PREVIEW_ROWS). */
  showAll: boolean;
};

const first = (value: unknown) => (Array.isArray(value) ? value[0] : value);
const text = (value: unknown) => {
  const v = first(value);
  return typeof v === "string" ? v.trim() : "";
};
const oneOf = <T extends string>(values: readonly T[], value: unknown, fallback: T): T => {
  const v = text(value);
  return (values as readonly string[]).includes(v) ? (v as T) : fallback;
};

/**
 * Reads a report's URL. Anything unknown falls back to the report's default —
 * never an error. A custom range goes through the shared date parser; if it
 * is unusable (impossible date, end before start, …) the default period is
 * used and `reset` is set so the page can say so.
 */
export function parseReportParams(
  report: ReportDefinition,
  input: Record<string, unknown>,
  { today }: { today: string },
): ReportParams {
  let period = oneOf(REPORT_PERIODS, input.period, report.defaultPeriod);
  let from = "";
  let to = "";
  let reset = false;
  if (period === "custom") {
    const parsed = parseDateRange(input.from, input.to, { today });
    if (parsed.reset || (!parsed.from && !parsed.to)) {
      period = report.defaultPeriod;
      reset = true;
    } else {
      from = parsed.from;
      to = parsed.to;
    }
  }
  const category = text(input.category);
  const yearText = text(input.year);
  const thisYear = Number(today.slice(0, 4));
  const year =
    /^\d{4}$/.test(yearText) && Number(yearText) >= 2000 && Number(yearText) <= thisYear
      ? Number(yearText)
      : 0;
  return {
    period,
    from,
    to,
    reset,
    category: /^[a-z0-9]{1,64}$/i.test(category) ? category : "",
    sort: oneOf(BEST_SELLER_SORT_PARAMS, input.sort, "quantity"),
    status: oneOf([...REQUEST_STATUSES, "ALL"] as const, input.status, "OPEN"),
    action: oneOf([...RESTOCK_ACTIONS, ""] as const, input.action, ""),
    year,
    showAll: hasRowPreview(report) && text(input.show) === "all",
  };
}

// ---------------------------------------------------------------------------
// Long lists on slow connections (Task 10.3)

/**
 * Restock Suggestions and Most Requested can list hundreds of rows (every
 * product, every requested item). On a slow phone connection the page shows
 * only the top rows unless the user picks "Show all" (kept in the URL as
 * `?show=all`). The CSV export always has every row.
 */
export const REPORT_PREVIEW_ROWS = 50;

export function hasRowPreview(report: Pick<ReportDefinition, "slug">): boolean {
  return report.slug === "restock-suggestions" || report.slug === "most-requested";
}

/** The rows to render: all of them, or the first REPORT_PREVIEW_ROWS; `hidden` = how many were left out. */
export function previewRows<T>(rows: T[], showAll: boolean): { shown: T[]; hidden: number } {
  if (showAll || rows.length <= REPORT_PREVIEW_ROWS) return { shown: rows, hidden: 0 };
  return { shown: rows.slice(0, REPORT_PREVIEW_ROWS), hidden: rows.length - REPORT_PREVIEW_ROWS };
}

const DAY_MS = 24 * 60 * 60 * 1000;

/** The UTC range a report covers (business time zone). */
export function reportRange(
  params: Pick<ReportParams, "period" | "from" | "to">,
  timeZone: string,
  { now = new Date(), today }: { now?: Date; today: string },
): DateRange {
  if (params.period === "custom") {
    const where = dateRangeWhere(params, { timeZone, today });
    if (where) return { start: where.gte, end: where.lt };
    return getPeriodRange("thisMonth", timeZone, { now });
  }
  if (params.period === "last90Days") {
    // The 90 business days up to and including today.
    const d = toBusinessDate(now, timeZone);
    const iso = (x: Date) => x.toISOString().slice(0, 10);
    return getPeriodRange("custom", timeZone, {
      from: iso(new Date(Date.UTC(d.year, d.month - 1, d.day - 89))),
      to: iso(new Date(Date.UTC(d.year, d.month - 1, d.day))),
    });
  }
  return getPeriodRange(params.period satisfies PeriodPreset, timeZone, { now });
}

/** Last day of a half-open range, for labels ("1 Nov 2026 – 30 Nov 2026"). */
export function lastDayOf(range: DateRange): Date {
  return new Date(range.end.getTime() - DAY_MS / 2);
}

/**
 * The query string for a report URL with some choices changed; defaults are
 * left out to keep URLs short. Custom dates are kept only for "custom".
 */
export function reportQuery(
  report: ReportDefinition,
  params: ReportParams,
  changes: Partial<ReportParams> = {},
): string {
  const next = { ...params, ...changes };
  const query = new URLSearchParams();
  if (report.periodKind === "range" && next.period !== report.defaultPeriod) {
    query.set("period", next.period);
  }
  if (report.periodKind === "range" && next.period === "custom") {
    if (next.from) query.set("from", next.from);
    if (next.to) query.set("to", next.to);
  }
  if (report.periodKind === "year" && next.year) query.set("year", String(next.year));
  if (next.category) query.set("category", next.category);
  if (report.slug === "best-sellers" && next.sort !== "quantity") query.set("sort", next.sort);
  if (report.slug === "most-requested" && next.status !== "OPEN") query.set("status", next.status);
  if (report.slug === "restock-suggestions" && next.action) query.set("action", next.action);
  if (hasRowPreview(report) && next.showAll) query.set("show", "all");
  const textQuery = query.toString();
  return textQuery ? `?${textQuery}` : "";
}

/** "best-sellers-2026-11-01_2026-11-30.csv" — the dates in the business time zone. */
export function reportCsvFilename(
  slug: ReportSlug,
  range: DateRange | null,
  timeZone: string,
  now: Date = new Date(),
): string {
  const iso = (d: Date) => {
    const c = toBusinessDate(d, timeZone);
    return `${c.year}-${String(c.month).padStart(2, "0")}-${String(c.day).padStart(2, "0")}`;
  };
  if (!range) return `${slug}-${iso(now)}.csv`;
  return `${slug}-${iso(range.start)}_${iso(lastDayOf(range))}.csv`;
}
