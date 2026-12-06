import "server-only";

import type { PaymentMethod, Prisma, SaleStatus, UnitOfMeasure } from "@prisma/client";
import { OLD_PAYMENT_METHODS, SALE_PAYMENT_METHODS } from "@/lib/sale-rules";

import { prisma } from "@/lib/db";
import { dateRangeWhere } from "@/lib/date-filter";
import { type Access } from "@/lib/permissions";
import { saleScope, scopeAllows, type SaleScope } from "@/lib/sale-history";
import type { SaleListParams } from "@/lib/validators/sale-history";

/**
 * Sales history, sale detail and receipt (UI spec §4.5, §4.6).
 *
 * Visibility is decided here, in the database filter (lib/sale-history.ts):
 * Sales Staff only ever receive their own sales from today, whatever the URL
 * says. The unused cost columns are never selected.
 */

export const SALES_PAGE_SIZE = 25;

/** Who is looking: their id, role and effective permissions. */
export type SaleViewer = Access & { id: string };
export type SaleQueryContext = { timeZone: string; now?: Date; today: string };

/** A sale visibility scope as a database filter. */
export function scopeWhere(scope: SaleScope): Prisma.SaleWhereInput {
  switch (scope.kind) {
    case "all":
      return {};
    case "ownToday":
      return {
        soldById: scope.userId,
        soldAt: { gte: scope.today.start, lt: scope.today.end },
      };
    case "none":
      // No permission: match nothing (the page guard refuses these users anyway).
      return { id: { in: [] } };
  }
}

/** The visibility scope AND the user's filters. */
export function saleListWhere(
  params: SaleListParams,
  viewer: SaleViewer,
  { timeZone, now = new Date(), today }: SaleQueryContext,
): Prisma.SaleWhereInput {
  const scope = saleScope(viewer, { now, timeZone });
  const and: Prisma.SaleWhereInput[] = [scopeWhere(scope)];
  const range = dateRangeWhere(params, { timeZone, today });
  if (range) and.push({ soldAt: range });
  if (params.staff && scope.kind === "all") and.push({ soldById: params.staff });
  if (params.payment) and.push({ paymentMethod: params.payment });
  if (params.status) and.push({ status: params.status });
  if (params.q) {
    const contains = { contains: params.q, mode: "insensitive" as const };
    and.push({
      OR: [{ receiptNumber: contains }, { customerName: contains }, { customerPhone: contains }],
    });
  }
  return { AND: and };
}

// ---------------------------------------------------------------------------
// History list

export type SaleListRow = {
  id: string;
  receiptNumber: string;
  soldAt: Date;
  /** Units sold on the sale (Σ quantity). */
  itemCount: number;
  /** Pesewas. */
  total: number;
  paymentMethod: PaymentMethod;
  soldByName: string;
  status: SaleStatus;
  customerName: string | null;
};

export type SaleListPage = {
  rows: SaleListRow[];
  /** Matching sales, voided included (for paging). */
  total: number;
  page: number;
  pageCount: number;
  /** Footer: the matching sales that are NOT voided. */
  footer: { count: number; total: number };
  /** Sales Staff: only their own sales from today. */
  ownTodayOnly: boolean;
  /**
   * Payment filter choices: Cash and MoMo always; an old method (card, bank
   * transfer, other) only when the chosen period and people contain it — or
   * it is the current filter.
   */
  paymentOptions: PaymentMethod[];
};

export async function listSales(
  params: SaleListParams,
  viewer: SaleViewer,
  context: SaleQueryContext,
): Promise<SaleListPage> {
  const where = saleListWhere(params, viewer, context);
  // Same period, people and visibility, but not narrowed by payment, status or search.
  const periodWhere = saleListWhere({ ...params, payment: "", status: "", q: "" }, viewer, context);
  const [total, completed, methods] = await Promise.all([
    prisma.sale.count({ where }),
    prisma.sale.aggregate({
      where: { AND: [where, { status: "COMPLETED" }] },
      _count: { _all: true },
      _sum: { total: true },
    }),
    prisma.sale.groupBy({ by: ["paymentMethod"], where: periodWhere }),
  ]);
  const present = new Set<PaymentMethod>(methods.map((m) => m.paymentMethod));
  if (params.payment) present.add(params.payment);
  const paymentOptions: PaymentMethod[] = [
    ...SALE_PAYMENT_METHODS,
    ...OLD_PAYMENT_METHODS.filter((m) => present.has(m)),
  ];
  const pageCount = Math.max(1, Math.ceil(total / SALES_PAGE_SIZE));
  const page = Math.min(params.page, pageCount);

  const sales = await prisma.sale.findMany({
    where,
    orderBy: [{ soldAt: "desc" }, { id: "desc" }],
    skip: (page - 1) * SALES_PAGE_SIZE,
    take: SALES_PAGE_SIZE,
    select: {
      id: true,
      receiptNumber: true,
      soldAt: true,
      total: true,
      paymentMethod: true,
      status: true,
      customerName: true,
      soldBy: { select: { name: true } },
    },
  });
  const units = await prisma.saleItem.groupBy({
    by: ["saleId"],
    where: { saleId: { in: sales.map((s) => s.id) } },
    _sum: { quantity: true },
  });
  const unitsById = new Map(units.map((u) => [u.saleId, u._sum.quantity ?? 0]));

  return {
    rows: sales.map(({ soldBy, ...s }) => ({
      ...s,
      itemCount: unitsById.get(s.id) ?? 0,
      soldByName: soldBy.name,
    })),
    total,
    page,
    pageCount,
    footer: { count: completed._count._all, total: completed._sum.total ?? 0 },
    ownTodayOnly: saleScope(viewer, context).kind === "ownToday",
    paymentOptions,
  };
}

/** People who have recorded sales, for the staff filter (sale.viewAll only). */
export async function listSellers(): Promise<{ id: string; name: string }[]> {
  return prisma.user.findMany({
    where: { sales: { some: {} } },
    orderBy: [{ name: "asc" }, { id: "asc" }],
    select: { id: true, name: true },
  });
}

// ---------------------------------------------------------------------------
// Detail / receipt

export type SaleDetailLine = {
  id: string;
  productId: string;
  productName: string;
  unit: UnitOfMeasure;
  quantity: number;
  /** Pesewas. */
  unitPrice: number;
  lineTotal: number;
};

export type SaleDetail = {
  id: string;
  receiptNumber: string;
  soldAt: Date;
  status: SaleStatus;
  /** Pesewas. */
  subtotal: number;
  discount: number;
  total: number;
  paymentMethod: PaymentMethod;
  customerName: string | null;
  customerPhone: string | null;
  note: string | null;
  soldByName: string;
  void: { at: Date; byName: string; reason: string } | null;
  lines: SaleDetailLine[];
};

/**
 * One sale, or null when it doesn't exist OR the viewer may not see it
 * (Sales Staff: someone else's, or not from today) — the page shows 404
 * either way, so a hidden sale's existence isn't revealed.
 */
export async function getSaleDetail(
  id: string,
  viewer: SaleViewer,
  { timeZone, now = new Date() }: { timeZone: string; now?: Date },
): Promise<SaleDetail | null> {
  const scope = saleScope(viewer, { now, timeZone });
  const sale = await prisma.sale.findFirst({
    where: { AND: [{ id }, scopeWhere(scope)] },
    select: {
      id: true,
      receiptNumber: true,
      soldAt: true,
      status: true,
      subtotal: true,
      discount: true,
      total: true,
      paymentMethod: true,
      customerName: true,
      customerPhone: true,
      note: true,
      soldById: true,
      soldBy: { select: { name: true } },
      voidedAt: true,
      voidReason: true,
      voidedBy: { select: { name: true } },
      items: {
        orderBy: { id: "asc" },
        select: {
          id: true,
          productId: true,
          productName: true,
          quantity: true,
          unitPrice: true,
          lineTotal: true,
          product: { select: { unit: true } },
        },
      },
    },
  });
  // Belt and braces: the filter above already applied the scope.
  if (!sale || !scopeAllows(scope, sale)) return null;

  const lines = sale.items.map((item): SaleDetailLine => ({
    id: item.id,
    productId: item.productId,
    productName: item.productName,
    unit: item.product.unit,
    quantity: item.quantity,
    unitPrice: item.unitPrice,
    lineTotal: item.lineTotal,
  }));

  return {
    id: sale.id,
    receiptNumber: sale.receiptNumber,
    soldAt: sale.soldAt,
    status: sale.status,
    subtotal: sale.subtotal,
    discount: sale.discount,
    total: sale.total,
    paymentMethod: sale.paymentMethod,
    customerName: sale.customerName,
    customerPhone: sale.customerPhone,
    note: sale.note,
    soldByName: sale.soldBy.name,
    void:
      sale.status === "VOIDED" && sale.voidedAt
        ? {
            at: sale.voidedAt,
            byName: sale.voidedBy?.name ?? "—",
            reason: sale.voidReason ?? "",
          }
        : null,
    lines,
  };
}
