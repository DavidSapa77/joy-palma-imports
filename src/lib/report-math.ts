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
  /** "Consider stopping": the product sells at under this share of the best seller's pace… */
  stopMaxVelocity: 0.25,
  /** …and its stock lasts at least this many days at that pace (or it didn't sell at all). */
  stopMinDaysLeft: 180,
} as const;

/**
 * Seasons: imports take weeks to arrive, so the score looks at what sold in
 * the coming lead-time days LAST year (from today's date last year; the
 * "Import lead time" setting, default 90) against the product's normal pace
 * (its average over the last 365 days). Separately, a peak anywhere in the
 * last 12 months keeps a product from ever being "Consider stopping".
 */
export const SEASON_RULES = {
  /** Default look-ahead: Settings → Import lead time (days). */
  defaultLookaheadDays: 90,
  baseDays: 365,
  /** A peak sold at least this many units… */
  minUnits: 8,
  /** …and at least this many times the normal pace (a whole number, so the check stays in integers). */
  minRatio: 2,
} as const;

export const RESTOCK_ACTIONS = ["IMPORT_MORE", "SEASONAL", "HOLD", "CONSIDER_STOPPING"] as const;
export type RestockAction = (typeof RESTOCK_ACTIONS)[number];

export const RESTOCK_ACTION_LABELS: Readonly<Record<RestockAction, string>> = {
  IMPORT_MORE: "Import more",
  SEASONAL: "Seasonal",
  HOLD: "Hold",
  CONSIDER_STOPPING: "Consider stopping",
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
  /** Units sold in the look-ahead window starting on today's date last year. */
  upcomingUnits: number;
  /** Units sold in the last 365 days. */
  yearUnits: number;
  /** Those upcoming units by business month, oldest first. */
  upcomingMonths: readonly MonthUnitsEntry[];
  /** Length of the look-ahead window (Import lead time); default 90. */
  lookaheadDays?: number;
};

export type Season = {
  /** Length of the look-ahead window, days. */
  lookaheadDays: number;
  upcomingUnits: number;
  /** Average units per look-ahead window over the last 365 days (display, one decimal). */
  normalUnits: number;
  /** upcomingUnits ÷ normalUnits (display, one decimal). */
  ratio: number;
  /** The peak: months next to the best month that sold at least half as much. */
  peakFrom: string;
  peakTo: string;
  peakUnits: number;
};

/**
 * The best month among those that `qualifies`, plus the neighbouring months
 * that also qualify and sold at least half as much (earliest best month on a
 * tie). Null when no month qualifies.
 */
function peakAround(
  months: readonly MonthUnitsEntry[],
  qualifies: (m: MonthUnitsEntry) => boolean,
): MonthUnitsEntry[] | null {
  let best = -1;
  months.forEach((m, i) => {
    if (m.units > 0 && qualifies(m) && (best < 0 || m.units > months[best]!.units)) best = i;
  });
  if (best < 0) return null;
  const half = months[best]!.units / 2;
  const joins = (m: MonthUnitsEntry | undefined) =>
    m !== undefined && m.units > 0 && m.units >= half && qualifies(m);
  let from = best;
  let to = best;
  while (joins(months[from - 1])) from -= 1;
  while (joins(months[to + 1])) to += 1;
  return months.slice(from, to + 1);
}

/** Null unless last year's coming look-ahead window was clearly above the normal pace (SEASON_RULES). */
export function detectSeason({
  upcomingUnits,
  yearUnits,
  upcomingMonths,
  lookaheadDays = SEASON_RULES.defaultLookaheadDays,
}: SeasonInput): Season | null {
  const r = SEASON_RULES;
  if (upcomingUnits < r.minUnits || yearUnits <= 0) return null;
  // upcoming ÷ (year × days/365) ≥ minRatio, in integers.
  if (upcomingUnits * r.baseDays < r.minRatio * yearUnits * lookaheadDays) return null;

  const peak = peakAround(upcomingMonths, () => true) ?? [];
  const normal = (yearUnits * lookaheadDays) / r.baseDays;
  return {
    lookaheadDays,
    upcomingUnits,
    normalUnits: Math.round(normal * 10) / 10,
    ratio: Math.round((upcomingUnits * r.baseDays * 10) / (yearUnits * lookaheadDays)) / 10,
    peakFrom: peak[0]?.month ?? "",
    peakTo: peak.at(-1)?.month ?? "",
    peakUnits: peak.reduce((sum, m) => sum + m.units, 0),
  };
}

export type YearlyPeak = {
  /** The peak in the last 12 months, "2026-08" … "2026-09". */
  peakFrom: string;
  peakTo: string;
  peakUnits: number;
  /** Average units per month over those 12 months (display, one decimal). */
  normalMonthly: number;
  /** When that peak's first month comes round again: "2027-08" (this month counts). */
  nextPeak: string;
};

/**
 * A clear seasonal peak in the last 12 complete months (`months`, oldest
 * first, ending with last month): a month that sold ≥ 2× the normal
 * monthly pace — plus neighbouring months that did too and sold at least
 * half as much — totalling ≥ 8 units (SEASON_RULES). `currentMonth` is this business month,
 * "2026-12".
 */
export function detectYearlyPeak(
  months: readonly MonthUnitsEntry[],
  currentMonth: string,
): YearlyPeak | null {
  const r = SEASON_RULES;
  const total = months.reduce((sum, m) => sum + m.units, 0);
  if (total <= 0 || months.length === 0) return null;
  // units ≥ minRatio × total / n, in integers.
  const peak = peakAround(months, (m) => m.units * months.length >= r.minRatio * total);
  if (!peak) return null;
  const peakUnits = peak.reduce((sum, m) => sum + m.units, 0);
  if (peakUnits < r.minUnits) return null;

  const peakFrom = peak[0]!.month;
  const year = Number(currentMonth.slice(0, 4));
  const nextYear = monthIndex(peakFrom) >= monthIndex(currentMonth) ? year : year + 1;
  return {
    peakFrom,
    peakTo: peak.at(-1)!.month,
    peakUnits,
    normalMonthly: Math.round((total * 10) / months.length) / 10,
    nextPeak: `${String(nextYear).padStart(4, "0")}-${peakFrom.slice(5, 7)}`,
  };
}

/** "Aug–Sep 2026", "Aug 2026", or across a new year "Dec 2025–Jan 2026". */
export function monthSpanWithYears(from: string, to: string): string {
  const year = (key: string) => key.slice(0, 4);
  if (year(from) === year(to)) return `${monthSpanLabel(from, to)} ${year(to)}`;
  const name = (key: string) => MONTH_SHORT[monthIndex(key)] ?? key;
  return `${name(from)} ${year(from)}–${name(to)} ${year(to)}`;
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
  /** A peak in the last 12 months (detectYearlyPeak): never "Consider stopping". */
  yearlyPeak?: YearlyPeak | null;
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
  const scaled = Math.round((season.upcomingUnits * RESTOCK_WINDOW_DAYS) / season.lookaheadDays);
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
 * - Seasonal: last year's coming look-ahead window was a peak (detectSeason)
 *   and the stock is below what sold then (stock that covers it → Hold).
 * - A product with either kind of peak (detectSeason, detectYearlyPeak) is
 *   never "Consider stopping": it holds until its season comes round.
 * - Import more: score ≥ 40, stock runs out within 60 days (or is gone), and
 *   — when nothing sold or is expected — at least 3 open requests.
 * - Consider stopping: a catalogue item in stock that nobody asked for, selling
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
    !input.yearlyPeak &&
    input.inCatalogue &&
    input.stock > 0 &&
    input.openRequests === 0 &&
    input.velocity < t.stopMaxVelocity &&
    lastsLong
  ) {
    return "CONSIDER_STOPPING";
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
  yearlyPeak?: YearlyPeak | null,
): string {
  if (action === "HOLD" && !season && yearlyPeak) {
    if (yearlyPeak.nextPeak === currentMonth) return "Seasonal — peak this month";
    return `Seasonal — next peak ${MONTH_LONG[monthIndex(yearlyPeak.nextPeak)] ?? yearlyPeak.nextPeak}`;
  }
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
    case "CONSIDER_STOPPING":
      return `${sales}, ${stock}, nobody asking`;
    case "HOLD": {
      const t = RESTOCK_THRESHOLDS;
      const peak = !row.season ? row.yearlyPeak : null;
      if (peak) {
        const span = monthSpanWithYears(peak.peakFrom, peak.peakTo);
        const next = MONTH_SHORT[monthIndex(peak.nextPeak)] ?? peak.nextPeak;
        const now = [
          row.unitsSold > 0 ? `${row.unitsSold} sold in the last 60 days` : "none sold in 60 days",
          stock,
          requests,
        ];
        return `Sold ${peak.peakUnits} in ${span}; next peak in ${next} — ${now.filter(Boolean).join(", ")}`;
      }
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
  CONSIDER_STOPPING: 3,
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
