import "server-only";

import type { AdjustmentReason, MovementType, Prisma, UnitOfMeasure } from "@prisma/client";

import { prisma } from "@/lib/db";
import { getPeriodRange } from "@/lib/dates";
import { REASON_LABELS } from "@/lib/stock-adjustment-rules";
import type { AdjustmentListParams, MovementListParams } from "@/lib/validators/stock-adjustment";

/**
 * Stock adjustments list and movement ledger (UI spec §4.11, PLAN 5.2/5.4),
 * filtered and paged in the database. Neither shows money, so nothing here
 * depends on product.cost.view; the pages need stock.view.
 */

export const LEDGER_PAGE_SIZE = 25;
const FIRST_DAY = "2000-01-01";

type DateFilter = { from: string; to: string };

/** Half-open UTC range for inclusive business-time-zone dates, or null for no date filter. */
function dateRange({ from, to }: DateFilter, timeZone: string, today: string) {
  if (!from && !to) return null;
  const range = getPeriodRange("custom", timeZone, {
    from: from || FIRST_DAY,
    to: to || (from > today ? from : today),
  });
  return { gte: range.start, lt: range.end };
}

function productFilter(q: string, productId: string): Prisma.ProductWhereInput | null {
  if (productId) return { id: productId };
  if (!q) return null;
  return {
    OR: [
      { name: { contains: q, mode: "insensitive" } },
      { sku: { contains: q, mode: "insensitive" } },
    ],
  };
}

type Context = { timeZone: string; today: string };

function paging(total: number, requested: number) {
  const pageCount = Math.max(1, Math.ceil(total / LEDGER_PAGE_SIZE));
  const page = Math.min(requested, pageCount);
  return { page, pageCount, skip: (page - 1) * LEDGER_PAGE_SIZE, take: LEDGER_PAGE_SIZE };
}

// ---------------------------------------------------------------------------
// Adjustments

export type AdjustmentRow = {
  id: string;
  adjustedAt: Date;
  productId: string;
  productName: string;
  sku: string;
  unit: UnitOfMeasure;
  quantityChange: number;
  reason: AdjustmentReason;
  note: string | null;
  adjustedByName: string;
};

export type AdjustmentPage = {
  rows: AdjustmentRow[];
  total: number;
  page: number;
  pageCount: number;
};

export function adjustmentWhere(
  params: AdjustmentListParams,
  context: Context,
): Prisma.StockAdjustmentWhereInput {
  const and: Prisma.StockAdjustmentWhereInput[] = [];
  if (params.id) and.push({ id: params.id });
  const range = dateRange(params, context.timeZone, context.today);
  if (range) and.push({ adjustedAt: range });
  const product = productFilter(params.q, params.productId);
  if (product) and.push({ product });
  if (params.reason) and.push({ reason: params.reason });
  return { AND: and };
}

export async function listAdjustments(
  params: AdjustmentListParams,
  context: Context,
): Promise<AdjustmentPage> {
  const where = adjustmentWhere(params, context);
  const total = await prisma.stockAdjustment.count({ where });
  const { page, pageCount, skip, take } = paging(total, params.page);
  const rows = await prisma.stockAdjustment.findMany({
    where,
    orderBy: [{ adjustedAt: "desc" }, { id: "desc" }],
    skip,
    take,
    select: {
      id: true,
      adjustedAt: true,
      quantityChange: true,
      reason: true,
      note: true,
      product: { select: { id: true, name: true, sku: true, unit: true } },
      adjustedBy: { select: { name: true } },
    },
  });
  return {
    rows: rows.map((r) => ({
      id: r.id,
      adjustedAt: r.adjustedAt,
      productId: r.product.id,
      productName: r.product.name,
      sku: r.product.sku,
      unit: r.product.unit,
      quantityChange: r.quantityChange,
      reason: r.reason,
      note: r.note,
      adjustedByName: r.adjustedBy.name,
    })),
    total,
    page,
    pageCount,
  };
}

// ---------------------------------------------------------------------------
// Movement ledger

export type MovementReference =
  | { kind: "stockIn"; id: string; label: string }
  | { kind: "sale"; id: string; label: string }
  | { kind: "adjustment"; id: string; label: string }
  | { kind: "missing"; label: string };

export type LedgerRow = {
  id: string;
  occurredAt: Date;
  productId: string;
  productName: string;
  sku: string;
  type: MovementType;
  quantityChange: number;
  balanceAfter: number;
  reference: MovementReference;
  userName: string;
};

export type LedgerPage = { rows: LedgerRow[]; total: number; page: number; pageCount: number };

export function movementWhere(
  params: MovementListParams,
  context: Context,
): Prisma.StockMovementWhereInput {
  const and: Prisma.StockMovementWhereInput[] = [];
  const range = dateRange(params, context.timeZone, context.today);
  if (range) and.push({ occurredAt: range });
  const product = productFilter(params.q, params.productId);
  if (product) and.push({ product });
  if (params.type) and.push({ type: params.type });
  return { AND: and };
}

export async function listMovements(
  params: MovementListParams,
  context: Context,
): Promise<LedgerPage> {
  const where = movementWhere(params, context);
  const total = await prisma.stockMovement.count({ where });
  const { page, pageCount, skip, take } = paging(total, params.page);
  const movements = await prisma.stockMovement.findMany({
    where,
    orderBy: [{ occurredAt: "desc" }, { id: "desc" }],
    skip,
    take,
    select: {
      id: true,
      occurredAt: true,
      type: true,
      quantityChange: true,
      balanceAfter: true,
      referenceId: true,
      product: { select: { id: true, name: true, sku: true } },
      user: { select: { name: true } },
    },
  });

  const idsOf = (...types: MovementType[]) => [
    ...new Set(movements.filter((m) => types.includes(m.type)).map((m) => m.referenceId)),
  ];
  const [stockIns, sales, adjustments] = await Promise.all([
    prisma.stockIn.findMany({
      where: { id: { in: idsOf("STOCK_IN") } },
      select: { id: true, reference: true },
    }),
    prisma.sale.findMany({
      where: { id: { in: idsOf("SALE", "SALE_VOID") } },
      select: { id: true, receiptNumber: true },
    }),
    prisma.stockAdjustment.findMany({
      where: { id: { in: idsOf("ADJUSTMENT") } },
      select: { id: true, reason: true },
    }),
  ]);
  const stockInRef = new Map(stockIns.map((s) => [s.id, s.reference]));
  const receipt = new Map(sales.map((s) => [s.id, s.receiptNumber]));
  const reason = new Map(adjustments.map((a) => [a.id, a.reason]));

  const referenceFor = (m: (typeof movements)[number]): MovementReference => {
    const id = m.referenceId;
    if (m.type === "STOCK_IN") {
      const label = stockInRef.get(id);
      return label ? { kind: "stockIn", id, label } : { kind: "missing", label: "—" };
    }
    if (m.type === "ADJUSTMENT") {
      const r = reason.get(id);
      return r
        ? { kind: "adjustment", id, label: REASON_LABELS[r] }
        : { kind: "missing", label: "—" };
    }
    const label = receipt.get(id);
    return label ? { kind: "sale", id, label } : { kind: "missing", label: "—" };
  };

  return {
    rows: movements.map((m) => ({
      id: m.id,
      occurredAt: m.occurredAt,
      productId: m.product.id,
      productName: m.product.name,
      sku: m.product.sku,
      type: m.type,
      quantityChange: m.quantityChange,
      balanceAfter: m.balanceAfter,
      reference: referenceFor(m),
      userName: m.user.name,
    })),
    total,
    page,
    pageCount,
  };
}
