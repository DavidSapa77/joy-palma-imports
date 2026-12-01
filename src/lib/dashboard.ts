import type { PeriodPreset } from "@/lib/dates";

/**
 * Dashboard (UI spec §4.3): the period and trend choices kept in the URL
 * (?period=…&trend=…), the greeting and the KPI change arrows. Pure, so the
 * page and the tests share the rules.
 */

export const DASHBOARD_PERIODS = [
  "today",
  "thisWeek",
  "thisMonth",
  "lastMonth",
  "thisYear",
] as const satisfies readonly PeriodPreset[];
export type DashboardPeriod = (typeof DASHBOARD_PERIODS)[number];

export const DASHBOARD_PERIOD_LABELS: Readonly<Record<DashboardPeriod, string>> = {
  today: "Today",
  thisWeek: "This week",
  thisMonth: "This month",
  lastMonth: "Last month",
  thisYear: "This year",
};

/** "vs yesterday", "vs last week"… for the KPI cards. */
export const PREVIOUS_PERIOD_LABELS: Readonly<Record<DashboardPeriod, string>> = {
  today: "vs yesterday",
  thisWeek: "vs last week",
  thisMonth: "vs last month",
  lastMonth: "vs the month before",
  thisYear: "vs last year",
};

export const DEFAULT_DASHBOARD_PERIOD: DashboardPeriod = "thisMonth";

export const TREND_VIEWS = ["30d", "12m"] as const;
export type TrendView = (typeof TREND_VIEWS)[number];
export const TREND_VIEW_LABELS: Readonly<Record<TrendView, string>> = {
  "30d": "30 days",
  "12m": "12 months",
};
export const DEFAULT_TREND_VIEW: TrendView = "30d";

export type DashboardParams = { period: DashboardPeriod; trend: TrendView };

const first = (value: unknown) => (Array.isArray(value) ? value[0] : value);
const oneOf = <T extends string>(values: readonly T[], value: unknown, fallback: T): T =>
  typeof value === "string" && (values as readonly string[]).includes(value)
    ? (value as T)
    : fallback;

/** Reads ?period and ?trend; anything unknown falls back to the defaults (never an error). */
export function parseDashboardParams(searchParams: Record<string, unknown>): DashboardParams {
  return {
    period: oneOf(DASHBOARD_PERIODS, first(searchParams.period), DEFAULT_DASHBOARD_PERIOD),
    trend: oneOf(TREND_VIEWS, first(searchParams.trend), DEFAULT_TREND_VIEW),
  };
}

/** The dashboard URL for a choice; defaults are left out to keep URLs short. */
export function dashboardHref(params: DashboardParams): string {
  const query = new URLSearchParams();
  if (params.period !== DEFAULT_DASHBOARD_PERIOD) query.set("period", params.period);
  if (params.trend !== DEFAULT_TREND_VIEW) query.set("trend", params.trend);
  const text = query.toString();
  return text ? `/dashboard?${text}` : "/dashboard";
}

/** "Good morning" before 12:00, "Good afternoon" before 17:00, else "Good evening" — business time. */
export function greeting(now: Date, timeZone: string): string {
  const hour = Number(
    new Intl.DateTimeFormat("en-GB", { hour: "2-digit", hourCycle: "h23", timeZone }).format(now),
  );
  if (hour < 12) return "Good morning";
  if (hour < 17) return "Good afternoon";
  return "Good evening";
}

/** "Olu Owner" → "Olu". */
export function firstName(name: string): string {
  return name.trim().split(/\s+/)[0] ?? name;
}

export type ChangeDirection = "up" | "down" | "flat" | "none";

/** ▲ green / ▼ red / flat; "none" (shown as "—") when there is nothing to compare with. */
export function changeDirection(changePct: number | null): ChangeDirection {
  if (changePct === null) return "none";
  if (changePct > 0) return "up";
  if (changePct < 0) return "down";
  return "flat";
}

/** "+12.5%", "−3%", "0%", "—". */
export function formatChange(changePct: number | null): string {
  if (changePct === null) return "—";
  const abs = Math.abs(changePct).toLocaleString("en-GB", { maximumFractionDigits: 1 });
  if (changePct > 0) return `+${abs}%`;
  if (changePct < 0) return `−${abs}%`;
  return "0%";
}

/** "Not selling" card: in stock and no sale for at least this many days. */
export const NOT_SELLING_DAYS = 30;

const MONTH_NAMES = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
] as const;

/** Trend keys: "2026-11-05" → "5 Nov"; "2026-11" → "Nov 2026" ("Nov" with `short`). */
export function trendKeyLabel(key: string, short = false): string {
  const [year, month, day] = key.split("-");
  const name = MONTH_NAMES[Number(month) - 1] ?? month;
  if (day) return `${Number(day)} ${name}`;
  return short ? `${name}` : `${name} ${year}`;
}
