import { startOfBusinessDay, toBusinessDate, type DateRange } from "@/lib/dates";

/**
 * Product detail figures (UI spec §4.8). Pure and time-zone aware, so they
 * can be unit-tested without a database.
 */

/** "Units sold (30d)" and "Days of stock left" look back this many days. */
export const SALES_WINDOW_DAYS = 30;

/**
 * Days of stock left = units in stock ÷ average daily sales over the window,
 * rounded down. Null ("—") when nothing sold in the window; 0 when out of stock.
 *
 * Example: 17 in stock, 3 sold in 30 days → 17 ÷ (3/30) = 170 days.
 */
export function daysOfStockLeft(
  unitsInStock: number,
  unitsSoldInWindow: number,
  windowDays: number = SALES_WINDOW_DAYS,
): number | null {
  if (unitsSoldInWindow <= 0) return null;
  if (unitsInStock <= 0) return 0;
  // Integer maths: floor(stock × days / sold), no fractional average per day.
  return Math.floor((unitsInStock * windowDays) / unitsSoldInWindow);
}

/** "2026-11" for November 2026. */
export type MonthKey = `${number}-${string}`;

export type MonthUnits = { month: MonthKey; units: number };

const monthKey = (year: number, month: number): MonthKey =>
  `${year}-${String(month).padStart(2, "0")}` as MonthKey;

/** The last `count` calendar months in the business time zone, oldest first, ending with the current one. */
export function lastMonthKeys(now: Date, timeZone: string, count = 12): MonthKey[] {
  const today = toBusinessDate(now, timeZone);
  return Array.from({ length: count }, (_, i) => {
    const d = new Date(Date.UTC(today.year, today.month - 1 - (count - 1 - i), 1));
    return monthKey(d.getUTCFullYear(), d.getUTCMonth() + 1);
  });
}

/** UTC range covering those months: [00:00 on the 1st of the first month, 00:00 on the 1st of next month). */
export function lastMonthsRange(now: Date, timeZone: string, count = 12): DateRange {
  const today = toBusinessDate(now, timeZone);
  return {
    start: startOfBusinessDay(
      { year: today.year, month: today.month - (count - 1), day: 1 },
      timeZone,
    ),
    end: startOfBusinessDay({ year: today.year, month: today.month + 1, day: 1 }, timeZone),
  };
}

/**
 * Units sold per calendar month (business time zone) for the last `count`
 * months, oldest first, with empty months as 0. The caller passes completed
 * sales only (voided sales are excluded before this point); lines outside
 * the months are ignored.
 */
export function monthlyUnits(
  lines: readonly { soldAt: Date; quantity: number }[],
  now: Date,
  timeZone: string,
  count = 12,
): MonthUnits[] {
  const totals = new Map<MonthKey, number>(lastMonthKeys(now, timeZone, count).map((k) => [k, 0]));
  for (const line of lines) {
    const date = toBusinessDate(line.soldAt, timeZone);
    const key = monthKey(date.year, date.month);
    const current = totals.get(key);
    if (current !== undefined) totals.set(key, current + line.quantity);
  }
  return [...totals].map(([month, units]) => ({ month, units }));
}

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

/** "2026-11" → "Nov 2026" (or "Nov" with `short`). */
export function formatMonth(key: MonthKey, short = false): string {
  const [year, month] = key.split("-");
  const name = MONTH_NAMES[Number(month) - 1] ?? month;
  return short ? `${name}` : `${name} ${year}`;
}
