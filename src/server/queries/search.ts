import "server-only";

import { Prisma } from "@prisma/client";

import { prisma } from "@/lib/db";
import {
  canSearchReceipts,
  canSeeArchivedProducts,
  escapeLike,
  looksLikeReceiptQuery,
  normalizeSearchQuery,
  receiptNumberFor,
  SEARCH_PRODUCT_LIMIT,
  SEARCH_RECEIPT_LIMIT,
  searchWords,
  type SearchProductHit,
  type SearchReceiptHit,
  type SearchResults,
} from "@/lib/global-search";
import { saleScope } from "@/lib/sale-history";
import { stockStatus } from "@/lib/stock-status";

import { scopeWhere, type SaleViewer } from "./sales";

/**
 * Top-bar search (UI spec §4.2): products by name or SKU for everyone,
 * receipts by number for whoever may open them. Permissions are applied in
 * the database filters, so a hidden product or sale never leaves the server.
 * There is no cost data to leak (selling price only).
 */

export type SearchContext = { defaultLowStockThreshold: number; timeZone: string; now?: Date };

type ProductRow = {
  id: string;
  name: string;
  sku: string;
  sellingPrice: number;
  quantityInStock: number;
  lowStockThreshold: number | null;
  isArchived: boolean;
};

/**
 * Every typed word must appear in the name or SKU (case-insensitive, partial).
 * Best matches first: exact name or SKU, then starts with the text, then a
 * word in the name starts with it, then contains it, then the words apart;
 * active before archived; then by name.
 */
export async function searchProducts(
  query: string,
  {
    includeArchived,
    defaultLowStockThreshold,
  }: { includeArchived: boolean; defaultLowStockThreshold: number },
): Promise<SearchProductHit[]> {
  const words = searchWords(query);
  if (words.length === 0) return [];
  const text = normalizeSearchQuery(query).toLowerCase();
  const like = escapeLike(text);
  const wordMatches = words.map((word) => {
    const pattern = `%${escapeLike(word)}%`;
    return Prisma.sql`(p."name" ILIKE ${pattern} OR p."sku" ILIKE ${pattern})`;
  });
  const rows = await prisma.$queryRaw<ProductRow[]>`
    SELECT p."id", p."name", p."sku", p."sellingPrice", p."quantityInStock",
           p."lowStockThreshold", p."isArchived"
    FROM "Product" p
    WHERE ${Prisma.join(wordMatches, " AND ")}
      ${includeArchived ? Prisma.empty : Prisma.sql`AND p."isArchived" = false`}
    ORDER BY
      CASE
        WHEN lower(p."sku") = ${text} OR lower(p."name") = ${text} THEN 0
        WHEN lower(p."sku") LIKE ${`${like}%`} OR lower(p."name") LIKE ${`${like}%`} THEN 1
        WHEN lower(p."name") LIKE ${`% ${like}%`} THEN 2
        WHEN lower(p."name") LIKE ${`%${like}%`} OR lower(p."sku") LIKE ${`%${like}%`} THEN 3
        ELSE 4
      END,
      p."isArchived",
      lower(p."name"),
      p."id"
    LIMIT ${SEARCH_PRODUCT_LIMIT}
  `;
  return rows.map(({ lowStockThreshold, ...row }) => ({
    ...row,
    stockStatus: stockStatus(row.quantityInStock, lowStockThreshold, defaultLowStockThreshold),
  }));
}

/**
 * Receipts whose number contains the text (or the receipt a short form like
 * "R-2026-1" means), newest first with an exact match on top. Sales Staff
 * only ever get their own sales from today (lib/sale-history.ts).
 */
export async function searchReceipts(
  query: string,
  viewer: SaleViewer,
  { timeZone, now = new Date() }: { timeZone: string; now?: Date },
): Promise<SearchReceiptHit[]> {
  const text = normalizeSearchQuery(query);
  if (!text || !looksLikeReceiptQuery(text)) return [];
  const visible = scopeWhere(saleScope(viewer, { now, timeZone }));
  const exact = receiptNumberFor(text) ?? text.toUpperCase();
  const select = {
    id: true,
    receiptNumber: true,
    soldAt: true,
    total: true,
    status: true,
  } as const;
  const [exactSale, sales] = await Promise.all([
    prisma.sale.findFirst({ where: { AND: [visible, { receiptNumber: exact }] }, select }),
    prisma.sale.findMany({
      where: { AND: [visible, { receiptNumber: { contains: text, mode: "insensitive" } }] },
      orderBy: [{ soldAt: "desc" }, { id: "desc" }],
      take: SEARCH_RECEIPT_LIMIT,
      select,
    }),
  ]);
  const rows = exactSale
    ? [exactSale, ...sales.filter((s) => s.id !== exactSale.id)].slice(0, SEARCH_RECEIPT_LIMIT)
    : sales;
  return rows.map((s) => ({ ...s, soldAt: s.soldAt.toISOString() }));
}

/** Products and (when allowed) receipts for the search box. */
export async function searchEverything(
  query: string,
  viewer: SaleViewer,
  context: SearchContext,
): Promise<SearchResults> {
  const text = normalizeSearchQuery(query);
  const receiptsAllowed = canSearchReceipts(viewer);
  const [products, receipts] = await Promise.all([
    searchProducts(text, {
      includeArchived: canSeeArchivedProducts(viewer),
      defaultLowStockThreshold: context.defaultLowStockThreshold,
    }),
    receiptsAllowed ? searchReceipts(text, viewer, context) : Promise.resolve(null),
  ]);
  return { query: text, products, receipts };
}
