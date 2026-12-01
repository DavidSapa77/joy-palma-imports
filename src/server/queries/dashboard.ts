import "server-only";

import type { Role, SaleStatus } from "@prisma/client";

import { NOT_SELLING_DAYS, type TrendView } from "@/lib/dashboard";
import { getPeriodRange, toBusinessDate, type DateRange } from "@/lib/dates";
import { prisma } from "@/lib/db";
import { assertCan, can } from "@/lib/permissions";
import type { Granularity } from "@/lib/report-math";
import {
  getMostRequested,
  getRevenueTrend,
  getSlowMovers,
  reportAccess,
  type MostRequestedRow,
  type ReportContext,
  type SlowMoverRow,
  type TrendPoint,
} from "@/server/queries/reports";

/**
 * Dashboard cards (UI spec §4.3). The page shows a card only when the role
 * may see it (dashboardAccess), and every query checks the role again here,
 * so nothing reaches the browser by accident:
 *
 * - Business figures (KPIs, trend, top sellers, not selling, restock): report.revenue
 *   — Sales Staff never get them; they see only their own sales today.
 * - Gross profit: report.profit + product.cost.view (reports.ts strips it).
 * - Most requested: request.view. Recent sales: sale.viewAll.
 * - Action buttons: Receive stock (stock.in), Log request (request.create),
 *   New sale (sale.create). Viewers get none.
 */

export type DashboardAccess = {
  /** Owner/Manager/Viewer dashboard (report.revenue); otherwise the simplified Sales one. */
  business: boolean;
  profit: boolean;
  requests: boolean;
  recentSales: boolean;
  newSale: boolean;
  receiveStock: boolean;
  logRequest: boolean;
};

export function dashboardAccess(role: Role): DashboardAccess {
  return {
    business: can(role, "report.revenue"),
    profit: reportAccess(role).profit,
    requests: can(role, "request.view"),
    recentSales: can(role, "sale.viewAll"),
    newSale: can(role, "sale.create"),
    receiveStock: can(role, "stock.in"),
    logRequest: can(role, "request.create"),
  };
}

export type DashboardContext = ReportContext & { defaultLowStockThreshold: number };

const DAY_MS = 24 * 60 * 60 * 1000;

/** "30 days": the last 30 business days including today, by day. "12 months": this month and the 11 before, by month. */
export function trendRange(
  view: TrendView,
  timeZone: string,
  now: Date = new Date(),
): { range: DateRange; granularity: Granularity } {
  if (view === "12m") {
    return { range: getPeriodRange("last12Months", timeZone, { now }), granularity: "month" };
  }
  const today = toBusinessDate(now, timeZone);
  const iso = (d: Date) => d.toISOString().slice(0, 10);
  const from = new Date(Date.UTC(today.year, today.month - 1, today.day - 29));
  const to = new Date(Date.UTC(today.year, today.month - 1, today.day));
  return {
    range: getPeriodRange("custom", timeZone, { from: iso(from), to: iso(to) }),
    granularity: "day",
  };
}

export async function getDashboardTrend(view: TrendView, ctx: ReportContext) {
  const { range, granularity } = trendRange(view, ctx.timeZone, ctx.now);
  const points: TrendPoint[] = await getRevenueTrend(range, granularity, ctx);
  return { granularity, points };
}

// ---------------------------------------------------------------------------
// Low stock (every role that can see products)

export type LowStockRow = {
  productId: string;
  name: string;
  sku: string;
  quantityInStock: number;
  /** The product's own threshold or the business default. */
  threshold: number;
};

/** Unarchived products at or below their low-stock threshold, out of stock first. */
export async function getLowStock(
  ctx: Pick<DashboardContext, "role" | "defaultLowStockThreshold">,
  limit = 5,
): Promise<{ rows: LowStockRow[]; total: number }> {
  assertCan(ctx.role, "product.view");
  const rows = await prisma.$queryRaw<(LowStockRow & { total: bigint })[]>`
    SELECT id AS "productId", name, sku, "quantityInStock",
           COALESCE("lowStockThreshold", ${ctx.defaultLowStockThreshold}::int) AS threshold,
           COUNT(*) OVER () AS total
    FROM "Product"
    WHERE "isArchived" = FALSE
      AND "quantityInStock" <= COALESCE("lowStockThreshold", ${ctx.defaultLowStockThreshold}::int)
    ORDER BY "quantityInStock" ASC, name ASC, id ASC
    LIMIT ${Math.max(1, Math.trunc(limit))}`;
  return {
    rows: rows.map(({ total: _total, ...row }) => row),
    total: Number(rows[0]?.total ?? 0),
  };
}

// ---------------------------------------------------------------------------
// Most requested items that aren't on the shelf (last 30 days, open requests)

export async function getRequestedNotInStock(
  ctx: ReportContext,
  limit = 5,
): Promise<MostRequestedRow[]> {
  const now = ctx.now ?? new Date();
  const rows = await getMostRequested(
    { start: new Date(now.getTime() - 30 * DAY_MS), end: now },
    { status: "OPEN", limit: 500 },
    ctx,
  );
  return rows.filter((r) => !r.inCatalogue || r.inStock === 0).slice(0, limit);
}

// ---------------------------------------------------------------------------
// Not selling: in stock, no sale for 30+ days

export async function getNotSelling(ctx: ReportContext, limit = 5): Promise<SlowMoverRow[]> {
  const now = ctx.now ?? new Date();
  const rows = await getSlowMovers(
    { start: new Date(now.getTime() - NOT_SELLING_DAYS * DAY_MS), end: now },
    { maxUnits: 0, limit: 500 },
    ctx,
  );
  return rows.filter((r) => r.daysSince >= NOT_SELLING_DAYS).slice(0, limit);
}

// ---------------------------------------------------------------------------
// Recent sales (sale.viewAll)

export type RecentSaleRow = {
  id: string;
  receiptNumber: string;
  soldAt: Date;
  /** Pesewas, after discount. */
  total: number;
  status: SaleStatus;
  soldByName: string;
  itemCount: number;
};

export async function getRecentSales(
  ctx: Pick<ReportContext, "role">,
  limit = 5,
): Promise<RecentSaleRow[]> {
  assertCan(ctx.role, "sale.viewAll");
  const sales = await prisma.sale.findMany({
    orderBy: [{ soldAt: "desc" }, { id: "desc" }],
    take: limit,
    select: {
      id: true,
      receiptNumber: true,
      soldAt: true,
      total: true,
      status: true,
      soldBy: { select: { name: true } },
      items: { select: { quantity: true } },
    },
  });
  return sales.map(({ soldBy, items, ...s }) => ({
    ...s,
    soldByName: soldBy.name,
    itemCount: items.reduce((sum, i) => sum + i.quantity, 0),
  }));
}

// ---------------------------------------------------------------------------
// "My sales today" (Sales Staff dashboard; anyone who records sales)

export type MySalesToday = { count: number; total: number; items: number };

/** The signed-in user's own completed sales today (business time zone). Never anyone else's. */
export async function getMySalesToday(
  user: { id: string; role: Role },
  { timeZone, now = new Date() }: { timeZone: string; now?: Date },
): Promise<MySalesToday> {
  assertCan(user.role, "sale.create");
  const today = getPeriodRange("today", timeZone, { now });
  const where = {
    soldById: user.id,
    status: "COMPLETED" as const,
    soldAt: { gte: today.start, lt: today.end },
  };
  const [sales, items] = await Promise.all([
    prisma.sale.aggregate({ where, _count: { _all: true }, _sum: { total: true } }),
    prisma.saleItem.aggregate({ where: { sale: where }, _sum: { quantity: true } }),
  ]);
  return {
    count: sales._count._all,
    total: sales._sum.total ?? 0,
    items: items._sum.quantity ?? 0,
  };
}
