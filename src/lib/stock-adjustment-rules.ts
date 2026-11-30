import type { AdjustmentReason, MovementType } from "@prisma/client";

/**
 * Stock adjustment rules (UI spec §4.11, DATABASE_MODEL §6.4). Pure, so the
 * dialog's live preview and the server use the very same maths. The server
 * always applies them to the *locked* current stock, never the one the page
 * showed.
 */

export const ADJUSTMENT_REASONS = [
  "DAMAGED",
  "LOST",
  "THEFT",
  "EXPIRED",
  "RECOUNT",
  "RETURNED_BY_CUSTOMER",
  "OTHER",
] as const satisfies readonly AdjustmentReason[];

export const REASON_LABELS: Readonly<Record<AdjustmentReason, string>> = {
  DAMAGED: "Damaged",
  LOST: "Lost",
  THEFT: "Theft",
  EXPIRED: "Expired",
  RECOUNT: "Recount",
  RETURNED_BY_CUSTOMER: "Returned by customer",
  OTHER: "Other",
};

export const MOVEMENT_TYPES = [
  "STOCK_IN",
  "SALE",
  "SALE_VOID",
  "ADJUSTMENT",
] as const satisfies readonly MovementType[];

export const MOVEMENT_LABELS: Readonly<Record<MovementType, string>> = {
  STOCK_IN: "Stock-in",
  SALE: "Sale",
  SALE_VOID: "Sale void",
  ADJUSTMENT: "Adjustment",
};

/**
 * How the quantity is entered:
 * - "remove" / "add": change by that many units (−q / +q);
 * - "count": set the counted quantity; the change is counted − current.
 */
export const ADJUSTMENT_MODES = ["remove", "add", "count"] as const;
export type AdjustmentMode = (typeof ADJUSTMENT_MODES)[number];

export const ADJUSTMENT_MODE_LABELS: Readonly<Record<AdjustmentMode, string>> = {
  remove: "Remove",
  add: "Add",
  count: "Set counted quantity",
};

export type AdjustmentResult =
  | { ok: true; change: number; newQuantity: number }
  | { ok: false; code: "NO_CHANGE" | "BELOW_ZERO"; message: string };

/** The signed change and resulting stock for an entry, or why it can't be applied. */
export function computeAdjustment(
  mode: AdjustmentMode,
  quantity: number,
  currentStock: number,
): AdjustmentResult {
  if (!Number.isSafeInteger(quantity) || quantity < 0) {
    throw new RangeError(`Quantity must be a whole number ≥ 0, got ${quantity}`);
  }
  const change =
    mode === "remove" ? -quantity : mode === "add" ? quantity : quantity - currentStock;
  if (change === 0) {
    return {
      ok: false,
      code: "NO_CHANGE",
      message:
        mode === "count"
          ? `The counted quantity is the same as the current stock (${currentStock}), so there is nothing to adjust`
          : "Enter a quantity above 0",
    };
  }
  const newQuantity = currentStock + change;
  if (newQuantity < 0) {
    return {
      ok: false,
      code: "BELOW_ZERO",
      message: `Can't remove ${-change}: only ${currentStock} in stock`,
    };
  }
  return { ok: true, change, newQuantity };
}

/** "+3" / "−2" (true minus sign) for display. */
export function formatChange(change: number): string {
  return change > 0 ? `+${change}` : change < 0 ? `−${-change}` : "0";
}
