import "server-only";

import { type PaymentMethod, Prisma, type RequestStatus, type Role } from "@prisma/client";

import {
  getPeriodRange,
  getPreviousPeriod,
  startOfBusinessDay,
  toBusinessDate,
  type DateRange,
} from "@/lib/dates";
import { prisma } from "@/lib/db";
import { type Access, assertCan, can, ForbiddenError, roleCan, ROLES } from "@/lib/permissions";
import {
  bucketKey,
  bucketKeys,
  calendarDaysBetween,
  detectSeason,
  detectYearlyPeak,
  compareRestock,
  marginPct,
  percentChange,
  percentOf,
  RESTOCK_WINDOW_DAYS,
  restockActionLabel,
  restockReason,
  scoreRestock,
  SEASON_RULES,
  sellThroughPct,
  type Granularity,
  type RestockAction,
  type Season,
  type YearlyPeak,
} from "@/lib/report-math";
import {
  requestStatusCondition,
  type RequestGroup,
  type RequestStatusFilter,
} from "@/lib/request-rules";
import { loadRequestGroups } from "@/server/queries/requests";

/**
 * Dashboard and report queries (PRD F7/F8, DATABASE_MODEL §7, UI spec §4.3
 * and §4.13).
 *
 * Every query:
 * - counts COMPLETED sales only (voided sales never count — the Staff
 *   Activity "voids" columns are the one place voids are shown, as voids);
 * - takes a half-open UTC range [start, end) built from business-time-zone
 *   periods (lib/dates getPeriodRange), and buckets by day/month in the
 *   business time zone;
 * - checks the viewer's role on the server, and removes cost, COGS, profit
 *   and margin from the result unless the role may see them, so they never
 *   reach the browser.
 *
 * Profit labels (PRD F8, UI spec §4.13): per-product and per-category profit
 * comes from line totals — BEFORE the sale-level discount. KPIs, the revenue
 * trend and the monthly summary use sale totals — AFTER discounts.
 */

/** Who is asking (role + effective permissions) and where/when. */
export type ReportContext = Access & {
  /** Business time zone (Settings). */
  timeZone: string;
  /** Reference "now" (tests, the dev-data check); defaults to the current time. */
  now?: Date;
};

export type ReportAccess = {
  /** Profit, COGS and margin: report.profit and product.cost.view. */
  profit: boolean;
  /** Values at cost (stock value): product.cost.view. */
  cost: boolean;
};

export function reportAccess(access: Access): ReportAccess {
  const cost = can(access, "product.cost.view");
  return { cost, profit: cost && can(access, "report.profit") };
}

const DAY_MS = 24 * 60 * 60 * 1000;
const MAX_LIMIT = 500;

/** PostgreSQL COUNT/SUM come back as bigint; money stays integer pesewas. */
type DbInt = bigint | number | null;
const int = (value: DbInt): number => (value === null ? 0 : Number(value));

/** 1…MAX_LIMIT; a missing or non-numeric limit uses the fallback. */
const clampLimit = (limit: number | undefined, fallback: number) =>
  Math.min(Math.max(Math.trunc(Number.isFinite(limit) ? limit! : fallback), 1), MAX_LIMIT);

/**
 * An instant as a UTC `timestamp` (without time zone) — how Prisma stores
 * DateTime columns. Passing a Date straight into raw SQL would compare it in
 * the database session's TimeZone, which need not be UTC (e.g. a local
 * PostgreSQL set to the machine's zone), shifting every boundary.
 *
 * Built from epoch seconds with to_timestamp(): both functions are IMMUTABLE,
 * so PostgreSQL computes the bound once. A text parameter cast to timestamptz
 * is only STABLE and was re-parsed for every row (in FILTER clauses that
 * cost ~0.2 s on 25,000 sale lines — Task 10.2 performance).
 */
const utc = (instant: Date) =>
  Prisma.sql`(to_timestamp(${instant.getTime() / 1000}::double precision) AT TIME ZONE 'UTC')`;

/** Local (business time zone) timestamp of a UTC `timestamp` column. */
const local = (column: Prisma.Sql, timeZone: string) =>
  Prisma.sql`((${column} AT TIME ZONE 'UTC') AT TIME ZONE ${timeZone})`;

const categoryFilter = (categoryId: string | undefined) =>
  categoryId ? Prisma.sql`AND p."categoryId" = ${categoryId}` : Prisma.empty;

/** Units, revenue (line totals) and profit (line totals − line costs) per product in a range. */
const productLinesCte = (range: DateRange) => Prisma.sql`
  SELECT si."productId",
         SUM(si.quantity)                    AS units,
         SUM(si."lineTotal")                 AS revenue,
         SUM(si."lineTotal" - si."lineCost") AS profit
  FROM "SaleItem" si
  JOIN "Sale" s ON s.id = si."saleId"
  WHERE s.status = 'COMPLETED' AND s."soldAt" >= ${utc(range.start)} AND s."soldAt" < ${utc(range.end)}
  GROUP BY si."productId"`;

// ===========================================================================
// KPIs (dashboard)

export type Kpi = { value: number; previous: number; changePct: number | null };

export type Kpis = {
  range: DateRange;
  previousRange: DateRange;
  /** Pesewas, after discounts (Σ sale totals). */
  revenue: Kpi;
  salesCount: Kpi;
  itemsSold: Kpi;
  /** Pesewas, after discounts. Only with profit access. */
  grossProfit?: Kpi;
  /** Gross profit ÷ revenue for the period. Only with profit access. */
  grossMarginPct?: number | null;
};

type Totals = { salesCount: number; revenue: number; profit: number; items: number };

async function periodTotals(range: DateRange): Promise<Totals> {
  const [row] = await prisma.$queryRaw<
    { sales_count: DbInt; revenue: DbInt; profit: DbInt; items: DbInt }[]
  >`
    WITH s AS (
      SELECT id, total, "totalCost" FROM "Sale"
      WHERE status = 'COMPLETED' AND "soldAt" >= ${utc(range.start)} AND "soldAt" < ${utc(range.end)}
    )
    SELECT (SELECT COUNT(*) FROM s)                          AS sales_count,
           (SELECT SUM(total) FROM s)                        AS revenue,
           (SELECT SUM(total - "totalCost") FROM s)          AS profit,
           (SELECT SUM(si.quantity) FROM "SaleItem" si JOIN s ON s.id = si."saleId") AS items`;
  return {
    salesCount: int(row?.sales_count ?? null),
    revenue: int(row?.revenue ?? null),
    profit: int(row?.profit ?? null),
    items: int(row?.items ?? null),
  };
}

const kpi = (value: number, previous: number): Kpi => ({
  value,
  previous,
  changePct: percentChange(value, previous),
});

/** Revenue, sales, items and gross profit for `range`, each compared with the previous equivalent period. */
export async function getKpis(range: DateRange, ctx: ReportContext): Promise<Kpis> {
  assertCan(ctx, "report.revenue");
  const previousRange = getPreviousPeriod(range, ctx.timeZone);
  const [current, previous] = await Promise.all([periodTotals(range), periodTotals(previousRange)]);
  const kpis: Kpis = {
    range,
    previousRange,
    revenue: kpi(current.revenue, previous.revenue),
    salesCount: kpi(current.salesCount, previous.salesCount),
    itemsSold: kpi(current.items, previous.items),
  };
  if (reportAccess(ctx).profit) {
    kpis.grossProfit = kpi(current.profit, previous.profit);
    kpis.grossMarginPct = marginPct(current.profit, current.revenue);
  }
  return kpis;
}

// ===========================================================================
// Revenue trend (dashboard chart)

export type TrendPoint = {
  /** "2026-11-05" (day) or "2026-11" (month), business time zone. */
  key: string;
  /** Pesewas, after discounts. */
  revenue: number;
  salesCount: number;
};

/** Revenue per day or month, with empty days/months as zero. */
export async function getRevenueTrend(
  range: DateRange,
  granularity: Granularity,
  ctx: ReportContext,
): Promise<TrendPoint[]> {
  assertCan(ctx, "report.revenue");
  const keys = bucketKeys(range, ctx.timeZone, granularity);
  const format = granularity === "month" ? "YYYY-MM" : "YYYY-MM-DD";
  const rows = await prisma.$queryRaw<{ key: string; revenue: DbInt; sales_count: DbInt }[]>`
    SELECT to_char(${local(Prisma.sql`"soldAt"`, ctx.timeZone)}, ${format}) AS key,
           SUM(total) AS revenue,
           COUNT(*)   AS sales_count
    FROM "Sale"
    WHERE status = 'COMPLETED' AND "soldAt" >= ${utc(range.start)} AND "soldAt" < ${utc(range.end)}
    GROUP BY 1`;
  const byKey = new Map(rows.map((r) => [r.key, r]));
  return keys.map((key) => {
    const row = byKey.get(key);
    return { key, revenue: int(row?.revenue ?? null), salesCount: int(row?.sales_count ?? null) };
  });
}

// ===========================================================================
// Best sellers

export const BEST_SELLER_SORTS = ["quantity", "revenue", "profit"] as const;
export type BestSellerSort = (typeof BEST_SELLER_SORTS)[number];

export type BestSellerRow = {
  rank: number;
  productId: string;
  name: string;
  sku: string;
  categoryName: string | null;
  units: number;
  /** Pesewas, line totals (before discounts). */
  revenue: number;
  /** Share of the revenue of all products in the report (same period and category filter). */
  sharePct: number | null;
  /** Pesewas, before discounts. Only with profit access. */
  profit?: number;
  marginPct?: number | null;
};

export type BestSellerOptions = {
  sortBy?: BestSellerSort;
  categoryId?: string;
  /** Default 10. */
  limit?: number;
};

const BEST_SELLER_ORDER: Record<BestSellerSort, Prisma.Sql> = {
  quantity: Prisma.sql`l.units DESC, l.revenue DESC`,
  revenue: Prisma.sql`l.revenue DESC, l.units DESC`,
  profit: Prisma.sql`l.profit DESC, l.revenue DESC`,
};

export async function getBestSellers(
  range: DateRange,
  options: BestSellerOptions,
  ctx: ReportContext,
): Promise<BestSellerRow[]> {
  assertCan(ctx, "report.revenue");
  const access = reportAccess(ctx);
  const sortBy = options.sortBy ?? "quantity";
  // Even the order would reveal which products earn most.
  if (sortBy === "profit" && !access.profit) throw new ForbiddenError("report.profit");

  const rows = await prisma.$queryRaw<
    {
      productId: string;
      name: string;
      sku: string;
      categoryName: string | null;
      units: DbInt;
      revenue: DbInt;
      profit: DbInt;
      totalRevenue: DbInt;
    }[]
  >`
    WITH l AS (${productLinesCte(range)})
    SELECT p.id AS "productId", p.name, p.sku, c.name AS "categoryName",
           l.units, l.revenue, l.profit,
           (SUM(l.revenue) OVER ())::bigint AS "totalRevenue"
    FROM l
    JOIN "Product" p ON p.id = l."productId"
    LEFT JOIN "Category" c ON c.id = p."categoryId"
    WHERE TRUE ${categoryFilter(options.categoryId)}
    ORDER BY ${BEST_SELLER_ORDER[sortBy]}, p.name ASC, p.id ASC
    LIMIT ${clampLimit(options.limit, 10)}`;

  return rows.map((r, index) => {
    const revenue = int(r.revenue);
    const row: BestSellerRow = {
      rank: index + 1,
      productId: r.productId,
      name: r.name,
      sku: r.sku,
      categoryName: r.categoryName,
      units: int(r.units),
      revenue,
      sharePct: percentOf(revenue, int(r.totalRevenue)),
    };
    if (access.profit) {
      row.profit = int(r.profit);
      row.marginPct = marginPct(row.profit, revenue);
    }
    return row;
  });
}

// ===========================================================================
// Slow movers / dead stock

/** Default: products that sold at most this many units in the period. */
export const SLOW_MOVER_MAX_UNITS = 2;

export type SlowMoverRow = {
  productId: string;
  name: string;
  sku: string;
  categoryName: string | null;
  inStock: number;
  unitsSold: number;
  /** Last completed sale at any time (null: never sold). */
  lastSoldAt: Date | null;
  /**
   * "Days since": calendar days since the last sale — or, for a product never
   * sold, since it was first received (or created, if never received).
   */
  daysSince: number;
  /** Pesewas: stock × current cost price. Only with cost access. */
  stockValueAtCost?: number;
};

export type SlowMoverOptions = {
  /** Default SLOW_MOVER_MAX_UNITS. */
  maxUnits?: number;
  categoryId?: string;
  /** Default 50. */
  limit?: number;
};

/** In-stock, unarchived products that sold ≤ maxUnits in the period; longest idle first. */
export async function getSlowMovers(
  range: DateRange,
  options: SlowMoverOptions,
  ctx: ReportContext,
): Promise<SlowMoverRow[]> {
  assertCan(ctx, "report.revenue");
  const access = reportAccess(ctx);
  const now = ctx.now ?? new Date();
  const maxUnits = Math.max(0, Math.trunc(options.maxUnits ?? SLOW_MOVER_MAX_UNITS));

  const rows = await prisma.$queryRaw<
    {
      productId: string;
      name: string;
      sku: string;
      categoryName: string | null;
      inStock: number;
      costPrice: number;
      units: DbInt;
      lastSoldAt: Date | null;
      firstReceivedAt: Date | null;
      createdAt: Date;
    }[]
  >`
    WITH l AS (${productLinesCte(range)}),
    last_sale AS (
      SELECT si."productId", MAX(s."soldAt") AS at
      FROM "SaleItem" si JOIN "Sale" s ON s.id = si."saleId"
      WHERE s.status = 'COMPLETED' AND s."soldAt" < ${utc(now)}
      GROUP BY si."productId"
    ),
    first_in AS (
      SELECT sii."productId", MIN(st."receivedAt") AS at
      FROM "StockInItem" sii JOIN "StockIn" st ON st.id = sii."stockInId"
      GROUP BY sii."productId"
    )
    SELECT p.id AS "productId", p.name, p.sku, c.name AS "categoryName",
           p."quantityInStock" AS "inStock", p."costPrice",
           l.units, last_sale.at AS "lastSoldAt", first_in.at AS "firstReceivedAt",
           p."createdAt"
    FROM "Product" p
    LEFT JOIN "Category" c ON c.id = p."categoryId"
    LEFT JOIN l ON l."productId" = p.id
    LEFT JOIN last_sale ON last_sale."productId" = p.id
    LEFT JOIN first_in ON first_in."productId" = p.id
    WHERE p."isArchived" = FALSE AND p."quantityInStock" > 0
      AND COALESCE(l.units, 0) <= ${maxUnits}
      ${categoryFilter(options.categoryId)}`;

  return rows
    .map((r) => {
      const since = r.lastSoldAt ?? r.firstReceivedAt ?? r.createdAt;
      const row: SlowMoverRow = {
        productId: r.productId,
        name: r.name,
        sku: r.sku,
        categoryName: r.categoryName,
        inStock: r.inStock,
        unitsSold: int(r.units),
        lastSoldAt: r.lastSoldAt,
        daysSince: Math.max(0, calendarDaysBetween(since, now, ctx.timeZone)),
      };
      if (access.cost) row.stockValueAtCost = r.inStock * r.costPrice;
      return row;
    })
    .sort(
      (a, b) =>
        b.daysSince - a.daysSince ||
        a.unitsSold - b.unitsSold ||
        b.inStock - a.inStock ||
        a.name.localeCompare(b.name),
    )
    .slice(0, clampLimit(options.limit, 50));
}

// ===========================================================================
// Sell-through

export type SellThroughRow = {
  productId: string;
  name: string;
  sku: string;
  categoryName: string | null;
  /** Stock at the start of the period (from the movement ledger). */
  openingStock: number;
  /** Units received by stock-ins in the period. */
  unitsReceived: number;
  unitsSold: number;
  /** unitsSold ÷ (openingStock + unitsReceived); null with nothing to sell. */
  sellThroughPct: number | null;
};

/** Per product with stock or sales in the period; highest sell-through first. */
export async function getSellThrough(
  range: DateRange,
  options: { categoryId?: string },
  ctx: ReportContext,
): Promise<SellThroughRow[]> {
  assertCan(ctx, "report.revenue");
  const rows = await prisma.$queryRaw<
    {
      productId: string;
      name: string;
      sku: string;
      categoryName: string | null;
      opening: DbInt;
      received: DbInt;
      units: DbInt;
    }[]
  >`
    WITH l AS (${productLinesCte(range)}),
    opening AS (
      SELECT "productId", SUM("quantityChange") AS qty
      FROM "StockMovement" WHERE "occurredAt" < ${utc(range.start)}
      GROUP BY "productId"
    ),
    received AS (
      SELECT sii."productId", SUM(sii.quantity) AS qty
      FROM "StockInItem" sii JOIN "StockIn" st ON st.id = sii."stockInId"
      WHERE st."receivedAt" >= ${utc(range.start)} AND st."receivedAt" < ${utc(range.end)}
      GROUP BY sii."productId"
    )
    SELECT p.id AS "productId", p.name, p.sku, c.name AS "categoryName",
           GREATEST(COALESCE(opening.qty, 0), 0) AS opening,
           received.qty AS received, l.units
    FROM "Product" p
    LEFT JOIN "Category" c ON c.id = p."categoryId"
    LEFT JOIN l ON l."productId" = p.id
    LEFT JOIN opening ON opening."productId" = p.id
    LEFT JOIN received ON received."productId" = p.id
    WHERE (opening.qty > 0 OR received.qty > 0 OR l.units > 0)
      ${categoryFilter(options.categoryId)}`;

  return rows
    .map((r) => {
      const openingStock = int(r.opening);
      const unitsReceived = int(r.received);
      const unitsSold = int(r.units);
      return {
        productId: r.productId,
        name: r.name,
        sku: r.sku,
        categoryName: r.categoryName,
        openingStock,
        unitsReceived,
        unitsSold,
        sellThroughPct: sellThroughPct(unitsSold, openingStock, unitsReceived),
      };
    })
    .sort(
      (a, b) =>
        (b.sellThroughPct ?? -1) - (a.sellThroughPct ?? -1) ||
        b.unitsSold - a.unitsSold ||
        a.name.localeCompare(b.name),
    );
}

// ===========================================================================
// Monthly summary

export type MonthlySummaryRow = {
  /** "2026-11", business time zone. */
  month: string;
  salesCount: number;
  units: number;
  /** Pesewas, after discounts (Σ sale totals). */
  revenue: number;
  discounts: number;
  /** Pesewas. Only with profit access. */
  cogs?: number;
  /** Pesewas, after discounts. Only with profit access. */
  grossProfit?: number;
  marginPct?: number | null;
};

export type MonthlySummary = {
  months: MonthlySummaryRow[];
  totals: Omit<MonthlySummaryRow, "month">;
};

export async function getMonthlySummary(
  range: DateRange,
  ctx: ReportContext,
): Promise<MonthlySummary> {
  assertCan(ctx, "report.revenue");
  const access = reportAccess(ctx);
  const keys = bucketKeys(range, ctx.timeZone, "month");
  const rows = await prisma.$queryRaw<
    {
      month: string;
      sales_count: DbInt;
      units: DbInt;
      revenue: DbInt;
      discounts: DbInt;
      cogs: DbInt;
    }[]
  >`
    WITH s AS (
      SELECT id, total, discount, "totalCost",
             to_char(${local(Prisma.sql`"soldAt"`, ctx.timeZone)}, 'YYYY-MM') AS month
      FROM "Sale"
      WHERE status = 'COMPLETED' AND "soldAt" >= ${utc(range.start)} AND "soldAt" < ${utc(range.end)}
    ),
    u AS (
      SELECT si."saleId", SUM(si.quantity) AS units
      FROM "SaleItem" si JOIN s ON s.id = si."saleId"
      GROUP BY si."saleId"
    )
    SELECT s.month, COUNT(*) AS sales_count, SUM(u.units)::bigint AS units,
           SUM(s.total) AS revenue, SUM(s.discount) AS discounts, SUM(s."totalCost") AS cogs
    FROM s LEFT JOIN u ON u."saleId" = s.id
    GROUP BY s.month`;
  const byMonth = new Map(rows.map((r) => [r.month, r]));

  const build = (
    salesCount: number,
    units: number,
    revenue: number,
    discounts: number,
    cogs: number,
  ): Omit<MonthlySummaryRow, "month"> => {
    const row: Omit<MonthlySummaryRow, "month"> = { salesCount, units, revenue, discounts };
    if (access.profit) {
      row.cogs = cogs;
      row.grossProfit = revenue - cogs;
      row.marginPct = marginPct(revenue - cogs, revenue);
    }
    return row;
  };

  const sums = { salesCount: 0, units: 0, revenue: 0, discounts: 0, cogs: 0 };
  const months = keys.map((month) => {
    const r = byMonth.get(month);
    const values = {
      salesCount: int(r?.sales_count ?? null),
      units: int(r?.units ?? null),
      revenue: int(r?.revenue ?? null),
      discounts: int(r?.discounts ?? null),
      cogs: int(r?.cogs ?? null),
    };
    for (const k of Object.keys(sums) as (keyof typeof sums)[]) sums[k] += values[k];
    return {
      month,
      ...build(values.salesCount, values.units, values.revenue, values.discounts, values.cogs),
    };
  });
  return {
    months,
    totals: build(sums.salesCount, sums.units, sums.revenue, sums.discounts, sums.cogs),
  };
}

// ===========================================================================
// Seasonality (heatmap)

/** A calendar year, the current month and the 11 before it, or any range (the report's period). */
export type SeasonalityPeriod = { year: number } | "last12Months" | DateRange;

export type SeasonalityRow = {
  productId: string;
  name: string;
  categoryName: string | null;
  /** Units per month, aligned with `months`. */
  units: number[];
  total: number;
};

export type Seasonality = { months: string[]; rows: SeasonalityRow[] };

export function seasonalityRange(
  period: SeasonalityPeriod,
  timeZone: string,
  now?: Date,
): DateRange {
  if (period === "last12Months") return getPeriodRange("last12Months", timeZone, { now });
  if ("start" in period) return period;
  const year = String(period.year).padStart(4, "0");
  return getPeriodRange("custom", timeZone, { from: `${year}-01-01`, to: `${year}-12-31` });
}

/** Units sold per product per month; products that sold nothing are left out. Best sellers first. */
export async function getSeasonality(
  period: SeasonalityPeriod,
  options: { categoryId?: string },
  ctx: ReportContext,
): Promise<Seasonality> {
  assertCan(ctx, "report.revenue");
  const range = seasonalityRange(period, ctx.timeZone, ctx.now);
  const months = bucketKeys(range, ctx.timeZone, "month");
  const rows = await prisma.$queryRaw<
    { productId: string; name: string; categoryName: string | null; month: string; units: DbInt }[]
  >`
    SELECT p.id AS "productId", p.name, c.name AS "categoryName",
           to_char(${local(Prisma.sql`s."soldAt"`, ctx.timeZone)}, 'YYYY-MM') AS month,
           SUM(si.quantity) AS units
    FROM "SaleItem" si
    JOIN "Sale" s ON s.id = si."saleId"
    JOIN "Product" p ON p.id = si."productId"
    LEFT JOIN "Category" c ON c.id = p."categoryId"
    WHERE s.status = 'COMPLETED' AND s."soldAt" >= ${utc(range.start)} AND s."soldAt" < ${utc(range.end)}
      ${categoryFilter(options.categoryId)}
    GROUP BY p.id, p.name, c.name, 4`;

  const index = new Map(months.map((m, i) => [m, i]));
  const products = new Map<string, SeasonalityRow>();
  for (const r of rows) {
    let row = products.get(r.productId);
    if (!row) {
      row = {
        productId: r.productId,
        name: r.name,
        categoryName: r.categoryName,
        units: months.map(() => 0),
        total: 0,
      };
      products.set(r.productId, row);
    }
    const i = index.get(r.month);
    if (i === undefined) continue;
    row.units[i]! += int(r.units);
    row.total += int(r.units);
  }
  return {
    months,
    rows: [...products.values()].sort((a, b) => b.total - a.total || a.name.localeCompare(b.name)),
  };
}

// ===========================================================================
// Category performance

export type CategoryPerformanceRow = {
  /** Null: products without a category ("Uncategorised"). */
  categoryId: string | null;
  name: string;
  /** Products that sold in the period. */
  productsSold: number;
  units: number;
  /** Pesewas, line totals (before discounts). */
  revenue: number;
  sharePct: number | null;
  /** Pesewas, before discounts. Only with profit access. */
  profit?: number;
  marginPct?: number | null;
};

export const UNCATEGORISED_LABEL = "Uncategorised";

/** Every active category (even without sales) plus any category that sold; highest revenue first. */
export async function getCategoryPerformance(
  range: DateRange,
  ctx: ReportContext,
): Promise<CategoryPerformanceRow[]> {
  assertCan(ctx, "report.revenue");
  const access = reportAccess(ctx);
  const [rows, categories] = await Promise.all([
    prisma.$queryRaw<
      { categoryId: string | null; products: DbInt; units: DbInt; revenue: DbInt; profit: DbInt }[]
    >`
      WITH l AS (${productLinesCte(range)})
      SELECT p."categoryId", COUNT(*) AS products,
             SUM(l.units)::bigint AS units, SUM(l.revenue)::bigint AS revenue,
             SUM(l.profit)::bigint AS profit
      FROM l JOIN "Product" p ON p.id = l."productId"
      GROUP BY p."categoryId"`,
    prisma.category.findMany({ select: { id: true, name: true, isActive: true } }),
  ]);

  const sold = new Map(rows.map((r) => [r.categoryId, r]));
  const totalRevenue = rows.reduce((sum, r) => sum + int(r.revenue), 0);
  const entries: { categoryId: string | null; name: string }[] = categories
    .filter((c) => c.isActive || sold.has(c.id))
    .map((c) => ({ categoryId: c.id, name: c.name }));
  if (sold.has(null)) entries.push({ categoryId: null, name: UNCATEGORISED_LABEL });

  return entries
    .map(({ categoryId, name }) => {
      const r = sold.get(categoryId);
      const revenue = int(r?.revenue ?? null);
      const row: CategoryPerformanceRow = {
        categoryId,
        name,
        productsSold: int(r?.products ?? null),
        units: int(r?.units ?? null),
        revenue,
        sharePct: percentOf(revenue, totalRevenue),
      };
      if (access.profit) {
        row.profit = int(r?.profit ?? null);
        row.marginPct = marginPct(row.profit, revenue);
      }
      return row;
    })
    .sort((a, b) => b.revenue - a.revenue || b.units - a.units || a.name.localeCompare(b.name));
}

// ===========================================================================
// Most requested

export type MostRequestedRow = {
  /** Same key as the requests list ("product:<id>" / "text:<name>"). */
  key: string;
  itemName: string;
  productId: string | null;
  /** Linked to a product in the catalogue (archived products count as not carried). */
  inCatalogue: boolean;
  /** Units in stock now, for catalogue items. */
  inStock: number | null;
  requests: number;
  quantityWanted: number;
  lastRequestedAt: Date;
  statusCounts: Record<RequestStatus, number>;
};

export type MostRequestedOptions = {
  /** Default "OPEN" (still open: pending, being reviewed, coming soon); "ALL" for every status. */
  status?: RequestStatusFilter | "ALL";
  /** Default 20. */
  limit?: number;
};

const toMostRequested = (g: RequestGroup): MostRequestedRow => ({
  key: g.key,
  itemName: g.itemName,
  productId: g.product?.id ?? null,
  inCatalogue: g.product !== null && !g.product.isArchived,
  inStock: g.product ? g.product.quantityInStock : null,
  requests: g.times,
  quantityWanted: g.quantityWanted,
  lastRequestedAt: g.lastAt,
  statusCounts: g.statusCounts,
});

/** Customer requests in the period grouped by item (same grouping as the requests list), most asked first. */
export async function getMostRequested(
  range: DateRange,
  options: MostRequestedOptions,
  ctx: ReportContext,
): Promise<MostRequestedRow[]> {
  assertCan(ctx, "request.view");
  const status = options.status ?? "OPEN";
  const groups = await loadRequestGroups({
    requestedAt: { gte: range.start, lt: range.end },
    ...(status === "ALL" ? {} : { status: requestStatusCondition(status) }),
  });
  return groups.slice(0, clampLimit(options.limit, 20)).map(toMostRequested);
}

// ===========================================================================
// Restock suggestions

export type RestockSuggestion = {
  /** "product:<id>" or "text:<name>" (an item only ever requested). */
  key: string;
  productId: string | null;
  name: string;
  sku: string | null;
  inCatalogue: boolean;
  /** Units sold in the last 60 days. */
  unitsSold: number;
  /** Units the score used (see RestockScore.expectedUnits). */
  expectedUnits: number;
  stockLeft: number;
  /** See RestockScore.daysLeft. */
  daysLeft: number | null;
  openRequests: number;
  /** 0–100. */
  score: number;
  velocity: number;
  scarcity: number;
  demand: number;
  action: RestockAction;
  /** Badge text, e.g. "Import more", "Seasonal — import before August". */
  actionLabel: string;
  /** Why, in one short sentence. */
  reason: string;
  /** Set when last year's coming look-ahead window was a peak. */
  season: Season | null;
  /** Set when the last 12 months had a clear peak (never "Consider stopping"). */
  yearlyPeak: YearlyPeak | null;
};

type RestockItem = {
  key: string;
  productId: string | null;
  name: string;
  sku: string | null;
  inCatalogue: boolean;
  unitsSold: number;
  stock: number;
  openRequests: number;
  season: Season | null;
  yearlyPeak: YearlyPeak | null;
};

/**
 * The windows the season rules read (business time zone):
 * - upcoming: the look-ahead (Import lead time, default 90 days) from today's
 *   date last year;
 * - year: the 365 days ending now, for the normal pace;
 * - months: the 12 complete months before this one, for a yearly peak.
 */
export function seasonWindows(
  now: Date,
  timeZone: string,
  lookaheadDays: number = SEASON_RULES.defaultLookaheadDays,
) {
  const today = toBusinessDate(now, timeZone);
  const upcoming: DateRange = {
    start: startOfBusinessDay({ ...today, year: today.year - 1 }, timeZone),
    end: startOfBusinessDay(
      { ...today, year: today.year - 1, day: today.day + lookaheadDays },
      timeZone,
    ),
  };
  const year: DateRange = {
    start: new Date(now.getTime() - SEASON_RULES.baseDays * DAY_MS),
    end: now,
  };
  const months: DateRange = {
    start: startOfBusinessDay({ year: today.year, month: today.month - 12, day: 1 }, timeZone),
    end: startOfBusinessDay({ year: today.year, month: today.month, day: 1 }, timeZone),
  };
  return { upcoming, year, months };
}

type ProductSeasons = { season: Season | null; yearlyPeak: YearlyPeak | null };

async function loadSeasons(
  now: Date,
  timeZone: string,
  lookaheadDays: number,
): Promise<Map<string, ProductSeasons>> {
  const { upcoming, year, months } = seasonWindows(now, timeZone, lookaheadDays);
  const from = new Date(
    Math.min(year.start.getTime(), upcoming.start.getTime(), months.start.getTime()),
  );
  const rows = await prisma.$queryRaw<
    { productId: string; month: string; units: DbInt; upcoming: DbInt; month_units: DbInt }[]
  >`
    SELECT si."productId",
           to_char(${local(Prisma.sql`s."soldAt"`, timeZone)}, 'YYYY-MM') AS month,
           SUM(si.quantity) FILTER (WHERE s."soldAt" >= ${utc(year.start)}) AS units,
           SUM(si.quantity) FILTER (
             WHERE s."soldAt" >= ${utc(upcoming.start)} AND s."soldAt" < ${utc(upcoming.end)}
           ) AS upcoming,
           SUM(si.quantity) FILTER (
             WHERE s."soldAt" >= ${utc(months.start)} AND s."soldAt" < ${utc(months.end)}
           ) AS month_units
    FROM "SaleItem" si JOIN "Sale" s ON s.id = si."saleId"
    WHERE s.status = 'COMPLETED' AND s."soldAt" >= ${utc(from)} AND s."soldAt" < ${utc(year.end)}
    GROUP BY 1, 2`;

  const upcomingKeys = bucketKeys(upcoming, timeZone, "month");
  const monthKeys = bucketKeys(months, timeZone, "month");
  const currentMonth = bucketKey(toBusinessDate(now, timeZone), "month");
  type Entry = { year: number; upcoming: Map<string, number>; months: Map<string, number> };
  const byProduct = new Map<string, Entry>();
  for (const r of rows) {
    const entry = byProduct.get(r.productId) ?? {
      year: 0,
      upcoming: new Map<string, number>(),
      months: new Map<string, number>(),
    };
    byProduct.set(r.productId, entry);
    entry.year += int(r.units);
    if (int(r.upcoming) > 0) entry.upcoming.set(r.month, int(r.upcoming));
    if (int(r.month_units) > 0) entry.months.set(r.month, int(r.month_units));
  }
  const result = new Map<string, ProductSeasons>();
  for (const [productId, entry] of byProduct) {
    const upcomingMonths = upcomingKeys.map((month) => ({
      month,
      units: entry.upcoming.get(month) ?? 0,
    }));
    const season = detectSeason({
      upcomingUnits: upcomingMonths.reduce((sum, m) => sum + m.units, 0),
      yearUnits: entry.year,
      upcomingMonths,
      lookaheadDays,
    });
    const yearlyPeak = detectYearlyPeak(
      monthKeys.map((month) => ({ month, units: entry.months.get(month) ?? 0 })),
      currentMonth,
    );
    if (season || yearlyPeak) result.set(productId, { season, yearlyPeak });
  }
  return result;
}

/**
 * Restock score for every unarchived product, plus requested items that
 * aren't carried (or are archived), over the last 60 days ending now, looking
 * ahead `leadTimeDays` (Settings → Import lead time, default 90) to last
 * year's season, and at peaks in the last 12 months — see
 * lib/report-math.ts and DATABASE_MODEL §7.1 for the formula, thresholds and
 * reasons. Highest score first.
 */
export async function getRestockSuggestions(
  ctx: ReportContext,
  { leadTimeDays = SEASON_RULES.defaultLookaheadDays }: { leadTimeDays?: number } = {},
): Promise<RestockSuggestion[]> {
  assertCan(ctx, "report.revenue");
  const now = ctx.now ?? new Date();
  const window: DateRange = {
    start: new Date(now.getTime() - RESTOCK_WINDOW_DAYS * DAY_MS),
    end: now,
  };

  const [products, groups, seasons] = await Promise.all([
    prisma.$queryRaw<
      { id: string; name: string; sku: string; stock: number; isArchived: boolean; units: DbInt }[]
    >`
      WITH l AS (${productLinesCte(window)})
      SELECT p.id, p.name, p.sku, p."quantityInStock" AS stock, p."isArchived", l.units
      FROM "Product" p LEFT JOIN l ON l."productId" = p.id
      WHERE p."isArchived" = FALSE OR l.units > 0`,
    loadRequestGroups({
      status: requestStatusCondition("OPEN"),
      requestedAt: { gte: window.start, lt: window.end },
    }),
    loadSeasons(now, ctx.timeZone, leadTimeDays),
  ]);

  const requestsByProduct = new Map<string, number>();
  const candidates: RestockItem[] = [];
  for (const g of groups) {
    if (g.product) requestsByProduct.set(g.product.id, g.times);
  }
  const seen = new Set<string>();
  for (const p of products) {
    seen.add(p.id);
    candidates.push({
      key: `product:${p.id}`,
      productId: p.id,
      name: p.name,
      sku: p.sku,
      inCatalogue: !p.isArchived,
      unitsSold: int(p.units),
      stock: p.stock,
      openRequests: requestsByProduct.get(p.id) ?? 0,
      // Archived products are listed only because they sold or were asked for: no seasons.
      season: p.isArchived ? null : (seasons.get(p.id)?.season ?? null),
      yearlyPeak: p.isArchived ? null : (seasons.get(p.id)?.yearlyPeak ?? null),
    });
  }
  // Requested items not in the list yet: archived products and items not carried.
  for (const g of groups) {
    if (g.product && seen.has(g.product.id)) continue;
    candidates.push({
      key: g.key,
      productId: g.product?.id ?? null,
      name: g.itemName,
      sku: null,
      inCatalogue: false,
      unitsSold: 0,
      stock: g.product?.quantityInStock ?? 0,
      openRequests: g.times,
      season: null,
      yearlyPeak: null,
    });
  }

  const currentMonth = bucketKey(toBusinessDate(now, ctx.timeZone), "month");
  return scoreRestock(candidates)
    .sort(compareRestock)
    .map((c) => ({
      key: c.key,
      productId: c.productId,
      name: c.name,
      sku: c.sku,
      inCatalogue: c.inCatalogue,
      unitsSold: c.unitsSold,
      expectedUnits: c.expectedUnits,
      stockLeft: c.stock,
      daysLeft: c.daysLeft,
      openRequests: c.openRequests,
      score: c.score,
      velocity: c.velocity,
      scarcity: c.scarcity,
      demand: c.demand,
      action: c.action,
      actionLabel: restockActionLabel(c.action, c.season, currentMonth, c.yearlyPeak),
      reason: restockReason(c),
      season: c.season,
      yearlyPeak: c.yearlyPeak,
    }));
}

// ===========================================================================
// Staff activity (report.staff: Owner, Manager)

export type StaffActivityRow = {
  userId: string;
  name: string;
  role: Role;
  isActive: boolean;
  /** Completed sales recorded in the period. */
  salesCount: number;
  itemsSold: number;
  /** Pesewas, after discounts. */
  revenue: number;
  /** Sales this person recorded in the period that have since been voided. */
  voidedSales: number;
  /** Pesewas: the totals of those voided sales. */
  voidedAmount: number;
  /** Sales this person voided during the period (Owner/Manager). */
  voidsPerformed: number;
};

/** Roles that record sales by default (sale.create): listed even without activity. */
const SELLING_ROLES = ROLES.filter((role) => roleCan(role, "sale.create"));

/** Every active user who can record sales, plus anyone with activity in the period; highest revenue first. */
export async function getStaffActivity(
  range: DateRange,
  ctx: ReportContext,
): Promise<StaffActivityRow[]> {
  assertCan(ctx, "report.staff");
  const rows = await prisma.$queryRaw<
    {
      userId: string;
      name: string;
      role: Role;
      isActive: boolean;
      sales_count: DbInt;
      items: DbInt;
      revenue: DbInt;
      voided_sales: DbInt;
      voided_amount: DbInt;
      voids_performed: DbInt;
    }[]
  >`
    WITH s AS (
      SELECT id, "soldById", status, total FROM "Sale"
      WHERE "soldAt" >= ${utc(range.start)} AND "soldAt" < ${utc(range.end)}
    ),
    recorded AS (
      SELECT "soldById" AS "userId",
             COUNT(*) FILTER (WHERE status = 'COMPLETED')    AS sales_count,
             SUM(total) FILTER (WHERE status = 'COMPLETED')  AS revenue,
             COUNT(*) FILTER (WHERE status = 'VOIDED')       AS voided_sales,
             SUM(total) FILTER (WHERE status = 'VOIDED')     AS voided_amount
      FROM s GROUP BY "soldById"
    ),
    items AS (
      SELECT s."soldById" AS "userId", SUM(si.quantity) AS items
      FROM "SaleItem" si JOIN s ON s.id = si."saleId"
      WHERE s.status = 'COMPLETED'
      GROUP BY s."soldById"
    ),
    voids AS (
      SELECT "voidedById" AS "userId", COUNT(*) AS voids_performed
      FROM "Sale"
      WHERE status = 'VOIDED' AND "voidedAt" >= ${utc(range.start)} AND "voidedAt" < ${utc(range.end)}
      GROUP BY "voidedById"
    )
    SELECT u.id AS "userId", u.name, u.role, u."isActive",
           recorded.sales_count, items.items, recorded.revenue,
           recorded.voided_sales, recorded.voided_amount, voids.voids_performed
    FROM "User" u
    LEFT JOIN recorded ON recorded."userId" = u.id
    LEFT JOIN items ON items."userId" = u.id
    LEFT JOIN voids ON voids."userId" = u.id
    WHERE recorded."userId" IS NOT NULL OR voids."userId" IS NOT NULL
       OR (u."isActive" AND u.role::text IN (${Prisma.join(SELLING_ROLES)}))`;

  return rows
    .map((r) => ({
      userId: r.userId,
      name: r.name,
      role: r.role,
      isActive: r.isActive,
      salesCount: int(r.sales_count),
      itemsSold: int(r.items),
      revenue: int(r.revenue),
      voidedSales: int(r.voided_sales),
      voidedAmount: int(r.voided_amount),
      voidsPerformed: int(r.voids_performed),
    }))
    .sort(
      (a, b) =>
        b.revenue - a.revenue || b.salesCount - a.salesCount || a.name.localeCompare(b.name),
    );
}

// ===========================================================================
// Daily report (client decision, Dec 2026): the end-of-day closing sheet

export type DailyReport = {
  /** Completed sales only. Money is after discounts (what was taken). */
  totals: { money: number; salesCount: number; items: number; discounts: number };
  payments: { method: PaymentMethod; salesCount: number; money: number }[];
  staff: { userId: string; name: string; salesCount: number; items: number; money: number }[];
  /** Line totals (before any sale-level discount), most money first. */
  products: { productId: string; name: string; quantity: number; money: number }[];
  /** Voided sales recorded in the period — listed, never in the totals. */
  voided: {
    id: string;
    receiptNumber: string;
    soldAt: Date;
    soldByName: string;
    total: number;
    voidReason: string | null;
  }[];
};

/** Owner and Manager (report.staff — it splits the money by person). */
export async function getDailyReport(range: DateRange, ctx: ReportContext): Promise<DailyReport> {
  assertCan(ctx, "report.revenue");
  assertCan(ctx, "report.staff");
  const inRange = Prisma.sql`s."soldAt" >= ${utc(range.start)} AND s."soldAt" < ${utc(range.end)}`;
  const [totals, payments, staff, products, voided] = await Promise.all([
    prisma.$queryRaw<{ money: DbInt; sales: DbInt; discounts: DbInt; items: DbInt }[]>`
      SELECT SUM(s.total) AS money, COUNT(*) AS sales, SUM(s.discount) AS discounts,
             (SELECT SUM(si.quantity) FROM "SaleItem" si JOIN "Sale" s ON s.id = si."saleId"
              WHERE s.status = 'COMPLETED' AND ${inRange}) AS items
      FROM "Sale" s WHERE s.status = 'COMPLETED' AND ${inRange}`,
    prisma.$queryRaw<{ method: PaymentMethod; sales: DbInt; money: DbInt }[]>`
      SELECT s."paymentMethod" AS method, COUNT(*) AS sales, SUM(s.total) AS money
      FROM "Sale" s WHERE s.status = 'COMPLETED' AND ${inRange}
      GROUP BY 1 ORDER BY 3 DESC, 1`,
    prisma.$queryRaw<{ userId: string; name: string; sales: DbInt; items: DbInt; money: DbInt }[]>`
      WITH s AS (SELECT s.id, s."soldById", s.total FROM "Sale" s
                 WHERE s.status = 'COMPLETED' AND ${inRange}),
           i AS (SELECT si."saleId", SUM(si.quantity) AS items FROM "SaleItem" si
                 JOIN s ON s.id = si."saleId" GROUP BY si."saleId")
      SELECT u.id AS "userId", u.name, COUNT(*) AS sales, SUM(i.items) AS items, SUM(s.total) AS money
      FROM s JOIN "User" u ON u.id = s."soldById" LEFT JOIN i ON i."saleId" = s.id
      GROUP BY u.id, u.name ORDER BY 5 DESC, 2`,
    prisma.$queryRaw<{ productId: string; name: string; quantity: DbInt; money: DbInt }[]>`
      SELECT p.id AS "productId", p.name, SUM(si.quantity) AS quantity, SUM(si."lineTotal") AS money
      FROM "SaleItem" si JOIN "Sale" s ON s.id = si."saleId" JOIN "Product" p ON p.id = si."productId"
      WHERE s.status = 'COMPLETED' AND ${inRange}
      GROUP BY p.id, p.name ORDER BY 4 DESC, 3 DESC, 2`,
    prisma.sale.findMany({
      where: { status: "VOIDED", soldAt: { gte: range.start, lt: range.end } },
      orderBy: [{ soldAt: "asc" }, { id: "asc" }],
      take: MAX_LIMIT,
      select: {
        id: true,
        receiptNumber: true,
        soldAt: true,
        total: true,
        voidReason: true,
        soldBy: { select: { name: true } },
      },
    }),
  ]);
  const t = totals[0];
  return {
    totals: {
      money: int(t?.money ?? null),
      salesCount: int(t?.sales ?? null),
      items: int(t?.items ?? null),
      discounts: int(t?.discounts ?? null),
    },
    payments: payments.map((r) => ({
      method: r.method,
      salesCount: int(r.sales),
      money: int(r.money),
    })),
    staff: staff.map((r) => ({
      userId: r.userId,
      name: r.name,
      salesCount: int(r.sales),
      items: int(r.items),
      money: int(r.money),
    })),
    products: products.map((r) => ({
      productId: r.productId,
      name: r.name,
      quantity: int(r.quantity),
      money: int(r.money),
    })),
    voided: voided.map(({ soldBy, ...v }) => ({ ...v, soldByName: soldBy.name })),
  };
}
