import { stockStatus, type StockStatus } from "@/lib/stock-status";

/**
 * The Stock page's "Needs restock" list (client decision, Dec 2026): active
 * products that are OUT of stock or LOW (at or below their own low-stock
 * threshold, else the default from Settings), out-of-stock first, then the
 * fewest units, then by name. Pure, so the page, the menu badge and the tests
 * agree. The SQL in server/queries/stock.ts pre-filters with the same rule.
 */

export type RestockCandidate = {
  name: string;
  quantityInStock: number;
  lowStockThreshold: number | null;
};

export function needsRestock(
  product: Pick<RestockCandidate, "quantityInStock" | "lowStockThreshold">,
  defaultThreshold: number,
): boolean {
  return (
    stockStatus(product.quantityInStock, product.lowStockThreshold, defaultThreshold) !== "IN_STOCK"
  );
}

/** Out of stock first, then the fewest units, then A–Z. */
export function compareRestock(a: RestockCandidate, b: RestockCandidate): number {
  const outA = a.quantityInStock <= 0 ? 0 : 1;
  const outB = b.quantityInStock <= 0 ? 0 : 1;
  return (
    outA - outB ||
    a.quantityInStock - b.quantityInStock ||
    a.name.localeCompare(b.name, "en", { sensitivity: "base" })
  );
}

/** The products that need restocking, in display order, each with its status. */
export function restockList<T extends RestockCandidate>(
  products: readonly T[],
  defaultThreshold: number,
): (T & { stockStatus: StockStatus })[] {
  return products
    .filter((p) => needsRestock(p, defaultThreshold))
    .sort(compareRestock)
    .map((p) => ({
      ...p,
      stockStatus: stockStatus(p.quantityInStock, p.lowStockThreshold, defaultThreshold),
    }));
}
