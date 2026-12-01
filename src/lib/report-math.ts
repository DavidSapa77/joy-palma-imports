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
// Restock suggestions (DATABASE_MODEL §7 "Restock score")

/** Sales and open requests are counted over this many days, ending now. */
export const RESTOCK_WINDOW_DAYS = 60;

export const RESTOCK_WEIGHTS = { velocity: 0.5, scarcity: 0.3, demand: 0.2 } as const;

/**
 * Suggested-action thresholds — documented in DATABASE_MODEL §7; change them
 * there and here together.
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

export const RESTOCK_ACTIONS = ["IMPORT_MORE", "HOLD", "STOP_IMPORTING"] as const;
export type RestockAction = (typeof RESTOCK_ACTIONS)[number];

export const RESTOCK_ACTION_LABELS: Readonly<Record<RestockAction, string>> = {
  IMPORT_MORE: "Import more",
  HOLD: "Hold",
  STOP_IMPORTING: "Stop importing",
};

export type RestockCandidate = {
  /** In the catalogue (a product, even archived), or only ever typed into a request. */
  inCatalogue: boolean;
  /** Completed sales in the window. */
  unitsSold: number;
  /** Units in stock now (0 for items not in the catalogue). */
  stock: number;
  /** OPEN customer requests in the window. */
  openRequests: number;
};

export type RestockScore = {
  /** 0–100, rounded. */
  score: number;
  /** Each component 0–1 (display only). */
  velocity: number;
  scarcity: number;
  demand: number;
  /**
   * Days of stock left at the window's pace, rounded down. 0 when out of
   * stock and wanted (sold or requested); null when there is no demand to
   * estimate from (nothing sold in the window, or out of stock and nobody
   * asked) — that counts as "never runs out" for the score.
   */
  daysLeft: number | null;
  action: RestockAction;
};

/** Days of stock left for scoring, see RestockScore.daysLeft. */
export function restockDaysLeft({
  unitsSold,
  stock,
  openRequests,
}: RestockCandidate): number | null {
  if (stock <= 0) return unitsSold > 0 || openRequests > 0 ? 0 : null;
  return daysOfStockLeft(stock, unitsSold, RESTOCK_WINDOW_DAYS);
}

/**
 * Scores every candidate against the others (velocity and demand are
 * normalised to the best seller / most requested item in the same list):
 *
 *   velocity = units sold ÷ most units sold by any candidate        × 0.5
 *   scarcity = 1 − min(days of stock left ÷ 60, 1)                  × 0.3
 *   demand   = open requests ÷ most open requests of any candidate  × 0.2
 */
export function scoreRestock<T extends RestockCandidate>(
  candidates: readonly T[],
): (T & RestockScore)[] {
  const maxUnits = Math.max(0, ...candidates.map((c) => c.unitsSold));
  const maxRequests = Math.max(0, ...candidates.map((c) => c.openRequests));
  return candidates.map((candidate) => {
    const velocity = maxUnits > 0 ? candidate.unitsSold / maxUnits : 0;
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
    return { ...candidate, score, velocity, scarcity, demand, daysLeft, action };
  });
}

/**
 * - Import more: score ≥ 40, stock runs out within 60 days (or is gone), and
 *   — when nothing sold in the window — at least 3 open requests.
 * - Stop importing: a catalogue item in stock that nobody asked for, selling
 *   at under 25% of the best seller's pace, with ≥ 180 days of stock left
 *   (or no sales at all in the window).
 * - Hold: everything else.
 */
export function restockAction(
  input: RestockCandidate & { score: number; velocity: number; daysLeft: number | null },
): RestockAction {
  const t = RESTOCK_THRESHOLDS;
  const runsOutSoon = input.daysLeft !== null && input.daysLeft <= t.importMaxDaysLeft;
  const enoughEvidence =
    input.unitsSold > 0 || input.openRequests >= t.importMinRequestsWithoutSales;
  if (input.score >= t.importMinScore && runsOutSoon && enoughEvidence) return "IMPORT_MORE";

  const lastsLong = input.daysLeft === null || input.daysLeft >= t.stopMinDaysLeft;
  if (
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

const ACTION_ORDER: Readonly<Record<RestockAction, number>> = {
  IMPORT_MORE: 0,
  HOLD: 1,
  STOP_IMPORTING: 2,
};

/** Highest score first; then Import more before Hold before Stop; then most sold. */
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
