import "server-only";

import type { Prisma, Role, UnitOfMeasure } from "@prisma/client";

import { formatSku } from "@/lib/counters";
import { prisma } from "@/lib/db";
import { can } from "@/lib/permissions";
import { effectiveLowStockThreshold, stockStatus, type StockStatus } from "@/lib/stock-status";
import {
  NO_CATEGORY,
  type ProductListParams,
  type ProductSortKey,
} from "@/lib/validators/products";

/**
 * Products list (UI spec §4.7): filtered, sorted and paged in the database.
 *
 * Cost is decided here, not in the UI: for roles without product.cost.view
 * (Sales Staff) the cost column is never selected, so it can't reach the
 * browser in any form (props, RSC payload, CSV).
 */

export const PRODUCT_PAGE_SIZE = 25;
/** "Sold (30 days)": completed (not voided) sales in the last 30 × 24 hours. */
export const SOLD_WINDOW_DAYS = 30;

export type ProductListRow = {
  id: string;
  sku: string;
  name: string;
  categoryName: string | null;
  unit: UnitOfMeasure;
  /** Pesewas. */
  sellingPrice: number;
  /** Pesewas. Present only for roles with product.cost.view. */
  costPrice?: number;
  quantityInStock: number;
  /** The product's own threshold or the business default. */
  lowStockThreshold: number;
  stockStatus: StockStatus;
  soldLast30Days: number;
  imageUrl: string | null;
  isArchived: boolean;
};

export type ProductListPage = {
  rows: ProductListRow[];
  /** Products matching the filters (all pages). */
  total: number;
  /** The page actually shown (clamped to the last page). */
  page: number;
  pageSize: number;
  pageCount: number;
  showCost: boolean;
};

export type ProductListContext = {
  role: Role;
  /** Settings.defaultLowStockThreshold. */
  defaultLowStockThreshold: number;
  now?: Date;
};

/** Database filter for the list's search, category and stock filters. */
export function productListWhere(
  params: Pick<ProductListParams, "q" | "category" | "stock">,
  defaultLowStockThreshold: number,
): Prisma.ProductWhereInput {
  const and: Prisma.ProductWhereInput[] = [{ isArchived: params.stock === "archived" }];

  if (params.q) {
    and.push({
      OR: [
        { name: { contains: params.q, mode: "insensitive" } },
        { sku: { contains: params.q, mode: "insensitive" } },
      ],
    });
  }
  if (params.category === NO_CATEGORY) and.push({ categoryId: null });
  else if (params.category) and.push({ categoryId: params.category });

  // Same rule as lib/stock-status.ts: low = 1…threshold, threshold = own or default.
  const threshold = prisma.product.fields.lowStockThreshold;
  const def = defaultLowStockThreshold;
  if (params.stock === "out") and.push({ quantityInStock: { lte: 0 } });
  if (params.stock === "low") {
    and.push({ quantityInStock: { gt: 0 } });
    and.push({
      OR: [
        { lowStockThreshold: { not: null }, quantityInStock: { lte: threshold } },
        { lowStockThreshold: null, quantityInStock: { lte: def } },
      ],
    });
  }
  if (params.stock === "in") {
    and.push({ quantityInStock: { gt: 0 } });
    and.push({
      OR: [
        { lowStockThreshold: { not: null }, quantityInStock: { gt: threshold } },
        { lowStockThreshold: null, quantityInStock: { gt: def } },
      ],
    });
  }
  return { AND: and };
}

const SORT_COLUMN: Record<ProductSortKey, keyof Prisma.ProductOrderByWithRelationInput> = {
  name: "name",
  sku: "sku",
  price: "sellingPrice",
  stock: "quantityInStock",
};

function orderBy(params: ProductListParams): Prisma.ProductOrderByWithRelationInput[] {
  // id last, so rows with equal values keep a stable order across pages.
  return [{ [SORT_COLUMN[params.sort]]: params.dir }, { name: "asc" }, { id: "asc" }];
}

function selectFor(showCost: boolean) {
  return {
    id: true,
    sku: true,
    name: true,
    unit: true,
    sellingPrice: true,
    costPrice: showCost,
    quantityInStock: true,
    lowStockThreshold: true,
    imageUrl: true,
    isArchived: true,
    category: { select: { name: true } },
  } satisfies Prisma.ProductSelect;
}

/** Units sold per product in completed sales since `since`. */
export async function unitsSoldSince(
  productIds: string[],
  since: Date,
): Promise<Map<string, number>> {
  if (productIds.length === 0) return new Map();
  const groups = await prisma.saleItem.groupBy({
    by: ["productId"],
    where: {
      productId: { in: productIds },
      sale: { status: "COMPLETED", soldAt: { gte: since } },
    },
    _sum: { quantity: true },
  });
  return new Map(groups.map((g) => [g.productId, g._sum.quantity ?? 0]));
}

async function loadRows(
  where: Prisma.ProductWhereInput,
  params: ProductListParams,
  context: ProductListContext,
  showCost: boolean,
  paging?: { skip: number; take: number },
): Promise<ProductListRow[]> {
  const products = await prisma.product.findMany({
    where,
    orderBy: orderBy(params),
    select: selectFor(showCost),
    ...paging,
  });
  const now = context.now ?? new Date();
  const since = new Date(now.getTime() - SOLD_WINDOW_DAYS * 24 * 60 * 60 * 1000);
  const sold = await unitsSoldSince(
    products.map((p) => p.id),
    since,
  );

  return products.map((p) => {
    const row: ProductListRow = {
      id: p.id,
      sku: p.sku,
      name: p.name,
      categoryName: p.category?.name ?? null,
      unit: p.unit,
      sellingPrice: p.sellingPrice,
      quantityInStock: p.quantityInStock,
      lowStockThreshold: effectiveLowStockThreshold(
        p.lowStockThreshold,
        context.defaultLowStockThreshold,
      ),
      stockStatus: stockStatus(
        p.quantityInStock,
        p.lowStockThreshold,
        context.defaultLowStockThreshold,
      ),
      soldLast30Days: sold.get(p.id) ?? 0,
      imageUrl: p.imageUrl,
      isArchived: p.isArchived,
    };
    if (showCost && typeof p.costPrice === "number") row.costPrice = p.costPrice;
    return row;
  });
}

/** One page of the products list. */
export async function listProducts(
  params: ProductListParams,
  context: ProductListContext,
  pageSize: number = PRODUCT_PAGE_SIZE,
): Promise<ProductListPage> {
  const showCost = can(context.role, "product.cost.view");
  const where = productListWhere(params, context.defaultLowStockThreshold);
  const total = await prisma.product.count({ where });
  const pageCount = Math.max(1, Math.ceil(total / pageSize));
  const page = Math.min(params.page, pageCount);
  const rows =
    total === 0
      ? []
      : await loadRows(where, params, context, showCost, {
          skip: (page - 1) * pageSize,
          take: pageSize,
        });
  return { rows, total, page, pageSize, pageCount, showCost };
}

/** Every product matching the filters (no paging), for the CSV export. */
export async function listAllProducts(
  params: ProductListParams,
  context: ProductListContext,
): Promise<{ rows: ProductListRow[]; showCost: boolean }> {
  const showCost = can(context.role, "product.cost.view");
  const where = productListWhere(params, context.defaultLowStockThreshold);
  return { rows: await loadRows(where, params, context, showCost), showCost };
}

/** Does the business have any products at all (archived included)? For the empty state. */
export async function hasAnyProducts(): Promise<boolean> {
  return (await prisma.product.findFirst({ select: { id: true } })) !== null;
}

export type ProductDetail = {
  id: string;
  sku: string;
  name: string;
  description: string | null;
  categoryId: string | null;
  categoryName: string | null;
  categoryIsActive: boolean;
  unit: UnitOfMeasure;
  /** Pesewas. */
  sellingPrice: number;
  /** Pesewas. Present only for roles with product.cost.view. */
  costPrice?: number;
  quantityInStock: number;
  /** The product's own threshold (null → the business default applies). */
  ownLowStockThreshold: number | null;
  lowStockThreshold: number;
  stockStatus: StockStatus;
  imageUrl: string | null;
  isArchived: boolean;
};

/** One product, for its page and the edit form; null if it doesn't exist. Cost only with product.cost.view. */
export async function getProduct(
  productId: string,
  context: Omit<ProductListContext, "now">,
): Promise<ProductDetail | null> {
  const showCost = can(context.role, "product.cost.view");
  const p = await prisma.product.findUnique({
    where: { id: productId },
    select: {
      ...selectFor(showCost),
      description: true,
      categoryId: true,
      category: { select: { name: true, isActive: true } },
    },
  });
  if (!p) return null;
  const detail: ProductDetail = {
    id: p.id,
    sku: p.sku,
    name: p.name,
    description: p.description,
    categoryId: p.categoryId,
    categoryName: p.category?.name ?? null,
    categoryIsActive: p.category?.isActive ?? true,
    unit: p.unit,
    sellingPrice: p.sellingPrice,
    quantityInStock: p.quantityInStock,
    ownLowStockThreshold: p.lowStockThreshold,
    lowStockThreshold: effectiveLowStockThreshold(
      p.lowStockThreshold,
      context.defaultLowStockThreshold,
    ),
    stockStatus: stockStatus(
      p.quantityInStock,
      p.lowStockThreshold,
      context.defaultLowStockThreshold,
    ),
    imageUrl: p.imageUrl,
    isArchived: p.isArchived,
  };
  if (showCost && typeof p.costPrice === "number") detail.costPrice = p.costPrice;
  return detail;
}

/**
 * The SKU the next new product will probably get, to pre-fill the form. It is
 * only a suggestion: nothing is reserved, and the server allocates the real
 * number when the product is saved with the suggestion untouched.
 */
export async function suggestNextSku(): Promise<string> {
  const counter = await prisma.counter.findUnique({ where: { key: "sku" } });
  return formatSku((counter?.value ?? 0) + 1);
}
