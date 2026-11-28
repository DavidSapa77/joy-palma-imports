/**
 * Stock status shown as a coloured badge (UI spec §4.4, §4.7):
 *   IN_STOCK – green  "12 in stock"
 *   LOW      – orange "2 left"       (1 ≤ quantity ≤ low-stock threshold)
 *   OUT      – red    "Out of stock" (quantity 0)
 *
 * The threshold is the product's own lowStockThreshold, or the business
 * default from Settings when the product has none. A threshold of 0 turns the
 * low-stock warning off for that product. Pure, so the server query, the CSV
 * export and the UI all agree.
 */

export const STOCK_STATUSES = ["IN_STOCK", "LOW", "OUT"] as const;
export type StockStatus = (typeof STOCK_STATUSES)[number];

/** The threshold that applies to a product: its own, or the business default. */
export function effectiveLowStockThreshold(
  productThreshold: number | null | undefined,
  defaultThreshold: number,
): number {
  return productThreshold ?? defaultThreshold;
}

export function stockStatus(
  quantity: number,
  productThreshold: number | null | undefined,
  defaultThreshold: number,
): StockStatus {
  if (quantity <= 0) return "OUT";
  return quantity <= effectiveLowStockThreshold(productThreshold, defaultThreshold)
    ? "LOW"
    : "IN_STOCK";
}

export const STOCK_STATUS_LABELS: Readonly<Record<StockStatus, string>> = {
  IN_STOCK: "In stock",
  LOW: "Low stock",
  OUT: "Out of stock",
};

/** Badge text: "12 in stock", "2 left", "Out of stock". */
export function stockBadgeLabel(quantity: number, status: StockStatus): string {
  if (status === "OUT") return "Out of stock";
  if (status === "LOW") return `${quantity.toLocaleString("en-GB")} left`;
  return `${quantity.toLocaleString("en-GB")} in stock`;
}
