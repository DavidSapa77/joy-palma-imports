import { startOfBusinessDay, toBusinessDate, type CivilDate, type DateRange } from "@/lib/dates";
import { daysOfStockLeft } from "@/lib/product-stats";

/**
 * Report calculations (PRD F7/F8, DATABASE_MODEL §7). Pure, so every number
 * the reports show can be unit-tested without a database. Money stays in
 * integer pesewas; percentages are for display only and are rounded to one
 * decimal place.
 */

// ---------------------------------------------------------------------------
// Percentages (display only)

/** part ÷ whole as a percentage, one decimal place. Null when the whole is 0. */
export function percentOf(part: number, whole: number): number | null {
  if (whole === 0) return null;
  return Math.round((part * 1000) / whole) / 10;
}

/**
 * Change from `previous` to `current` as a percentage, one decimal place
 * ("▲ 12%" on the dashboard). 0 when both are 0; null when only the previous
 * period is 0 (there is nothing to compare with — the UI shows "new").
 */
export function percentChange(current: number, previous: number): number | null {
  if (previous === 0) return current === 0 ? 0 : null;
  return Math.round(((current - previous) * 1000) / Math.abs(previous)) / 10;
}

/** Gross margin % = profit ÷ revenue. Null without revenue. */
export function marginPct(profit: number, revenue: number): number | null {
  return percentOf(profit, revenue);
}

/**
 * Sell-through rate % = units sold ÷ (opening stock + units received in the
 * period). Null when there was nothing to sell. Can exceed 100 only when
 * sales were back-dated before the stock that covered them arrived.
 */
export function sellThroughPct(
  sold: number,
  openingStock: number,
  received: number,
): number | null {
  return percentOf(sold, Math.max(openingStock, 0) + received);
}

// ---------------------------------------------------------------------------
// Period buckets (business time zone)

export type Granularity = "day" | "month";

const pad = (n: number, width = 2) => String(n).padStart(width, "0");

/** "2026-11-05" for a day bucket, "2026-11" for a month bucket. */
export function bucketKey(date: CivilDate, granularity: Granularity): string {
  const month = `${pad(date.year, 4)}-${pad(date.month)}`;
  return granularity === "month" ? month : `${month}-${pad(date.day)}`;
}

/** Most buckets one report may ask for (a daily chart over ~2 years). */
export const MAX_BUCKETS = 800;

/**
 * Every day or month bucket that overlaps `range`, oldest first, so charts
 * and tables can show empty days/months as zero. Keys match the SQL
 * `to_char(local time, 'YYYY-MM-DD' | 'YYYY-MM')` grouping.
 */
export function bucketKeys(range: DateRange, timeZone: string, granularity: Granularity): string[] {
  const keys: string[] = [];
  if (range.end <= range.start) return keys;
  const first = toBusinessDate(range.start, timeZone);
  let cursor: CivilDate =
    granularity === "month" ? { year: first.year, month: first.month, day: 1 } : first;
  while (startOfBusinessDay(cursor, timeZone) < range.end) {
    if (keys.length >= MAX_BUCKETS) {
      throw new RangeError(`Too many ${granularity}s in the period — choose a shorter period`);
    }
    keys.push(bucketKey(cursor, granularity));
    const next = new Date(
      Date.UTC(
        cursor.year,
        cursor.month - 1 + (granularity === "month" ? 1 : 0),
        cursor.day + (granularity === "day" ? 1 : 0),
      ),
    );
    cursor = { year: next.getUTCFullYear(), month: next.getUTCMonth() + 1, day: next.getUTCDate() };
  }
  return keys;
}

/** Whole calendar days (business time zone) from `from` to `to`; 0 on the same day. */
export function calendarDaysBetween(from: Date, to: Date, timeZone: string): number {
  const a = toBusinessDate(from, timeZone);
  const b = toBusinessDate(to, timeZone);
  return Math.round(
    (Date.UTC(b.year, b.month - 1, b.day) - Date.UTC(a.year, a.month - 1, a.day)) / 86_400_000,
  );
}

// ---------------------------------------------------------------------------
// Restock suggestions (DATABASE_MODEL §7 "Restock score", §7.1)

/** Sales and open requests are counted over this many days, ending now. */
export const RESTOCK_WINDOW_DAYS = 60;

export const RESTOCK_WEIGHTS = { velocity: 0.5, scarcity: 0.3, demand: 0.2 } as const;

/**
 * Suggested-action thresholds — documented in DATABASE_MODEL §7.1; change
 * them there and here together.
 */
export const RESTOCK_THRESHOLDS = {
  /** "Import more" needs at least this score… */
  importMinScore: 40,
  /** …and stock that runs out within this many days (out of stock = 0 days). */
  importMaxDaysLeft: 60,
  /** Nothing sold in the window: "Import more" only with this many open requests. */
  importMinRequestsWithoutSales: 3,
  /** "Stop importing": the product sells at under this share of the best seller's pace… */
  stopMaxVelocity: 0.25,
  /** …and its stock lasts at least this many days at that pace (or it didn't sell at all). */
  stopMinDaysLeft: 180,
} as const;

/**
 * Seasons: imports take weeks to arrive, so the score looks at what sold in
 * the coming 90 days LAST year (from today's date last year) against the
 * product's normal pace (its average 90 days over the last 365 days).
 */
export const SEASON_RULES = {
  lookaheadDays: 90,
  baseDays: 365,
  /** Last year's coming period sold at least this many units… */
  minUnits: 5,
  /** …and at least this many times the normal 90-day pace. */
  minRatio: 1.5,
} as const;

export const RESTOCK_ACTIONS = ["IMPORT_MORE", "SEASONAL", "HOLD", "STOP_IMPORTING"] as const;
export type RestockAction = (typeof RESTOCK_ACTIONS)[number];

export const RESTOCK_ACTION_LABELS: Readonly<Record<RestockAction, string>> = {
  IMPORT_MORE: "Import more",
  SEASONAL: "Seasonal",
  HOLD: "Hold",
  STOP_IMPORTING: "Stop importing",
};

const MONTH_SHORT = [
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
const MONTH_LONG = [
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
] as const;
const monthIndex = (key: string) => Number(key.slice(5, 7)) - 1;

export type MonthUnitsEntry = { /** "2025-08" */ month: string; units: number };

export type SeasonInput = {
  /** Units sold in the 90 days starting on today's date last year. */
  upcomingUnits: number;
  /** Units sold in the last 365 days. */
  yearUnits: number;
  /** Those upcoming units by business month, oldest first. */
  upcomingMonths: readonly MonthUnitsEntry[];
};

export type Season = {
  upcomingUnits: number;
  /** Average units per 90 days over the last 365 days (display, one decimal). */
  normalUnits: number;
  /** upcomingUnits ÷ normalUnits (display, one decimal). */
  ratio: number;
  /** The peak: months next to the best month that sold at least half as much. */
  peakFrom: string;
  peakTo: string;
  peakUnits: number;
};

/** Null unless last year's coming 90 days were clearly above the normal pace (SEASON_RULES). */
export function detectSeason({
  upcomingUnits,
  yearUnits,
  upcomingMonths,
}: SeasonInput): Season | null {
  const r = SEASON_RULES;
  if (upcomingUnits < r.minUnits || yearUnits <= 0) return null;
  // upcoming ÷ (year × 90/365) ≥ 1.5, in integers.
  if (upcomingUnits * r.baseDays * 2 < 3 * yearUnits * r.lookaheadDays) return null;

  const months = upcomingMonths;
  let best = 0;
  months.forEach((m, i) => {
    if (m.units > months[best]!.units) best = i;
  });
  const half = (months[best]?.units ?? 0) / 2;
  let from = best;
  let to = best;
  while (from > 0 && months[from - 1]!.units >= half && months[from - 1]!.units > 0) from -= 1;
  while (to < months.length - 1 && months[to + 1]!.units >= half && months[to + 1]!.units > 0)
    to += 1;
  const peak = months.slice(from, to + 1);
  const normal = (yearUnits * r.lookaheadDays) / r.baseDays;
  return {
    upcomingUnits,
    normalUnits: Math.round(normal * 10) / 10,
    ratio: Math.round((upcomingUnits * r.baseDays * 10) / (yearUnits * r.lookaheadDays)) / 10,
    peakFrom: peak[0]?.month ?? "",
    peakTo: peak.at(-1)?.month ?? "",
    peakUnits: peak.reduce((sum, m) => sum + m.units, 0),
  };
}

/** "Aug–Sep" or "Aug". */
export function monthSpanLabel(from: string, to: string): string {
  const a = MONTH_SHORT[monthIndex(from)] ?? from;
  const b = MONTH_SHORT[monthIndex(to)] ?? to;
  return from === to ? a : `${a}–${b}`;
}

export type RestockCandidate = {
  /** In the catalogue (an unarchived product), or only requested / archived. */
  inCatalogue: boolean;
  /** Completed sales in the window. */
  unitsSold: number;
  /** Units in stock now (0 for items not in the catalogue). */
  stock: number;
  /** OPEN customer requests in the window. */
  openRequests: number;
  /** Seasonal products (detectSeason); null/absent otherwise. */
  season?: Season | null;
};

export type RestockScore = {
  /** 0–100, rounded. */
  score: number;
  /**
   * Units the score uses for the 60-day pace: units sold, or — for a seasonal
   * product — last year's coming 90 days scaled to 60 days, if that is more.
   */
  expectedUnits: number;
  /** Each component 0–1 (display only). */
  velocity: number;
  scarcity: number;
  demand: number;
  /**
   * Days of stock left at the expected pace, rounded down. 0 when out of
   * stock and wanted (sold or requested); null when there is no demand to
   * estimate from — that counts as "never runs out" for the score.
   */
  daysLeft: number | null;
  action: RestockAction;
};

/** See RestockScore.expectedUnits. */
export function expectedUnits({ unitsSold, season }: RestockCandidate): number {
  if (!season) return unitsSold;
  const scaled = Math.round(
    (season.upcomingUnits * RESTOCK_WINDOW_DAYS) / SEASON_RULES.lookaheadDays,
  );
  return Math.max(unitsSold, scaled);
}

/** Days of stock left for scoring, see RestockScore.daysLeft. */
export function restockDaysLeft(candidate: RestockCandidate): number | null {
  const units = expectedUnits(candidate);
  if (candidate.stock <= 0) return units > 0 || candidate.openRequests > 0 ? 0 : null;
  return daysOfStockLeft(candidate.stock, units, RESTOCK_WINDOW_DAYS);
}

/**
 * Scores every candidate against the others (velocity and demand are
 * normalised to the best seller / most requested item in the same list):
 *
 *   velocity = expected units ÷ most expected units of any candidate × 0.5
 *   scarcity = 1 − min(days of stock left ÷ 60, 1)                   × 0.3
 *   demand   = open requests ÷ most open requests of any candidate   × 0.2
 */
export function scoreRestock<T extends RestockCandidate>(
  candidates: readonly T[],
): (T & RestockScore)[] {
  const expected = candidates.map(expectedUnits);
  const maxUnits = Math.max(0, ...expected);
  const maxRequests = Math.max(0, ...candidates.map((c) => c.openRequests));
  return candidates.map((candidate, i) => {
    const units = expected[i]!;
    const velocity = maxUnits > 0 ? units / maxUnits : 0;
    const demand = maxRequests > 0 ? candidate.openRequests / maxRequests : 0;
    const daysLeft = restockDaysLeft(candidate);
    const scarcity = daysLeft === null ? 0 : 1 - Math.min(daysLeft / RESTOCK_WINDOW_DAYS, 1);
    const score = Math.round(
      100 *
        (RESTOCK_WEIGHTS.velocity * velocity +
          RESTOCK_WEIGHTS.scarcity * scarcity +
          RESTOCK_WEIGHTS.demand * demand),
    );
    const action = restockAction({ ...candidate, score, velocity, daysLeft });
    return {
      ...candidate,
      score,
      expectedUnits: units,
      velocity,
      scarcity,
      demand,
      daysLeft,
      action,
    };
  });
}

/**
 * - Seasonal: last year's coming 90 days were a peak (detectSeason) and the
 *   stock is below what sold then. A seasonal product is never "Stop
 *   importing" (stock that covers the season → Hold).
 * - Import more: score ≥ 40, stock runs out within 60 days (or is gone), and
 *   — when nothing sold or is expected — at least 3 open requests.
 * - Stop importing: a catalogue item in stock that nobody asked for, selling
 *   at under 25% of the best seller's pace, with ≥ 180 days of stock left
 *   (or no sales at all in the window).
 * - Hold: everything else.
 */
export function restockAction(
  input: RestockCandidate & { score: number; velocity: number; daysLeft: number | null },
): RestockAction {
  const t = RESTOCK_THRESHOLDS;
  if (input.season && input.stock < input.season.upcomingUnits) return "SEASONAL";

  const runsOutSoon = input.daysLeft !== null && input.daysLeft <= t.importMaxDaysLeft;
  const enoughEvidence =
    expectedUnits(input) > 0 || input.openRequests >= t.importMinRequestsWithoutSales;
  if (input.score >= t.importMinScore && runsOutSoon && enoughEvidence) return "IMPORT_MORE";

  const lastsLong = input.daysLeft === null || input.daysLeft >= t.stopMinDaysLeft;
  if (
    !input.season &&
    input.inCatalogue &&
    input.stock > 0 &&
    input.openRequests === 0 &&
    input.velocity < t.stopMaxVelocity &&
    lastsLong
  ) {
    return "STOP_IMPORTING";
  }
  return "HOLD";
}

/**
 * Badge text: "Seasonal — import before August" ("Seasonal — in season now"
 * when the peak starts this month); the plain label otherwise.
 * `currentMonth` is the business month now, "2026-12".
 */
export function restockActionLabel(
  action: RestockAction,
  season: Season | null | undefined,
  currentMonth: string,
): string {
  if (action !== "SEASONAL" || !season) return RESTOCK_ACTION_LABELS[action];
  if (monthIndex(season.peakFrom) === monthIndex(currentMonth)) return "Seasonal — in season now";
  return `Seasonal — import before ${MONTH_LONG[monthIndex(season.peakFrom)] ?? season.peakFrom}`;
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** One short sentence on why the action was suggested, for the owner. */
export function restockReason(row: RestockCandidate & RestockScore): string {
  const sales =
    row.unitsSold > 0
      ? `Sold ${row.unitsSold} in the last 60 days`
      : "No sales in the last 60 days";
  const stock =
    row.stock > 0
      ? row.daysLeft !== null && row.action !== "SEASONAL"
        ? `${row.stock} in stock (~${row.daysLeft} days)`
        : `${row.stock} in stock`
      : row.inCatalogue
        ? "out of stock"
        : "not carried";
  const requests = row.openRequests > 0 ? plural(row.openRequests, "open request") : null;
  const season = row.season
    ? `Sold ${row.season.peakUnits} in ${monthSpanLabel(row.season.peakFrom, row.season.peakTo)} last year`
    : null;

  switch (row.action) {
    case "SEASONAL":
      return `${season} (about ${row.season!.ratio}× its normal pace); ${[stock, requests].filter(Boolean).join(", ")}`;
    case "IMPORT_MORE":
      return [[sales, stock, requests].filter(Boolean).join(", "), season]
        .filter(Boolean)
        .join("; ");
    case "STOP_IMPORTING":
      return `${sales}, ${stock}, nobody asking`;
    case "HOLD": {
      const t = RESTOCK_THRESHOLDS;
      const why = row.season
        ? `${season} — stock covers it`
        : row.daysLeft !== null && row.daysLeft > t.importMaxDaysLeft
          ? "enough stock for now"
          : row.openRequests > 0 &&
              row.unitsSold === 0 &&
              row.openRequests < t.importMinRequestsWithoutSales
            ? "too few requests to import yet"
            : null;
      return [[sales, stock, requests].filter(Boolean).join(", "), why].filter(Boolean).join("; ");
    }
  }
}

const ACTION_ORDER: Readonly<Record<RestockAction, number>> = {
  IMPORT_MORE: 0,
  SEASONAL: 1,
  HOLD: 2,
  STOP_IMPORTING: 3,
};

/** Highest score first; then Import more, Seasonal, Hold, Stop; then most sold. */
export function compareRestock(
  a: RestockScore & { unitsSold: number; name: string },
  b: RestockScore & { unitsSold: number; name: string },
): number {
  return (
    b.score - a.score ||
    ACTION_ORDER[a.action] - ACTION_ORDER[b.action] ||
    b.unitsSold - a.unitsSold ||
    a.name.localeCompare(b.name)
  );
}
