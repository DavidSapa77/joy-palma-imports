import "server-only";

import type { PaymentMethod, Role } from "@prisma/client";

import { prisma } from "@/lib/db";
import type { DateRange } from "@/lib/dates";
import { type Access, assertCan } from "@/lib/permissions";

/**
 * Staff page (client decision, Dec 2026; report.staff: Owner, Manager). Every
 * query checks report.staff itself, so nothing leaks even when called
 * without the page guard. Totals count completed sales only; voided sales
 * are listed separately.
 */

export type StaffTodayRow = {
  id: string;
  name: string;
  role: Role;
  isActive: boolean;
  salesCount: number;
  /** Pesewas, after discounts. */
  salesTotal: number;
};

/** Every user, active first then A–Z, with today's completed sales. */
export async function listStaffToday(today: DateRange, ctx: Access): Promise<StaffTodayRow[]> {
  assertCan(ctx, "report.staff");
  const [users, sums] = await Promise.all([
    prisma.user.findMany({
      orderBy: [{ isActive: "desc" }, { name: "asc" }],
      select: { id: true, name: true, role: true, isActive: true },
    }),
    prisma.sale.groupBy({
      by: ["soldById"],
      where: { status: "COMPLETED", soldAt: { gte: today.start, lt: today.end } },
      _count: { _all: true },
      _sum: { total: true },
    }),
  ]);
  const bySeller = new Map(sums.map((s) => [s.soldById, s]));
  return users.map((u) => ({
    ...u,
    salesCount: bySeller.get(u.id)?._count._all ?? 0,
    salesTotal: bySeller.get(u.id)?._sum.total ?? 0,
  }));
}

export type StaffSaleRow = {
  id: string;
  receiptNumber: string;
  soldAt: Date;
  /** Units on the sale. */
  items: number;
  /** Pesewas, after discount. */
  total: number;
  paymentMethod: PaymentMethod;
};

export type StaffMemberReport = {
  user: { id: string; name: string; role: Role; isActive: boolean };
  totals: { salesCount: number; itemsSold: number; salesTotal: number };
  /** Completed sales, newest first. */
  sales: StaffSaleRow[];
  /** Sales they recorded in the period that were voided (not in the totals). */
  voided: (StaffSaleRow & { voidReason: string | null })[];
  /** Customer requests this person ever logged. */
  requestCount: number;
};

/** One person's sales in a period, or null if there is no such user. */
export async function getStaffMemberReport(
  userId: string,
  range: DateRange,
  ctx: Access,
): Promise<StaffMemberReport | null> {
  assertCan(ctx, "report.staff");
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { id: true, name: true, role: true, isActive: true },
  });
  if (!user) return null;
  const [sales, requestCount] = await Promise.all([
    prisma.sale.findMany({
      where: { soldById: userId, soldAt: { gte: range.start, lt: range.end } },
      orderBy: [{ soldAt: "desc" }, { id: "desc" }],
      select: {
        id: true,
        receiptNumber: true,
        soldAt: true,
        status: true,
        total: true,
        paymentMethod: true,
        voidReason: true,
        items: { select: { quantity: true } },
      },
    }),
    prisma.customerRequest.count({ where: { loggedById: userId } }),
  ]);
  const rows = sales.map(({ items, status, voidReason, ...s }) => ({
    ...s,
    status,
    voidReason,
    items: items.reduce((sum, i) => sum + i.quantity, 0),
  }));
  const completed = rows
    .filter((r) => r.status === "COMPLETED")
    .map(({ status: _s, voidReason: _v, ...r }) => r);
  const voided = rows.filter((r) => r.status === "VOIDED").map(({ status: _s, ...r }) => r);
  return {
    user,
    totals: {
      salesCount: completed.length,
      itemsSold: completed.reduce((sum, r) => sum + r.items, 0),
      salesTotal: completed.reduce((sum, r) => sum + r.total, 0),
    },
    sales: completed,
    voided,
    requestCount,
  };
}
