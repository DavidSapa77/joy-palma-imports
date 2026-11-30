import "server-only";

import type { UnitOfMeasure } from "@prisma/client";

import { prisma } from "@/lib/db";
import { stockStatus, type StockStatus } from "@/lib/stock-status";

import { SOLD_WINDOW_DAYS } from "./products";

/**
 * Data for the New Sale screen (UI spec §4.4). Cost is never selected: the
 * screen shows prices only, for every role. Prices shown here are for display;
 * the sale itself re-reads them from the database (server/sales/create-sale.ts).
 */

export type SaleProductOption = {
  id: string;
  name: string;
  sku: string;
  unit: UnitOfMeasure;
  /** Pesewas. */
  sellingPrice: number;
  quantityInStock: number;
  stockStatus: StockStatus;
};

/** Active (not archived) products by name; out-of-stock ones are shown but can't be added. */
export async function listSaleProductOptions(
  defaultLowStockThreshold: number,
): Promise<SaleProductOption[]> {
  const rows = await prisma.product.findMany({
    where: { isArchived: false },
    orderBy: [{ name: "asc" }, { id: "asc" }],
    select: {
      id: true,
      name: true,
      sku: true,
      unit: true,
      sellingPrice: true,
      quantityInStock: true,
      lowStockThreshold: true,
    },
  });
  return rows.map(({ lowStockThreshold, ...row }) => ({
    ...row,
    stockStatus: stockStatus(row.quantityInStock, lowStockThreshold, defaultLowStockThreshold),
  }));
}

export const QUICK_ADD_COUNT = 8;

/**
 * Quick-add chips: the active products with the most units sold in completed
 * (not voided) sales over the last 30 days, most sold first.
 */
export async function listQuickAddProductIds(now: Date = new Date()): Promise<string[]> {
  const since = new Date(now.getTime() - SOLD_WINDOW_DAYS * 24 * 60 * 60 * 1000);
  const rows = await prisma.saleItem.groupBy({
    by: ["productId"],
    where: {
      sale: { status: "COMPLETED", soldAt: { gte: since, lte: now } },
      product: { isArchived: false },
    },
    _sum: { quantity: true },
    orderBy: [{ _sum: { quantity: "desc" } }, { productId: "asc" }],
    take: QUICK_ADD_COUNT,
  });
  return rows.map((r) => r.productId);
}
