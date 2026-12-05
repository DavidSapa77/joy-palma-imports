import type { AdjustmentReason, MovementType } from "@prisma/client";

/**
 * Display labels for stock history (adjustment reasons, movement types). The
 * Adjustments / Movements pages were removed (client decision, Dec 2026), but
 * past StockAdjustment and StockMovement rows stay and are still shown on
 * product pages and in the audit log.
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

/** "+3" / "−2" (true minus sign) for display. */
export function formatChange(change: number): string {
  return change > 0 ? `+${change}` : change < 0 ? `−${-change}` : "0";
}
