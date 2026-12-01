import type { Role } from "@prisma/client";

import { DEFAULT_TIME_ZONE, getPeriodRange, type DateRange } from "@/lib/dates";
import { can } from "@/lib/permissions";

/**
 * Which sales a user may see in the sales history and on a receipt
 * (PRD §4.1 "View sales history"): Owner, Manager and Viewer see every sale
 * (sale.viewAll); Sales Staff only their own sales from today in the
 * business time zone (sale.viewOwnToday); nobody else sees any.
 *
 * Pure, so the server queries (server/queries/sales.ts) and the tests use the
 * very same rule. The queries turn the scope into a database filter, so a
 * hidden sale never leaves the server.
 */

export type SaleScope =
  { kind: "all" } | { kind: "ownToday"; userId: string; today: DateRange } | { kind: "none" };

export function saleScope(
  user: { id: string; role: Role | null | undefined },
  { now = new Date(), timeZone = DEFAULT_TIME_ZONE }: { now?: Date; timeZone?: string } = {},
): SaleScope {
  if (can(user.role, "sale.viewAll")) return { kind: "all" };
  if (can(user.role, "sale.viewOwnToday")) {
    return { kind: "ownToday", userId: user.id, today: getPeriodRange("today", timeZone, { now }) };
  }
  return { kind: "none" };
}

/** May a user with this scope see this sale? */
export function scopeAllows(scope: SaleScope, sale: { soldById: string; soldAt: Date }): boolean {
  switch (scope.kind) {
    case "all":
      return true;
    case "ownToday":
      return (
        sale.soldById === scope.userId &&
        sale.soldAt >= scope.today.start &&
        sale.soldAt < scope.today.end
      );
    case "none":
      return false;
  }
}
