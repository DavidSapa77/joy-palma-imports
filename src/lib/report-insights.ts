import { trendKeyLabel } from "@/lib/dashboard";
import { PAYMENT_METHOD_LABELS } from "@/lib/sale-rules";
import type { MostRequestedRow, RestockSuggestion, SlowMoverRow } from "@/server/queries/reports";
import type { ReportData } from "@/server/reports/load-report";

/**
 * The plain-English part of every report page (client decision, Dec 2026):
 * a 2–3 sentence summary of what the report found for the chosen period, and
 * 2–3 suggestions from simple rules. No AI service — only the report's own
 * rows plus the restock, slow-mover and request data the reports already
 * have. Pure, so the sentences can be tested against a fixed fixture.
 */

/** Data the suggestions read whatever the report (loaded alongside it). */
export type ReportAdvice = {
  /** Restock Suggestions rows (last 60 days, stock left, days left). */
  restock: RestockSuggestion[];
  /** Products in stock that sold ≤ 2 in the last 90 days, longest idle first. */
  idle: SlowMoverRow[];
  /** Still-open requests of the last 90 days, most asked first (empty without request.view). */
  requested: MostRequestedRow[];
};

export type InsightContext = {
  /** "In November 2026", "On 5 December 2026"… (lib/reports.ts periodPhrase). */
  phrase: string;
  money: (pesewas: number) => string;
  /** The viewer may see profit / values at cost. */
  profit: boolean;
  cost: boolean;
};

/** A best seller is "running low" at this many left, or with this many days of stock. */
export const LOW_STOCK_UNITS = 5;
export const LOW_STOCK_DAYS = 14;
/** "Hasn't sold in N days — consider a discount" from this many days. */
export const IDLE_DAYS = 90;
/** "Asked for N times — think about stocking it" from this many requests. */
export const REQUESTS_TO_STOCK = 3;
export const MAX_SUGGESTIONS = 3;
export const NOTHING_TO_SUGGEST = "Nothing needs attention right now — keep it up.";

const n = (value: number) => value.toLocaleString("en-GB");
const plural = (count: number, one: string, many = `${one}s`) =>
  `${n(count)} ${count === 1 ? one : many}`;
const pct = (value: number | null | undefined) =>
  value === null || value === undefined
    ? null
    : `${value.toLocaleString("en-GB", { maximumFractionDigits: 1 })}%`;
const sum = <T>(rows: readonly T[], value: (row: T) => number) =>
  rows.reduce((total, row) => total + value(row), 0);
const maxBy = <T>(rows: readonly T[], value: (row: T) => number): T | undefined =>
  rows.reduce<T | undefined>(
    (best, row) => (!best || value(row) > value(best) ? row : best),
    undefined,
  );

// ---------------------------------------------------------------------------
// Summary

/** 2–3 sentences about what the report found. */
export function reportSummary(data: ReportData, ctx: InsightContext): string[] {
  const { phrase, money } = ctx;
  switch (data.slug) {
    case "daily": {
      const { totals, products, payments, voided } = data.daily;
      const voidLine =
        voided.length > 0
          ? `${plural(voided.length, "sale was", "sales were")} voided (${money(sum(voided, (v) => v.total))}) and ${voided.length === 1 ? "is" : "are"} not counted.`
          : null;
      if (totals.salesCount === 0) {
        return [`${phrase} no sales were recorded.`, ...(voidLine ? [voidLine] : [])];
      }
      const top = products[0]!;
      const out = [
        `${phrase} you took ${money(totals.money)} from ${plural(totals.salesCount, "sale")} (${plural(totals.items, "item")} sold).`,
        `${top.name} sold most: ${n(top.quantity)} for ${money(top.money)}.`,
      ];
      if (voidLine) out.push(voidLine);
      else if (payments.length > 1) {
        out.push(
          `Most money came by ${PAYMENT_METHOD_LABELS[payments[0]!.method].toLowerCase()} (${money(payments[0]!.money)}).`,
        );
      }
      return out;
    }
    case "best-sellers": {
      const rows = data.rows;
      if (rows.length === 0) return [`${phrase} nothing was sold.`];
      const byUnits = [...rows].sort((a, b) => b.units - a.units || b.revenue - a.revenue);
      const out = [
        `${phrase} you sold ${plural(
          sum(rows, (r) => r.units),
          "item",
        )} for ${money(sum(rows, (r) => r.revenue))}.`,
        `${byUnits[0]!.name} was your best seller with ${n(byUnits[0]!.units)} sold.`,
      ];
      if (byUnits[1]) out.push(`${byUnits[1].name} came next with ${n(byUnits[1].units)}.`);
      return out;
    }
    case "slow-movers": {
      const rows = data.rows;
      if (rows.length === 0) return [`${phrase} every product in stock was selling.`];
      const top = rows[0]!;
      const out = [
        `${phrase} ${plural(rows.length, "product")} in stock sold 2 or fewer.`,
        `${top.name} has gone longest without a sale: ${plural(top.daysSince, "day")}, with ${n(top.inStock)} in stock.`,
      ];
      if (ctx.cost) {
        out.push(
          `About ${money(sum(rows, (r) => r.stockValueAtCost ?? 0))} is tied up in this stock at cost.`,
        );
      }
      return out;
    }
    case "monthly-summary": {
      const { totals, months } = data.summary;
      if (totals.salesCount === 0) return [`${phrase} no sales were recorded.`];
      const out = [
        `${phrase} you made ${money(totals.revenue)} from ${plural(totals.salesCount, "sale")} (${plural(totals.units, "item")}).`,
      ];
      const best = maxBy(months, (m) => m.revenue);
      if (months.length > 1 && best) {
        out.push(`${trendKeyLabel(best.month)} was the best month with ${money(best.revenue)}.`);
      }
      if (ctx.profit && totals.grossProfit !== undefined) {
        const margin = pct(totals.marginPct);
        out.push(
          `Gross profit was ${money(totals.grossProfit ?? 0)}${margin ? ` (${margin} margin)` : ""}.`,
        );
      }
      return out;
    }
    case "seasonality": {
      const { months, rows } = data.seasonality;
      if (rows.length === 0) return [`${phrase} nothing was sold.`];
      const out = [`${phrase} ${rows[0]!.name} sold most: ${plural(rows[0]!.total, "item")}.`];
      const perMonth = months.map((m, i) => ({ m, units: sum(rows, (r) => r.units[i] ?? 0) }));
      const busiest = maxBy(perMonth, (x) => x.units);
      if (months.length > 1 && busiest) {
        out.push(
          `${trendKeyLabel(busiest.m)} was the busiest month, with ${plural(busiest.units, "item")} sold.`,
        );
      }
      return out;
    }
    case "categories": {
      const sold = data.rows.filter((r) => r.revenue > 0);
      if (sold.length === 0) return [`${phrase} nothing was sold.`];
      const top = sold[0]!;
      const share = pct(top.sharePct);
      const out = [
        `${phrase} ${top.name} brought in the most money: ${money(top.revenue)}${share ? ` (${share} of sales)` : ""}.`,
        `${plural(sold.length, "category", "categories")} had sales.`,
      ];
      const idle = data.rows.length - sold.length;
      if (idle > 0) out.push(`${plural(idle, "category", "categories")} sold nothing.`);
      return out;
    }
    case "most-requested": {
      const rows = data.rows;
      if (rows.length === 0) return [`${phrase} no customer requests were logged.`];
      const top = rows[0]!;
      const missing = rows.filter((r) => !r.inCatalogue || !r.inStock).length;
      return [
        `${phrase} customers made ${plural(
          sum(rows, (r) => r.requests),
          "request",
        )} for ${plural(rows.length, "item")}.`,
        `${top.itemName} was asked for most (${plural(top.requests, "time")}).`,
        `${n(missing)} of ${plural(rows.length, "item")} ${missing === 1 ? "isn't" : "aren't"} on the shelf.`,
      ];
    }
    case "restock-suggestions": {
      const rows = data.rows;
      if (rows.length === 0)
        return ["There is nothing to suggest yet: no sales or requests in the last 60 days."];
      const count = (action: RestockSuggestion["action"]) =>
        rows.filter((r) => r.action === action).length;
      const out = [
        `Based on the last 60 days: ${n(count("IMPORT_MORE"))} to import more, ${n(count("SEASONAL"))} seasonal, ${n(count("HOLD"))} to hold and ${n(count("CONSIDER_STOPPING"))} to consider stopping.`,
        `${rows[0]!.name} scores highest (${rows[0]!.score}/100).`,
      ];
      return out;
    }
    case "staff-activity": {
      const sold = data.rows.filter((r) => r.salesCount > 0);
      const voided = data.rows.filter((r) => r.voidedSales > 0);
      const voidLine =
        voided.length > 0
          ? `${plural(
              sum(voided, (r) => r.voidedSales),
              "sale was",
              "sales were",
            )} voided (${money(sum(voided, (r) => r.voidedAmount))}).`
          : null;
      if (sold.length === 0)
        return [`${phrase} no sales were recorded.`, ...(voidLine ? [voidLine] : [])];
      const top = sold[0]!;
      const out = [
        `${phrase} ${plural(sold.length, "person", "people")} recorded ${plural(
          sum(sold, (r) => r.salesCount),
          "sale",
        )} worth ${money(sum(sold, (r) => r.revenue))}.`,
        `${top.name} recorded the most: ${money(top.revenue)} from ${plural(top.salesCount, "sale")}.`,
      ];
      if (voidLine) out.push(voidLine);
      return out;
    }
  }
}

// ---------------------------------------------------------------------------
// Suggestions

type Suggestion = { subject: string; text: string };

/** Best sellers (in order) that are sold out or running low. */
function lowBestSellers(productIds: readonly string[], advice: ReportAdvice): Suggestion[] {
  const byId = new Map(advice.restock.flatMap((r) => (r.productId ? [[r.productId, r]] : [])));
  return productIds.slice(0, 10).flatMap((id) => {
    const r = byId.get(id);
    if (!r || !r.inCatalogue) return [];
    if (r.stockLeft <= 0) {
      return [
        { subject: r.name, text: `Bring more ${r.name} — a best seller, and it's sold out.` },
      ];
    }
    if (r.stockLeft <= LOW_STOCK_UNITS || (r.daysLeft !== null && r.daysLeft <= LOW_STOCK_DAYS)) {
      return [
        {
          subject: r.name,
          text: `Bring more ${r.name} — best seller and only ${n(r.stockLeft)} left.`,
        },
      ];
    }
    return [];
  });
}

function idleStock(advice: ReportAdvice): Suggestion[] {
  return advice.idle
    .filter((r) => r.daysSince >= IDLE_DAYS)
    .sort((a, b) => b.daysSince - a.daysSince)
    .map((r) => ({
      subject: r.name,
      text: `${r.name} hasn't sold in ${n(r.daysSince)} days — consider a discount.`,
    }));
}

function wanted(advice: ReportAdvice): Suggestion[] {
  return advice.requested
    .filter((r) => r.requests >= REQUESTS_TO_STOCK && (!r.inCatalogue || !r.inStock))
    .map((r) => ({
      subject: r.itemName,
      text: r.inCatalogue
        ? `${r.itemName} was asked for ${n(r.requests)} times — bring it back in stock.`
        : `${r.itemName} was asked for ${n(r.requests)} times — think about stocking it.`,
    }));
}

function restockActions(advice: ReportAdvice): Suggestion[] {
  const pick = (action: RestockSuggestion["action"], verb: string) =>
    advice.restock
      .filter((r) => r.action === action)
      .slice(0, 2)
      .map((r) => ({ subject: r.name, text: `${verb} ${r.name}: ${r.reason}` }));
  return [...pick("IMPORT_MORE", "Import more"), ...pick("CONSIDER_STOPPING", "Consider stopping")];
}

function voids(count: number): Suggestion[] {
  return count >= 2
    ? [
        {
          subject: "voids",
          text: `${n(count)} sales were voided — check the reasons with your staff.`,
        },
      ]
    : [];
}

/** The products that sell most over the last 60 days (for reports without their own product list). */
const topSellers = (advice: ReportAdvice) =>
  [...advice.restock]
    .filter((r) => r.productId && r.unitsSold > 0)
    .sort((a, b) => b.unitsSold - a.unitsSold)
    .map((r) => r.productId!);

/** 2–3 suggestions from simple rules; a short "nothing to do" line when none apply. */
export function reportSuggestions(data: ReportData, advice: ReportAdvice): string[] {
  let pool: Suggestion[][];
  switch (data.slug) {
    case "daily":
      pool = [
        lowBestSellers(
          data.daily.products.map((p) => p.productId),
          advice,
        ),
        voids(data.daily.voided.length),
        wanted(advice),
        idleStock(advice),
      ];
      break;
    case "best-sellers":
      pool = [
        lowBestSellers(
          [...data.rows].sort((a, b) => b.units - a.units).map((r) => r.productId),
          advice,
        ),
        wanted(advice),
        idleStock(advice),
      ];
      break;
    case "slow-movers":
      pool = [idleStock(advice), lowBestSellers(topSellers(advice), advice), wanted(advice)];
      break;
    case "seasonality":
      pool = [
        lowBestSellers(
          data.seasonality.rows.map((r) => r.productId),
          advice,
        ),
        idleStock(advice),
        wanted(advice),
      ];
      break;
    case "most-requested":
      pool = [wanted(advice), lowBestSellers(topSellers(advice), advice)];
      break;
    case "restock-suggestions":
      pool = [restockActions(advice), wanted(advice)];
      break;
    case "staff-activity":
      pool = [
        voids(sum(data.rows, (r) => r.voidedSales)),
        lowBestSellers(topSellers(advice), advice),
        wanted(advice),
      ];
      break;
    case "monthly-summary":
    case "categories":
      pool = [lowBestSellers(topSellers(advice), advice), idleStock(advice), wanted(advice)];
      break;
  }
  // Take from each rule in turn (so one rule doesn't fill all three), one line per subject.
  const out: string[] = [];
  const seen = new Set<string>();
  for (let round = 0; out.length < MAX_SUGGESTIONS && round < MAX_SUGGESTIONS; round++) {
    for (const rule of pool) {
      const next = rule.filter((s) => !seen.has(s.subject))[0];
      if (!next || out.length >= MAX_SUGGESTIONS) continue;
      seen.add(next.subject);
      out.push(next.text);
    }
  }
  return out.length > 0 ? out : [NOTHING_TO_SUGGEST];
}
