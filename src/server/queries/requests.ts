import "server-only";

import type { Prisma, RequestStatus } from "@prisma/client";

import { dateRangeWhere } from "@/lib/date-filter";
import { getPeriodRange } from "@/lib/dates";
import { prisma } from "@/lib/db";
import { type Access, assertCan, can } from "@/lib/permissions";
import {
  groupRequests,
  hasUnreadReply,
  requestStatusCondition,
  type GroupProduct,
  type RequestGroup,
  type RequestReplyView,
} from "@/lib/request-rules";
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
// Replies

const REPLY_SELECT = {
  orderBy: [{ createdAt: "desc" }, { id: "desc" }],
  select: {
    status: true,
    message: true,
    expectedDate: true,
    automatic: true,
    createdAt: true,
    createdBy: { select: { name: true } },
  },
} as const satisfies Prisma.CustomerRequest$repliesArgs;

type ReplyRow = Prisma.RequestReplyGetPayload<{ select: (typeof REPLY_SELECT)["select"] }>;

const toReplyView = ({ createdBy, ...r }: ReplyRow): RequestReplyView => ({
  ...r,
  byName: createdBy.name,
});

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
  if (params.status) and.push({ status: requestStatusCondition(params.status) });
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
  { withReplies = false }: { withReplies?: boolean } = {},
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
      seenAt: true,
      expectedDate: true,
      loggedBy: { select: { name: true } },
      // take 0: the reports group requests without loading their replies.
      replies: { ...REPLY_SELECT, take: withReplies ? undefined : 0 },
    },
  });
  const productIds = [...new Set(rows.flatMap((r) => (r.productId ? [r.productId] : [])))];
  const products = await prisma.product.findMany({
    where: { id: { in: productIds } },
    select: { id: true, name: true, quantityInStock: true, isArchived: true, sellingPrice: true },
  });
  return groupRequests(
    rows.map(({ loggedBy, replies, ...r }) => ({
      ...r,
      loggedByName: loggedBy.name,
      replies: withReplies ? replies.map(toReplyView) : undefined,
    })),
    new Map<string, GroupProduct>(products.map((p) => [p.id, p])),
  );
}

export async function listRequestGroups(
  params: RequestListParams,
  context: Access & { timeZone: string; today: string },
): Promise<RequestGroupsPage> {
  assertCan(context, "request.view");
  // One request (from the dashboard alert): its whole group, whatever the other filters say.
  const all = await loadRequestGroups(params.request ? {} : requestListWhere(params, context), {
    withReplies: true,
  });
  const groups = params.request
    ? all.filter((g) => g.requests.some((r) => r.id === params.request))
    : params.item
      ? all.filter((g) => g.key === params.item)
      : all;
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

// ---------------------------------------------------------------------------
// New requests (Owner/Manager): dashboard alert and the "Requests" menu badge

export type UnseenRequest = {
  id: string;
  itemName: string;
  quantityWanted: number | null;
  requestedAt: Date;
  loggedByName: string;
};

/** Requests no Owner/Manager has opened yet, newest first (request.manage). */
export async function listUnseenRequests(
  access: Access,
  limit = 5,
): Promise<{ rows: UnseenRequest[]; total: number }> {
  assertCan(access, "request.manage");
  const where = { seenAt: null } satisfies Prisma.CustomerRequestWhereInput;
  const [rows, total] = await Promise.all([
    prisma.customerRequest.findMany({
      where,
      orderBy: [{ requestedAt: "desc" }, { id: "desc" }],
      take: limit,
      select: {
        id: true,
        itemName: true,
        quantityWanted: true,
        requestedAt: true,
        loggedBy: { select: { name: true } },
      },
    }),
    prisma.customerRequest.count({ where }),
  ]);
  return {
    rows: rows.map(({ loggedBy, ...r }) => ({ ...r, loggedByName: loggedBy.name })),
    total,
  };
}

/** Pending requests, for the "Requests" menu badge (0 for anyone who can't reply). */
export async function countPendingRequests(access: Access): Promise<number> {
  if (!can(access, "request.manage")) return 0;
  return prisma.customerRequest.count({ where: { status: "PENDING" } });
}

// ---------------------------------------------------------------------------
// "Replies to your requests" (the person who logged them)

export type MyReplyRow = {
  id: string;
  itemName: string;
  quantityWanted: number | null;
  status: RequestStatus;
  expectedDate: Date | null;
  reply: RequestReplyView;
  unread: boolean;
};

/** The user's own requests that have a reply, newest reply first — only ever their own. */
export async function listMyReplies(userId: string, limit = 10): Promise<MyReplyRow[]> {
  const rows = await prisma.customerRequest.findMany({
    where: { loggedById: userId, lastReplyAt: { not: null } },
    orderBy: [{ lastReplyAt: "desc" }, { id: "desc" }],
    take: limit,
    select: {
      id: true,
      itemName: true,
      quantityWanted: true,
      status: true,
      expectedDate: true,
      lastReplyAt: true,
      replyReadAt: true,
      replies: { ...REPLY_SELECT, take: 1 },
    },
  });
  return rows.flatMap(({ replies, lastReplyAt, replyReadAt, ...r }) =>
    replies[0]
      ? [
          {
            ...r,
            reply: toReplyView(replies[0]),
            unread: hasUnreadReply({ lastReplyAt, replyReadAt }),
          },
        ]
      : [],
  );
}
