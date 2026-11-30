import type { Role } from "@prisma/client";

import { fromZonedTime } from "date-fns-tz";

import { DEFAULT_TIME_ZONE, toBusinessDate } from "@/lib/dates";
import { can } from "@/lib/permissions";
import { calculateStockInLine, calculateStockInTotal } from "@/lib/sale-math";

/**
 * Stock-in form rules (UI spec §4.10, DATABASE_MODEL §6.3). Pure, so the form
 * (live totals, duplicate warnings, date limits) and the server action use the
 * very same rules. Money is integer pesewas.
 */

export type StockInLine = { productId: string; quantity: number; unitCost: number };

/** Footer figures: Σ quantity and Σ quantity × unit cost. */
export function stockInTotals(lines: readonly Pick<StockInLine, "quantity" | "unitCost">[]) {
  if (lines.length === 0) return { totalUnits: 0, totalCost: 0 };
  return {
    totalUnits: lines.reduce((sum, l) => sum + calculateStockInLine(l).quantity, 0),
    totalCost: calculateStockInTotal([...lines]),
  };
}

export type DuplicateLine = {
  productId: string;
  /** 0-based positions of every line with this product. */
  lines: number[];
  /** The lines disagree on the unit cost, so they can't be merged. */
  conflictingCost: boolean;
};

/** Products that appear on more than one line. */
export function findDuplicateLines(
  lines: readonly Pick<StockInLine, "productId" | "unitCost">[],
): DuplicateLine[] {
  const byProduct = new Map<string, number[]>();
  lines.forEach((line, index) => {
    if (!line.productId) return;
    byProduct.set(line.productId, [...(byProduct.get(line.productId) ?? []), index]);
  });
  return [...byProduct.entries()]
    .filter(([, positions]) => positions.length > 1)
    .map(([productId, positions]) => ({
      productId,
      lines: positions,
      conflictingCost: new Set(positions.map((i) => lines[i]!.unitCost)).size > 1,
    }));
}

export class DuplicateLineError extends Error {
  override name = "DuplicateLineError";
  constructor(readonly duplicate: DuplicateLine) {
    super(
      `The same product is on lines ${duplicate.lines.map((i) => i + 1).join(" and ")} with different unit costs. ` +
        "Put it on one line, or receive the other cost in a separate stock-in.",
    );
  }
}

/**
 * The same product on two lines: merged into the first line (quantities added)
 * when the unit costs match, refused when they differ — one product gets one
 * unit cost per shipment, so the cost update stays unambiguous.
 */
export function mergeStockInLines(lines: readonly StockInLine[]): StockInLine[] {
  const conflict = findDuplicateLines(lines).find((d) => d.conflictingCost);
  if (conflict) throw new DuplicateLineError(conflict);
  const merged = new Map<string, StockInLine>();
  for (const line of lines) {
    const existing = merged.get(line.productId);
    if (existing) existing.quantity += line.quantity;
    else merged.set(line.productId, { ...line });
  }
  return [...merged.values()];
}

// ---------------------------------------------------------------------------
// Date of a stock-in

/**
 * Back-dating a stock-in follows the same rule as back-dating a sale
 * (sale.backdate: Owner and Manager), for shipments copied from the old book.
 * Everyone else records stock-ins for today only. Nobody may use a future date.
 */
export function canBackdateStockIn(role: Role | null | undefined): boolean {
  return can(role, "stock.in") && can(role, "sale.backdate");
}

/** "yyyy-MM-dd" of `now` in the business time zone (the form's default and max). */
export function businessToday(now: Date = new Date(), timeZone = DEFAULT_TIME_ZONE): string {
  const { year, month, day } = toBusinessDate(now, timeZone);
  return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

/** Back-dated stock-ins are timed at midday business time on the chosen day. */
const BACKDATED_TIME = "12:00:00";

export type ReceivedAtResult =
  | { ok: true; receivedAt: Date; backdated: boolean }
  | { ok: false; code: "FUTURE_DATE" | "BACKDATE_FORBIDDEN"; message: string };

/**
 * Turns the form's date ("yyyy-MM-dd" in the business time zone) into the
 * stored instant: today → now; an earlier day → midday that day (needs
 * back-dating rights); a later day → refused.
 */
export function resolveReceivedAt(
  role: Role | null | undefined,
  date: string,
  { now = new Date(), timeZone = DEFAULT_TIME_ZONE }: { now?: Date; timeZone?: string } = {},
): ReceivedAtResult {
  const today = businessToday(now, timeZone);
  if (date === today) return { ok: true, receivedAt: now, backdated: false };
  if (date > today) {
    return { ok: false, code: "FUTURE_DATE", message: "The date can't be in the future" };
  }
  if (!canBackdateStockIn(role)) {
    return {
      ok: false,
      code: "BACKDATE_FORBIDDEN",
      message: "Only an owner or manager can record a stock-in for an earlier date",
    };
  }
  return {
    ok: true,
    receivedAt: fromZonedTime(`${date}T${BACKDATED_TIME}`, timeZone),
    backdated: true,
  };
}
