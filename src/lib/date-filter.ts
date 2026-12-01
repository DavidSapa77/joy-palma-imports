import { DEFAULT_TIME_ZONE, getPeriodRange } from "@/lib/dates";

/**
 * Date-range filters kept in list URLs (?from=…&to=…): stock-in history,
 * adjustments, movement ledger, sales, customer requests. One parser for all
 * of them, so a bad value can never crash a page: it is ignored and the date
 * filter is reset (both ends), and the list shows everything again.
 *
 * Dates are inclusive "yyyy-MM-dd" calendar days in the business time zone.
 */

/** Nothing in the business is older than this; earlier dates are typos. */
export const EARLIEST_FILTER_DATE = "2000-01-01";

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

/**
 * A real calendar date written "yyyy-MM-dd". Date.parse alone accepts
 * impossible days such as "2026-02-30" (it rolls them over to March), so the
 * parsed date must print back as the same text.
 */
export function isIsoDate(value: unknown): value is string {
  if (typeof value !== "string" || !ISO_DATE.test(value)) return false;
  const time = Date.parse(`${value}T00:00:00Z`);
  return !Number.isNaN(time) && new Date(time).toISOString().slice(0, 10) === value;
}

export type DateRangeFilter = { from: string; to: string };

export type DateRangeParse = DateRangeFilter & {
  /** Something was given but couldn't be used, so the date filter was reset. */
  reset: boolean;
};

const firstValue = (value: unknown) => (Array.isArray(value) ? value[0] : value);
const given = (value: unknown) => typeof value === "string" && value.trim() !== "";

/**
 * Reads ?from / ?to. Either end may be left out. The whole date filter is
 * reset (both ends "") when:
 * - a value isn't a real date ("2026-02-30", "yesterday", "2026-1-5");
 * - a date is before 2000-01-01;
 * - the end is before the start;
 * - the range starts after today (it could only ever be empty).
 */
export function parseDateRange(
  rawFrom: unknown,
  rawTo: unknown,
  { today }: { today: string },
): DateRangeParse {
  const fromValue = firstValue(rawFrom);
  const toValue = firstValue(rawTo);
  const from = given(fromValue) ? String(fromValue).trim() : "";
  const to = given(toValue) ? String(toValue).trim() : "";
  const none = { from: "", to: "" };
  if (!from && !to) return { ...none, reset: false };

  const valid = (d: string) => d === "" || (isIsoDate(d) && d >= EARLIEST_FILTER_DATE);
  if (!valid(from) || !valid(to)) return { ...none, reset: true };
  if (from && to && to < from) return { ...none, reset: true };
  if (from && from > today) return { ...none, reset: true };
  return { from, to, reset: false };
}

/**
 * Half-open UTC range for a parsed filter, as a Prisma date condition, or
 * null when there is no date filter. Only "to" → everything up to that day;
 * only "from" → from that day to today. Never throws: anything unusable
 * means no date filter.
 */
export function dateRangeWhere(
  { from, to }: DateRangeFilter,
  { timeZone = DEFAULT_TIME_ZONE, today }: { timeZone?: string; today: string },
): { gte: Date; lt: Date } | null {
  if (!from && !to) return null;
  try {
    const range = getPeriodRange("custom", timeZone, {
      from: from || EARLIEST_FILTER_DATE,
      to: to || (from > today ? from : today),
    });
    return { gte: range.start, lt: range.end };
  } catch {
    return null;
  }
}
