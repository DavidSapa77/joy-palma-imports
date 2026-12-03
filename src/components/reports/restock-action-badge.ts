import type { RestockAction } from "@/lib/report-math";

/**
 * Badge colour per restock action (dashboard card and Restock Suggestions
 * report). "Consider stopping" is advice, so amber — red stays for danger
 * states (out of stock, voids, errors).
 */
export const RESTOCK_ACTION_BADGE: Readonly<
  Record<RestockAction, "success" | "gold" | "secondary" | "warning">
> = {
  IMPORT_MORE: "success",
  SEASONAL: "gold",
  HOLD: "secondary",
  CONSIDER_STOPPING: "warning",
};
