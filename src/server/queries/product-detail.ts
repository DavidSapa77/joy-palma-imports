import "server-only";

import type { AdjustmentReason, MovementType, RequestStatus } from "@prisma/client";

import { prisma } from "@/lib/db";
import { REASON_LABELS } from "@/lib/stock-adjustment-rules";
import { type Access, accessOf, can } from "@/lib/permissions";
import {
  daysOfStockLeft,
  lastMonthsRange,
  monthlyUnits,
  SALES_WINDOW_DAYS,
  type MonthUnits,
} from "@/lib/product-stats";
import { getProduct, type ProductDetail } from "@/server/queries/products";

/**
 * Everything the product page shows (UI spec §4.8), filtered by role on the
 * server — what a role may not see is never selected, so it can't reach the
 * browser in any form:
 *
 * - cost, margin, profit: product.cost.view (+ report.profit for profit)
 * - sale amounts (unit price, line total): report.revenue
 * - who sold and the receipt number: sale.viewAll
 * - stock movements: stock.view
 * - customer requests: request.view
 *
 * Everyone who can open the page sees units: the monthly chart, units sold,
 * days of stock left and the last sale date.
 */

export const RECENT_SALE_LINES = 20;
export const MOVEMENTS_PAGE_SIZE = 20;
const PRICE_HISTORY_LIMIT = 50;
const REQUESTS_LIMIT = 50;
const DAY_MS = 24 * 60 * 60 * 1000;

export type ProductPageAccess = {
  cost: boolean;
  profit: boolean;
  saleAmounts: boolean;
  saleDetails: boolean;
  movements: boolean;
  requests: boolean;
};

export function productPageAccess(access: Access): ProductPageAccess {
  const cost = can(access, "product.cost.view");
  return {
    cost,
    profit: cost && can(access, "report.profit"),
    saleAmounts: can(access, "report.revenue"),
    saleDetails: can(access, "sale.viewAll"),
    movements: can(access, "stock.view"),
    requests: can(access, "request.view"),
  };
}

export type ProductStats = {
  unitsSold30d: number;
  /** Null when nothing sold in the last 30 days. */
  daysOfStockLeft: number | null;
  lastSoldAt: Date | null;
};

export type SaleLineRow = {
  id: string;
  soldAt: Date;
  quantity: number;
  /** Only with sale.viewAll (links to /sales/[saleId]). */
  saleId?: string;
  receiptNumber?: string;
  soldByName?: string;
  /** Pesewas; only with report.revenue. */
  unitPrice?: number;
  lineTotal?: number;
  /** Pesewas, before the sale's discount; only with product.cost.view + report.profit. */
  lineProfit?: number;
};

export type MovementRow = {
  id: string;
  occurredAt: Date;
  type: MovementType;
  quantityChange: number;
  balanceAfter: number;
  /** Receipt number, stock-in reference or adjustment reason. */
  reference: string;
  /** Sales and voids: the sale, for a link to its receipt. */
  saleId?: string;
  /** Adjustment reason, for adjustments. */
  reason?: AdjustmentReason;
  userName: string;
};

export type MovementsPage = {
  rows: MovementRow[];
  total: number;
  page: number;
  pageCount: number;
};

export type PriceHistoryRow = {
  id: string;
  changedAt: Date;
  oldSellingPrice: number;
  newSellingPrice: number;
  /** Only with product.cost.view. */
  oldCostPrice?: number;
  newCostPrice?: number;
  changedByName: string;
  note: string | null;
};

export type RequestRow = {
  id: string;
  requestedAt: Date;
  quantityWanted: number | null;
  note: string | null;
  status: RequestStatus;
  loggedByName: string;
};

export type ProductPageData = {
  product: ProductDetail;
  access: ProductPageAccess;
  stats: ProductStats;
  monthly: MonthUnits[];
  sales: SaleLineRow[];
  movements: MovementsPage | null;
  priceHistory: PriceHistoryRow[];
  requests: RequestRow[] | null;
};

export type ProductPageContext = Access & {
  defaultLowStockThreshold: number;
  timeZone: string;
  movementsPage?: number;
  now?: Date;
};

const completedSaleOf = (productId: string) => ({
  productId,
  sale: { status: "COMPLETED" as const },
});

async function loadStats(product: ProductDetail, now: Date): Promise<ProductStats> {
  const since = new Date(now.getTime() - SALES_WINDOW_DAYS * DAY_MS);
  const [window, last] = await Promise.all([
    prisma.saleItem.aggregate({
      where: { productId: product.id, sale: { status: "COMPLETED", soldAt: { gte: since } } },
      _sum: { quantity: true },
    }),
    prisma.saleItem.findFirst({
      where: completedSaleOf(product.id),
      orderBy: { sale: { soldAt: "desc" } },
      select: { sale: { select: { soldAt: true } } },
    }),
  ]);
  const unitsSold30d = window._sum.quantity ?? 0;
  return {
    unitsSold30d,
    daysOfStockLeft: daysOfStockLeft(product.quantityInStock, unitsSold30d),
    lastSoldAt: last?.sale.soldAt ?? null,
  };
}

async function loadMonthly(productId: string, now: Date, timeZone: string) {
  const range = lastMonthsRange(now, timeZone);
  const lines = await prisma.saleItem.findMany({
    where: {
      productId,
      sale: { status: "COMPLETED", soldAt: { gte: range.start, lt: range.end } },
    },
    select: { quantity: true, sale: { select: { soldAt: true } } },
  });
  return monthlyUnits(
    lines.map((l) => ({ soldAt: l.sale.soldAt, quantity: l.quantity })),
    now,
    timeZone,
  );
}

async function loadSales(productId: string, access: ProductPageAccess): Promise<SaleLineRow[]> {
  const lines = await prisma.saleItem.findMany({
    where: completedSaleOf(productId),
    orderBy: [{ sale: { soldAt: "desc" } }, { id: "desc" }],
    take: RECENT_SALE_LINES,
    select: {
      id: true,
      quantity: true,
      unitPrice: access.saleAmounts,
      lineTotal: access.saleAmounts || access.profit,
      lineCost: access.profit,
      sale: {
        select: {
          id: true,
          soldAt: true,
          receiptNumber: access.saleDetails,
          soldBy: access.saleDetails ? { select: { name: true } } : false,
        },
      },
    },
  });
  return lines.map((l) => {
    const row: SaleLineRow = { id: l.id, soldAt: l.sale.soldAt, quantity: l.quantity };
    if (access.saleDetails) {
      row.saleId = l.sale.id;
      row.receiptNumber = l.sale.receiptNumber;
      row.soldByName = l.sale.soldBy?.name;
    }
    if (access.saleAmounts) {
      row.unitPrice = l.unitPrice;
      row.lineTotal = l.lineTotal;
    }
    if (access.profit && typeof l.lineTotal === "number" && typeof l.lineCost === "number") {
      row.lineProfit = l.lineTotal - l.lineCost;
    }
    return row;
  });
}

async function loadMovements(productId: string, requestedPage: number): Promise<MovementsPage> {
  const total = await prisma.stockMovement.count({ where: { productId } });
  const pageCount = Math.max(1, Math.ceil(total / MOVEMENTS_PAGE_SIZE));
  const page = Math.min(Math.max(1, requestedPage), pageCount);
  const movements = await prisma.stockMovement.findMany({
    where: { productId },
    orderBy: [{ occurredAt: "desc" }, { id: "desc" }],
    skip: (page - 1) * MOVEMENTS_PAGE_SIZE,
    take: MOVEMENTS_PAGE_SIZE,
    select: {
      id: true,
      occurredAt: true,
      type: true,
      quantityChange: true,
      balanceAfter: true,
      referenceId: true,
      user: { select: { name: true } },
    },
  });

  const idsOf = (...types: MovementType[]) =>
    movements.filter((m) => types.includes(m.type)).map((m) => m.referenceId);
  const [sales, stockIns, adjustments] = await Promise.all([
    prisma.sale.findMany({
      where: { id: { in: idsOf("SALE", "SALE_VOID") } },
      select: { id: true, receiptNumber: true },
    }),
    prisma.stockIn.findMany({
      where: { id: { in: idsOf("STOCK_IN") } },
      select: { id: true, reference: true },
    }),
    prisma.stockAdjustment.findMany({
      where: { id: { in: idsOf("ADJUSTMENT") } },
      select: { id: true, reason: true },
    }),
  ]);
  const receipt = new Map(sales.map((s) => [s.id, s.receiptNumber]));
  const stockInRef = new Map(stockIns.map((s) => [s.id, s.reference]));
  const reason = new Map(adjustments.map((a) => [a.id, a.reason]));

  const rows = movements.map((m): MovementRow => {
    const adjustmentReason = reason.get(m.referenceId);
    return {
      id: m.id,
      occurredAt: m.occurredAt,
      type: m.type,
      quantityChange: m.quantityChange,
      balanceAfter: m.balanceAfter,
      reference:
        m.type === "STOCK_IN"
          ? (stockInRef.get(m.referenceId) ?? "—")
          : m.type === "ADJUSTMENT"
            ? adjustmentReason
              ? REASON_LABELS[adjustmentReason]
              : "—"
            : (receipt.get(m.referenceId) ?? "—"),
      ...(adjustmentReason && { reason: adjustmentReason }),
      ...((m.type === "SALE" || m.type === "SALE_VOID") &&
        receipt.has(m.referenceId) && { saleId: m.referenceId }),
      userName: m.user.name,
    };
  });
  return { rows, total, page, pageCount };
}

async function loadPriceHistory(
  productId: string,
  access: ProductPageAccess,
): Promise<PriceHistoryRow[]> {
  const rows = await prisma.priceHistory.findMany({
    where: { productId },
    orderBy: [{ changedAt: "desc" }, { id: "desc" }],
    take: PRICE_HISTORY_LIMIT,
    select: {
      id: true,
      changedAt: true,
      oldSellingPrice: true,
      newSellingPrice: true,
      oldCostPrice: access.cost,
      newCostPrice: access.cost,
      note: true,
      changedBy: { select: { name: true } },
    },
  });
  return rows.map((r) => {
    const row: PriceHistoryRow = {
      id: r.id,
      changedAt: r.changedAt,
      oldSellingPrice: r.oldSellingPrice,
      newSellingPrice: r.newSellingPrice,
      changedByName: r.changedBy.name,
      note: r.note,
    };
    if (access.cost && typeof r.oldCostPrice === "number" && typeof r.newCostPrice === "number") {
      row.oldCostPrice = r.oldCostPrice;
      row.newCostPrice = r.newCostPrice;
    }
    return row;
  });
}

async function loadRequests(productId: string): Promise<RequestRow[]> {
  const rows = await prisma.customerRequest.findMany({
    where: { productId },
    orderBy: [{ requestedAt: "desc" }, { id: "desc" }],
    take: REQUESTS_LIMIT,
    select: {
      id: true,
      requestedAt: true,
      quantityWanted: true,
      note: true,
      status: true,
      loggedBy: { select: { name: true } },
    },
  });
  return rows.map(({ loggedBy, ...r }) => ({ ...r, loggedByName: loggedBy.name }));
}

/** Null if the product doesn't exist. */
export async function getProductPage(
  productId: string,
  context: ProductPageContext,
): Promise<ProductPageData | null> {
  const product = await getProduct(productId, {
    ...accessOf(context),
    defaultLowStockThreshold: context.defaultLowStockThreshold,
  });
  if (!product) return null;
  const access = productPageAccess(context);
  const now = context.now ?? new Date();

  const [stats, monthly, sales, movements, priceHistory, requests] = await Promise.all([
    loadStats(product, now),
    loadMonthly(product.id, now, context.timeZone),
    loadSales(product.id, access),
    access.movements ? loadMovements(product.id, context.movementsPage ?? 1) : null,
    loadPriceHistory(product.id, access),
    access.requests ? loadRequests(product.id) : null,
  ]);
  return { product, access, stats, monthly, sales, movements, priceHistory, requests };
}
