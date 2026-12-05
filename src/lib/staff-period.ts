import { parseDateRange } from "@/lib/date-filter";
import { type DateRange, DEFAULT_TIME_ZONE, getPeriodRange } from "@/lib/dates";

/**
 * Periods on a person's Staff page (client decision, Dec 2026). Pure, so the
 * page, the print header and the tests agree.
 *
 * - today       — today (the default)
 * - thisWeek    — Monday to Sunday of this week
 * - thisMonth   — the whole calendar month
 * - monthToDate — the 1st of this month up to the end of today
 * - custom      — ?from=…&to=… read by the shared date parser (lib/date-filter.ts);
 *                 an unusable range falls back to Today.
 */

export const STAFF_PERIODS = ["today", "thisWeek", "thisMonth", "monthToDate", "custom"] as const;
export type StaffPeriodKey = (typeof STAFF_PERIODS)[number];

export const STAFF_PERIOD_LABELS: Readonly<Record<StaffPeriodKey, string>> = {
  today: "Today",
  thisWeek: "This week",
  thisMonth: "This month",
  monthToDate: "This month so far",
  custom: "Custom range",
};

export type StaffPeriod = { key: StaffPeriodKey; from: string; to: string };

const first = (v: unknown) => (Array.isArray(v) ? v[0] : v);

/** Reads ?period / ?from / ?to. Anything unknown or unusable means Today. */
export function parseStaffPeriod(
  input: Record<string, string | string[] | undefined>,
  { today }: { today: string },
): StaffPeriod {
  const raw = first(input.period);
  const key = (STAFF_PERIODS as readonly string[]).includes(String(raw))
    ? (raw as StaffPeriodKey)
    : "today";
  if (key !== "custom") return { key, from: "", to: "" };
  const { from, to } = parseDateRange(input.from, input.to, { today });
  if (!from && !to) return { key: "today", from: "", to: "" };
  return { key, from: from || to, to: to || today };
}

/** Half-open UTC range of a period in the business time zone. */
export function staffPeriodRange(
  period: StaffPeriod,
  timeZone: string = DEFAULT_TIME_ZONE,
  now: Date = new Date(),
): DateRange {
  switch (period.key) {
    case "today":
    case "thisWeek":
    case "thisMonth":
      return getPeriodRange(period.key, timeZone, { now });
    case "monthToDate": {
      const month = getPeriodRange("thisMonth", timeZone, { now });
      const today = getPeriodRange("today", timeZone, { now });
      return { start: month.start, end: today.end };
    }
    case "custom":
      return getPeriodRange("custom", timeZone, { from: period.from, to: period.to });
  }
}

/** "Today", "This week", … or "1 Dec 2026 – 5 Dec 2026" for a custom range. */
export function staffPeriodLabel(
  period: StaffPeriod,
  formatDay: (isoDate: string) => string = (d) => d,
): string {
  if (period.key !== "custom") return STAFF_PERIOD_LABELS[period.key];
  return period.from === period.to
    ? formatDay(period.from)
    : `${formatDay(period.from)} – ${formatDay(period.to)}`;
}

/** "?period=custom&from=…&to=…", leaving defaults out. */
export function staffPeriodQuery(period: StaffPeriod): string {
  if (period.key === "today") return "";
  const q = new URLSearchParams({ period: period.key });
  if (period.key === "custom") {
    q.set("from", period.from);
    q.set("to", period.to);
  }
  return `?${q}`;
}
