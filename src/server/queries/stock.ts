import "server-only";

import { Prisma, type UnitOfMeasure } from "@prisma/client";

import { prisma } from "@/lib/db";
import { type Access, assertCan } from "@/lib/permissions";
import { restockList } from "@/lib/restock";
import { stockStatus, type StockStatus } from "@/lib/stock-status";

/**
 * Stock page queries (client decision, Dec 2026). Each checks stock.in itself,
 * so nothing leaks even when called without the page guard.
 */

export type StockContext = Access & { defaultLowStockThreshold: number };

export type StockRow = {
  id: string;
  name: string;
  sku: string;
  unit: UnitOfMeasure;
  quantityInStock: number;
  sellingPrice: number;
  lowStockThreshold: number | null;
  stockStatus: StockStatus;
};

export const ALL_STOCK_PAGE_SIZE = 50;

/** Same rule as lib/restock.ts needsRestock: quantity ≤ own threshold, else the default (0 is always out). */
const needsRestockSql = (defaultThreshold: number) =>
  Prisma.sql`"isArchived" = FALSE
    AND "quantityInStock" <= COALESCE("lowStockThreshold", ${defaultThreshold}::int)`;

/** Active products that are out of stock or low, out-of-stock first. */
export async function getRestockList(ctx: StockContext): Promise<StockRow[]> {
  assertCan(ctx, "stock.in");
  const rows = await prisma.$queryRaw<Omit<StockRow, "stockStatus">[]>`
    SELECT id, name, sku, unit, "quantityInStock", "sellingPrice", "lowStockThreshold"
    FROM "Product"
    WHERE ${needsRestockSql(ctx.defaultLowStockThreshold)}`;
  return restockList(rows, ctx.defaultLowStockThreshold);
}

/** How many products need restocking (the badge on the "Stock" menu item). 0 without stock.in. */
export async function countNeedingRestock(ctx: StockContext): Promise<number> {
  if (!ctx.permissions.includes("stock.in")) return 0;
  const [row] = await prisma.$queryRaw<{ count: bigint }[]>`
    SELECT COUNT(*) AS count FROM "Product" WHERE ${needsRestockSql(ctx.defaultLowStockThreshold)}`;
  return Number(row?.count ?? 0);
}

/** Every active product A–Z (optionally filtered by name or SKU), a page at a time. */
export async function listAllStock(
  ctx: StockContext,
  { q = "", page = 1 }: { q?: string; page?: number } = {},
): Promise<{ rows: StockRow[]; total: number; page: number; pageCount: number }> {
  assertCan(ctx, "stock.in");
  const search = q.trim();
  const where: Prisma.ProductWhereInput = {
    isArchived: false,
    ...(search
      ? {
          OR: [
            { name: { contains: search, mode: "insensitive" } },
            { sku: { contains: search, mode: "insensitive" } },
          ],
        }
      : {}),
  };
  const total = await prisma.product.count({ where });
  const pageCount = Math.max(1, Math.ceil(total / ALL_STOCK_PAGE_SIZE));
  const current = Math.min(Math.max(1, page), pageCount);
  const products = await prisma.product.findMany({
    where,
    orderBy: [{ name: "asc" }, { id: "asc" }],
    skip: (current - 1) * ALL_STOCK_PAGE_SIZE,
    take: ALL_STOCK_PAGE_SIZE,
    select: {
      id: true,
      name: true,
      sku: true,
      unit: true,
      quantityInStock: true,
      sellingPrice: true,
      lowStockThreshold: true,
    },
  });
  return {
    rows: products.map((p) => ({
      ...p,
      stockStatus: stockStatus(
        p.quantityInStock,
        p.lowStockThreshold,
        ctx.defaultLowStockThreshold,
      ),
    })),
    total,
    page: current,
    pageCount,
  };
}
