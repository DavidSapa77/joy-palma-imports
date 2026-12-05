import { dateRangeWhere, isIsoDate, parseDateRange } from "@/lib/date-filter";
import { getPeriodRange, toBusinessDate, type DateRange } from "@/lib/dates";
import { type Access, can, type Permission } from "@/lib/permissions";
import { RESTOCK_ACTIONS, type RestockAction } from "@/lib/report-math";
import { REQUEST_STATUS_FILTERS, type RequestStatusFilter } from "@/lib/request-rules";

/**
 * Reports hub and report pages (UI spec §4.13): which reports exist, who may
 * open them, and the choices kept in the URL. Pure, so pages, the CSV
 * export route and the tests share one parser.
 */

export const REPORT_SLUGS = [
  "daily",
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
  | "receipt"
  | "trophy"
  | "hourglass"
  | "calendar"
  | "sun"
  | "shapes"
  | "message"
  | "package"
  | "users";

export type ReportDefinition = {
  slug: ReportSlug;
  title: string;
  description: string;
  icon: ReportIcon;
  /** Needed on top of report.revenue (the /reports guard). */
  permission: Permission;
  /** "range": the shared period choice; "none": Restock Suggestions (always the last 60 days). */
  periodKind: "range" | "none";
  defaultPeriod: ReportPeriod;
};

export const REPORTS: readonly ReportDefinition[] = [
  {
    // Client decision (Dec 2026): the end-of-day closing sheet, Owner and Manager.
    slug: "daily",
    title: "Daily report",
    description: "The closing sheet: money, sales, payment methods, staff and products sold.",
    icon: "receipt",
    permission: "report.staff",
    periodKind: "range",
    defaultPeriod: "daily",
  },
  {
    slug: "best-sellers",
    title: "Best Sellers",
    description: "What sells most — by units, revenue or profit.",
    icon: "trophy",
    permission: "report.revenue",
    periodKind: "range",
    defaultPeriod: "monthly",
  },
  {
    slug: "slow-movers",
    title: "Slow Movers",
    description: "Stock that isn't selling, and the money tied up in it.",
    icon: "hourglass",
    permission: "report.revenue",
    periodKind: "range",
    defaultPeriod: "monthly",
  },
  {
    slug: "monthly-summary",
    title: "Monthly Summary",
    description: "Revenue, cost of goods and gross profit, month by month.",
    icon: "calendar",
    permission: "report.revenue",
    periodKind: "range",
    defaultPeriod: "yearly",
  },
  {
    slug: "seasonality",
    title: "Seasonality",
    description: "Which months each product sells in.",
    icon: "sun",
    permission: "report.revenue",
    periodKind: "range",
    defaultPeriod: "yearly",
  },
  {
    slug: "categories",
    title: "Categories",
    description: "Units, revenue and profit for each category.",
    icon: "shapes",
    permission: "report.revenue",
    periodKind: "range",
    defaultPeriod: "monthly",
  },
  {
    slug: "most-requested",
    title: "Most Requested",
    description: "What customers ask for that you don't have.",
    icon: "message",
    permission: "request.view",
    periodKind: "range",
    defaultPeriod: "monthly",
  },
  {
    slug: "restock-suggestions",
    title: "Restock Suggestions",
    description: "What to import more of — and what to stop buying.",
    icon: "package",
    permission: "report.revenue",
    periodKind: "none",
    defaultPeriod: "monthly",
  },
  {
    slug: "staff-activity",
    title: "Staff Activity",
    description: "Sales, revenue and voids recorded by each staff member.",
    icon: "users",
    permission: "report.staff",
    periodKind: "range",
    defaultPeriod: "monthly",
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
// Period (client decision, Dec 2026): the same simple choice on every report.

export const REPORT_PERIODS = ["daily", "weekly", "monthly", "yearly", "custom"] as const;
export type ReportPeriod = (typeof REPORT_PERIODS)[number];

export const REPORT_PERIOD_LABELS: Readonly<Record<ReportPeriod, string>> = {
  daily: "Daily",
  weekly: "Weekly",
  monthly: "Monthly",
  yearly: "Yearly",
  custom: "Custom",
};

const MONTHS_LONG = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];
const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

type Ymd = { y: number; m: number; d: number };
const ymd = (iso: string): Ymd => {
  const [y, m, d] = iso.split("-").map(Number);
  return { y: y!, m: m!, d: d! };
};
/** Calendar arithmetic on plain dates (overflow rolls over: month 13 → next January). */
const isoOf = (y: number, m: number, d: number) =>
  new Date(Date.UTC(y, m - 1, d)).toISOString().slice(0, 10);
const shortDay = (iso: string, withYear = true) => {
  const { y, m, d } = ymd(iso);
  return `${d} ${MONTHS_LONG[m - 1]!.slice(0, 3)}${withYear ? ` ${y}` : ""}`;
};

/**
 * The calendar days a period covers, inclusive ("yyyy-MM-dd"): the day, the
 * Monday–Sunday week, the month or the year that contains `date`.
 */
export function periodBounds(
  period: Exclude<ReportPeriod, "custom">,
  date: string,
): { from: string; to: string } {
  const { y, m, d } = ymd(date);
  switch (period) {
    case "daily":
      return { from: date, to: date };
    case "weekly": {
      const weekday = new Date(Date.UTC(y, m - 1, d)).getUTCDay(); // 0 = Sunday
      const back = (weekday + 6) % 7; // days since Monday
      return { from: isoOf(y, m, d - back), to: isoOf(y, m, d - back + 6) };
    }
    case "monthly":
      return { from: isoOf(y, m, 1), to: isoOf(y, m + 1, 0) };
    case "yearly":
      return { from: isoOf(y, 1, 1), to: isoOf(y, 12, 31) };
  }
}

/** The same period one step earlier (-1) or later (+1): previous day, week, month or year. */
export function shiftPeriodDate(
  period: Exclude<ReportPeriod, "custom">,
  date: string,
  step: -1 | 1,
): string {
  const { y, m, d } = ymd(date);
  switch (period) {
    case "daily":
      return isoOf(y, m, d + step);
    case "weekly":
      return isoOf(y, m, d + 7 * step);
    case "monthly":
      return isoOf(y, m + step, 1);
    case "yearly":
      return isoOf(y + step, 1, 1);
  }
}

/** The days a report's choices cover (custom: the typed range). */
export function reportBounds(
  params: Pick<ReportParams, "period" | "date" | "from" | "to">,
  today: string,
): { from: string; to: string } {
  if (params.period === "custom") return { from: params.from, to: params.to || today };
  return periodBounds(params.period, params.date || today);
}

/**
 * The heading for a period: "Friday 5 December 2026", "Week of 30 Nov – 6 Dec 2026",
 * "December 2026", "2026", "1 Nov – 15 Nov 2026".
 */
export function periodLabel(
  params: Pick<ReportParams, "period" | "date" | "from" | "to">,
  today: string,
): string {
  const { from, to } = reportBounds(params, today);
  const f = ymd(from);
  switch (params.period) {
    case "daily":
      return `${WEEKDAYS[new Date(Date.UTC(f.y, f.m - 1, f.d)).getUTCDay()]} ${f.d} ${MONTHS_LONG[f.m - 1]} ${f.y}`;
    case "weekly":
      return `Week of ${shortDay(from, false)} – ${shortDay(to)}`;
    case "monthly":
      return `${MONTHS_LONG[f.m - 1]} ${f.y}`;
    case "yearly":
      return String(f.y);
    case "custom":
      return from === to ? shortDay(from) : `${shortDay(from)} – ${shortDay(to)}`;
  }
}

/**
 * The period as the start of a sentence: "On 5 December 2026", "In the week of
 * 30 Nov – 6 Dec 2026", "In November 2026", "In 2026", "From 1 Nov to 15 Nov 2026".
 */
export function periodPhrase(
  params: Pick<ReportParams, "period" | "date" | "from" | "to">,
  today: string,
): string {
  const { from, to } = reportBounds(params, today);
  const f = ymd(from);
  switch (params.period) {
    case "daily":
      return `On ${f.d} ${MONTHS_LONG[f.m - 1]} ${f.y}`;
    case "weekly":
      return `In the week of ${shortDay(from, false)} – ${shortDay(to)}`;
    case "monthly":
      return `In ${MONTHS_LONG[f.m - 1]} ${f.y}`;
    case "yearly":
      return `In ${f.y}`;
    case "custom":
      return from === to ? `On ${shortDay(from)}` : `From ${shortDay(from)} to ${shortDay(to)}`;
  }
}

export const BEST_SELLER_SORT_PARAMS = ["quantity", "revenue", "profit"] as const;
export type BestSellerSortParam = (typeof BEST_SELLER_SORT_PARAMS)[number];

export type ReportParams = {
  period: ReportPeriod;
  /**
   * Daily / Weekly / Monthly / Yearly: a day in the period ("yyyy-MM-dd"), or
   * "" for today (the default, left out of the URL).
   */
  date: string;
  /** Custom range, inclusive "yyyy-MM-dd" (lib/date-filter.ts); "" otherwise. */
  from: string;
  to: string;
  /** A custom range was given but couldn't be used, so the default period applies. */
  reset: boolean;
  category: string;
  sort: BestSellerSortParam;
  status: RequestStatusFilter | "ALL";
  action: RestockAction | "";
  /** "Show all" rows (`?show=all`); otherwise only the top ones (REPORT_PREVIEW_ROWS). */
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
  return {
    period,
    date: period === "custom" ? "" : anchorDate(input, today),
    from,
    to,
    reset,
    category: /^[a-z0-9]{1,64}$/i.test(category) ? category : "",
    sort: oneOf(BEST_SELLER_SORT_PARAMS, input.sort, "quantity"),
    status: oneOf([...REQUEST_STATUS_FILTERS, "ALL"] as const, input.status, "OPEN"),
    action: oneOf([...RESTOCK_ACTIONS, ""] as const, input.action, ""),
    showAll: text(input.show) === "all",
  };
}

/**
 * The day the period is built around: ?date=yyyy-MM-dd, or (from the month and
 * year pickers) ?month=yyyy-MM / ?year=yyyy. Unusable or future dates mean
 * today, written "" so the URL stays short.
 */
function anchorDate(input: Record<string, unknown>, today: string): string {
  const date = text(input.date);
  const month = text(input.month);
  const year = text(input.year);
  const candidate = isIsoDate(date)
    ? date
    : /^\d{4}-\d{2}$/.test(month) && isIsoDate(`${month}-01`)
      ? `${month}-01`
      : /^\d{4}$/.test(year) && Number(year) >= 2000
        ? `${year}-01-01`
        : "";
  return candidate && candidate < today ? candidate : "";
}

// ---------------------------------------------------------------------------
// Short tables (client decision, Dec 2026)

/**
 * Every report page shows a short table — the top 10 — with "Show all"
 * (kept in the URL as `?show=all`). The CSV export always has every row.
 */
export const REPORT_PREVIEW_ROWS = 10;

/** The rows to render: all of them, or the first REPORT_PREVIEW_ROWS; `hidden` = how many were left out. */
export function previewRows<T>(rows: T[], showAll: boolean): { shown: T[]; hidden: number } {
  if (showAll || rows.length <= REPORT_PREVIEW_ROWS) return { shown: rows, hidden: 0 };
  return { shown: rows.slice(0, REPORT_PREVIEW_ROWS), hidden: rows.length - REPORT_PREVIEW_ROWS };
}

const DAY_MS = 24 * 60 * 60 * 1000;

/** The UTC range a report covers (business time zone). */
export function reportRange(
  params: Pick<ReportParams, "period" | "date" | "from" | "to">,
  timeZone: string,
  { today }: { now?: Date; today: string },
): DateRange {
  if (params.period === "custom") {
    const where = dateRangeWhere(params, { timeZone, today });
    if (where) return { start: where.gte, end: where.lt };
  }
  const { from, to } =
    params.period === "custom"
      ? periodBounds("monthly", today)
      : periodBounds(params.period, params.date || today);
  return getPeriodRange("custom", timeZone, { from, to });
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
  if (report.periodKind === "range" && next.period !== "custom" && next.date) {
    query.set("date", next.date);
  }
  if (next.category) query.set("category", next.category);
  if (report.slug === "best-sellers" && next.sort !== "quantity") query.set("sort", next.sort);
  if (report.slug === "most-requested" && next.status !== "OPEN") query.set("status", next.status);
  if (report.slug === "restock-suggestions" && next.action) query.set("action", next.action);
  if (next.showAll) query.set("show", "all");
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
