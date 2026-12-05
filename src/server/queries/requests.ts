import "server-only";

import type { Prisma, RequestStatus } from "@prisma/client";

import { dateRangeWhere } from "@/lib/date-filter";
import { getPeriodRange } from "@/lib/dates";
import { prisma } from "@/lib/db";
import { type Access, assertCan } from "@/lib/permissions";
import { groupRequests, type GroupProduct, type RequestGroup } from "@/lib/request-rules";
import type { RequestListParams } from "@/lib/validators/request";

/**
 * Customer requests (UI spec §4.12). The grouped list needs request.view
 * (Owner, Manager, Viewer — not Sales Staff), checked here as well as by the
 * page, so the data can't be read without it.
 */

export const REQUEST_GROUPS_PAGE_SIZE = 25;

// ---------------------------------------------------------------------------
// "Log request" dialog: products to match against (any status)

export type RequestProductOption = {
  id: string;
  name: string;
  sku: string;
  quantityInStock: number;
  isArchived: boolean;
};

export async function listRequestProductOptions(): Promise<RequestProductOption[]> {
  return prisma.product.findMany({
    orderBy: [{ isArchived: "asc" }, { name: "asc" }, { id: "asc" }],
    select: { id: true, name: true, sku: true, quantityInStock: true, isArchived: true },
  });
}

// ---------------------------------------------------------------------------
// Grouped list

export type RequestGroupsPage = {
  groups: RequestGroup[];
  /** Number of groups matching the filters. */
  total: number;
  /** Number of individual requests matching the filters. */
  requestCount: number;
  page: number;
  pageCount: number;
};

export function requestListWhere(
  params: RequestListParams,
  { timeZone, today }: { timeZone: string; today: string },
): Prisma.CustomerRequestWhereInput {
  const and: Prisma.CustomerRequestWhereInput[] = [];
  const range = dateRangeWhere(params, { timeZone, today });
  if (range) and.push({ requestedAt: range });
  if (params.status) and.push({ status: params.status });
  if (params.catalogue === "in") and.push({ productId: { not: null } });
  if (params.catalogue === "out") and.push({ productId: null });
  if (params.by) and.push({ loggedById: params.by });
  return { AND: and };
}

/**
 * Requests matching `where`, grouped by item (lib/request-rules.ts). Shared
 * by the requests list and the "Most requested" / restock reports. Callers
 * check permissions.
 */
export async function loadRequestGroups(
  where: Prisma.CustomerRequestWhereInput,
): Promise<RequestGroup[]> {
  const rows = await prisma.customerRequest.findMany({
    where,
    orderBy: [{ requestedAt: "desc" }, { id: "desc" }],
    select: {
      id: true,
      itemName: true,
      productId: true,
      quantityWanted: true,
      note: true,
      status: true,
      requestedAt: true,
      loggedBy: { select: { name: true } },
    },
  });
  const productIds = [...new Set(rows.flatMap((r) => (r.productId ? [r.productId] : [])))];
  const products = await prisma.product.findMany({
    where: { id: { in: productIds } },
    select: { id: true, name: true, quantityInStock: true, isArchived: true },
  });
  return groupRequests(
    rows.map(({ loggedBy, ...r }) => ({ ...r, loggedByName: loggedBy.name })),
    new Map<string, GroupProduct>(products.map((p) => [p.id, p])),
  );
}

export async function listRequestGroups(
  params: RequestListParams,
  context: Access & { timeZone: string; today: string },
): Promise<RequestGroupsPage> {
  assertCan(context, "request.view");
  const all = await loadRequestGroups(requestListWhere(params, context));
  const groups = params.item ? all.filter((g) => g.key === params.item) : all;
  const requestCount = groups.reduce((sum, g) => sum + g.times, 0);

  const pageCount = Math.max(1, Math.ceil(groups.length / REQUEST_GROUPS_PAGE_SIZE));
  const page = Math.min(params.page, pageCount);
  return {
    groups: groups.slice((page - 1) * REQUEST_GROUPS_PAGE_SIZE, page * REQUEST_GROUPS_PAGE_SIZE),
    total: groups.length,
    requestCount,
    page,
    pageCount,
  };
}

// ---------------------------------------------------------------------------
// "My requests today" (so Sales Staff see their request was recorded)

export type MyRequestRow = {
  id: string;
  itemName: string;
  quantityWanted: number | null;
  requestedAt: Date;
  status: RequestStatus;
  inCatalogue: boolean;
};

export async function listMyRequestsToday(
  userId: string,
  { timeZone, now = new Date() }: { timeZone: string; now?: Date },
): Promise<MyRequestRow[]> {
  const today = getPeriodRange("today", timeZone, { now });
  const rows = await prisma.customerRequest.findMany({
    where: { loggedById: userId, requestedAt: { gte: today.start, lt: today.end } },
    orderBy: [{ requestedAt: "desc" }, { id: "desc" }],
    take: 20,
    select: {
      id: true,
      itemName: true,
      quantityWanted: true,
      requestedAt: true,
      status: true,
      productId: true,
    },
  });
  return rows.map(({ productId, ...r }) => ({ ...r, inCatalogue: productId !== null }));
}
