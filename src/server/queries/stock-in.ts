import "server-only";

import type { Prisma, Role, UnitOfMeasure } from "@prisma/client";

import { prisma } from "@/lib/db";
import { getPeriodRange } from "@/lib/dates";
import { can } from "@/lib/permissions";
import type { StockInListParams } from "@/lib/validators/stock-in";

/**
 * Stock-in form options, history list and detail (UI spec §4.10).
 *
 * Cost is decided here, not in the UI: for roles without product.cost.view
 * the cost columns are never selected, so they can't reach the browser in
 * any form (props, RSC payload).
 */

export const STOCK_IN_PAGE_SIZE = 25;

// ---------------------------------------------------------------------------
// Form: product options

export type StockInProductOption = {
  id: string;
  name: string;
  sku: string;
  unit: UnitOfMeasure;
  quantityInStock: number;
  /** Pesewas. Present only for roles with product.cost.view (pre-fills the unit cost). */
  costPrice?: number;
};

/** Active (not archived) products, by name, for the product combobox. */
export async function listStockInProductOptions(role: Role): Promise<StockInProductOption[]> {
  const showCost = can(role, "product.cost.view");
  const rows = await prisma.product.findMany({
    where: { isArchived: false },
    orderBy: [{ name: "asc" }, { id: "asc" }],
    select: {
      id: true,
      name: true,
      sku: true,
      unit: true,
      quantityInStock: true,
      costPrice: showCost,
    },
  });
  return rows.map(({ costPrice, ...row }) =>
    showCost && typeof costPrice === "number" ? { ...row, costPrice } : row,
  );
}

// ---------------------------------------------------------------------------
// History list

export type StockInListRow = {
  id: string;
  reference: string;
  receivedAt: Date;
  supplier: string | null;
  lineCount: number;
  totalUnits: number;
  /** Pesewas. Present only for roles with product.cost.view. */
  totalCost?: number;
  receivedByName: string;
};

export type StockInListPage = {
  rows: StockInListRow[];
  total: number;
  page: number;
  pageCount: number;
  showCost: boolean;
};

/** Earliest date the "from" filter falls back to when only "to" is given. */
const FIRST_DAY = "2000-01-01";

export function stockInListWhere(
  params: Pick<StockInListParams, "from" | "to" | "supplier">,
  { timeZone, today }: { timeZone: string; today: string },
): Prisma.StockInWhereInput {
  const and: Prisma.StockInWhereInput[] = [];
  if (params.from || params.to) {
    const range = getPeriodRange("custom", timeZone, {
      from: params.from || FIRST_DAY,
      to: params.to || (params.from > today ? params.from : today),
    });
    and.push({ receivedAt: { gte: range.start, lt: range.end } });
  }
  if (params.supplier) {
    and.push({ supplier: { contains: params.supplier, mode: "insensitive" } });
  }
  return { AND: and };
}

export async function listStockIns(
  params: StockInListParams,
  context: { role: Role; timeZone: string; today: string },
): Promise<StockInListPage> {
  const showCost = can(context.role, "product.cost.view");
  const where = stockInListWhere(params, context);
  const total = await prisma.stockIn.count({ where });
  const pageCount = Math.max(1, Math.ceil(total / STOCK_IN_PAGE_SIZE));
  const page = Math.min(params.page, pageCount);

  const stockIns = await prisma.stockIn.findMany({
    where,
    orderBy: [{ receivedAt: "desc" }, { id: "desc" }],
    skip: (page - 1) * STOCK_IN_PAGE_SIZE,
    take: STOCK_IN_PAGE_SIZE,
    select: {
      id: true,
      reference: true,
      receivedAt: true,
      supplier: true,
      totalCost: showCost,
      receivedBy: { select: { name: true } },
      _count: { select: { items: true } },
    },
  });
  const units = await prisma.stockInItem.groupBy({
    by: ["stockInId"],
    where: { stockInId: { in: stockIns.map((s) => s.id) } },
    _sum: { quantity: true },
  });
  const unitsById = new Map(units.map((u) => [u.stockInId, u._sum.quantity ?? 0]));

  const rows = stockIns.map((s): StockInListRow => {
    const row: StockInListRow = {
      id: s.id,
      reference: s.reference,
      receivedAt: s.receivedAt,
      supplier: s.supplier,
      lineCount: s._count.items,
      totalUnits: unitsById.get(s.id) ?? 0,
      receivedByName: s.receivedBy.name,
    };
    if (showCost && typeof s.totalCost === "number") row.totalCost = s.totalCost;
    return row;
  });
  return { rows, total, page, pageCount, showCost };
}

/** Distinct suppliers already used, for the filter's suggestions and the form's autocomplete. */
export async function listSuppliers(): Promise<string[]> {
  const rows = await prisma.stockIn.findMany({
    where: { supplier: { not: null } },
    distinct: ["supplier"],
    orderBy: { supplier: "asc" },
    select: { supplier: true },
    take: 200,
  });
  return rows.flatMap((r) => (r.supplier ? [r.supplier] : []));
}

// ---------------------------------------------------------------------------
// Detail

export type StockInDetailLine = {
  id: string;
  productId: string;
  productName: string;
  sku: string;
  unit: UnitOfMeasure;
  quantity: number;
  /** Pesewas. Present only for roles with product.cost.view. */
  unitCost?: number;
  lineCost?: number;
};

export type StockInDetail = {
  id: string;
  reference: string;
  receivedAt: Date;
  createdAt: Date;
  supplier: string | null;
  note: string | null;
  receivedByName: string;
  totalUnits: number;
  /** Pesewas. Present only for roles with product.cost.view. */
  totalCost?: number;
  lines: StockInDetailLine[];
  showCost: boolean;
};

export async function getStockIn(id: string, role: Role): Promise<StockInDetail | null> {
  const showCost = can(role, "product.cost.view");
  const stockIn = await prisma.stockIn.findUnique({
    where: { id },
    select: {
      id: true,
      reference: true,
      receivedAt: true,
      createdAt: true,
      supplier: true,
      note: true,
      totalCost: showCost,
      receivedBy: { select: { name: true } },
      items: {
        orderBy: { id: "asc" },
        select: {
          id: true,
          quantity: true,
          unitCost: showCost,
          lineCost: showCost,
          product: { select: { id: true, name: true, sku: true, unit: true } },
        },
      },
    },
  });
  if (!stockIn) return null;

  const lines = stockIn.items.map((item): StockInDetailLine => {
    const line: StockInDetailLine = {
      id: item.id,
      productId: item.product.id,
      productName: item.product.name,
      sku: item.product.sku,
      unit: item.product.unit,
      quantity: item.quantity,
    };
    if (showCost && typeof item.unitCost === "number" && typeof item.lineCost === "number") {
      line.unitCost = item.unitCost;
      line.lineCost = item.lineCost;
    }
    return line;
  });
  const detail: StockInDetail = {
    id: stockIn.id,
    reference: stockIn.reference,
    receivedAt: stockIn.receivedAt,
    createdAt: stockIn.createdAt,
    supplier: stockIn.supplier,
    note: stockIn.note,
    receivedByName: stockIn.receivedBy.name,
    totalUnits: lines.reduce((sum, l) => sum + l.quantity, 0),
    lines,
    showCost,
  };
  if (showCost && typeof stockIn.totalCost === "number") detail.totalCost = stockIn.totalCost;
  return detail;
}
