import type { UnitOfMeasure } from "@prisma/client";

import { toCsv, type CsvValue } from "@/lib/csv";
import { formatDecimal } from "@/lib/money";
import { STOCK_STATUS_LABELS, type StockStatus } from "@/lib/stock-status";
import { UNIT_LABELS } from "@/lib/units";

/** What the export needs from a products-list row (server/queries/products.ts ProductListRow). */
export type ProductCsvRow = {
  sku: string;
  name: string;
  categoryName: string | null;
  unit: UnitOfMeasure;
  sellingPrice: number;
  quantityInStock: number;
  lowStockThreshold: number;
  stockStatus: StockStatus;
  soldLast30Days: number;
  isArchived: boolean;
};

/**
 * Products list as CSV. Money is a plain decimal in the business currency
 * ("1250.00"), named in the header. Selling price only: the business
 * doesn't record what it paid (client decision, Dec 2026).
 */
export function productsCsv(
  rows: readonly ProductCsvRow[],
  { currencyCode }: { currencyCode: string },
): string {
  const header = [
    "SKU",
    "Name",
    "Category",
    "Unit",
    `Selling price (${currencyCode})`,
    "In stock",
    "Low-stock threshold",
    "Stock status",
    "Sold (30 days)",
    "Archived",
  ];
  const body = rows.map((row): CsvValue[] => [
    row.sku,
    row.name,
    row.categoryName ?? "",
    UNIT_LABELS[row.unit],
    formatDecimal(row.sellingPrice),
    row.quantityInStock,
    row.lowStockThreshold,
    STOCK_STATUS_LABELS[row.stockStatus],
    row.soldLast30Days,
    row.isArchived,
  ]);
  return toCsv(header, body);
}

/** "products-2026-11-28.csv" (date in the business time zone, from the caller). */
export function productsCsvFilename(isoDate: string): string {
  return `products-${isoDate}.csv`;
}
