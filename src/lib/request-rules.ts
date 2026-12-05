import type { RequestStatus } from "@prisma/client";

/**
 * Customer requests (unmet demand, PRD F5, UI spec §4.12). Pure, so the
 * server (saving, the grouped list) and the tests share the same rules.
 *
 * Requests are grouped by item: by the linked product when there is one,
 * otherwise by the typed name — case-insensitive, ignoring spaces at the ends
 * and repeated spaces inside. A typed name that matches a linked product's
 * name joins that product's group.
 */

export const REQUEST_STATUSES = [
  "PENDING",
  "REVIEWING",
  "COMING_SOON",
  "IN_STOCK",
  "NOT_AVAILABLE",
] as const satisfies readonly RequestStatus[];

/** Plain words (client decision, Dec 2026). */
export const REQUEST_STATUS_LABELS: Readonly<Record<RequestStatus, string>> = {
  PENDING: "Pending",
  REVIEWING: "Being reviewed",
  COMING_SOON: "Coming soon",
  IN_STOCK: "Now in stock",
  NOT_AVAILABLE: "Not available",
};

export const REQUEST_STATUS_VARIANT = {
  PENDING: "warning",
  REVIEWING: "secondary",
  COMING_SOON: "default",
  IN_STOCK: "success",
  NOT_AVAILABLE: "outline",
} as const satisfies Record<RequestStatus, string>;

/** Still wanted: not yet in stock and not turned down. */
export const OPEN_REQUEST_STATUSES = [
  "PENDING",
  "REVIEWING",
  "COMING_SOON",
] as const satisfies readonly RequestStatus[];

/** Status filters: one status, or "OPEN" for every still-open one. */
export const REQUEST_STATUS_FILTERS = ["OPEN", ...REQUEST_STATUSES] as const;
export type RequestStatusFilter = (typeof REQUEST_STATUS_FILTERS)[number];
export const REQUEST_STATUS_FILTER_LABELS: Readonly<Record<RequestStatusFilter, string>> = {
  OPEN: "Still open",
  ...REQUEST_STATUS_LABELS,
};

/** The Prisma `status` condition for a filter. */
export function requestStatusCondition(
  filter: RequestStatusFilter,
): RequestStatus | { in: RequestStatus[] } {
  return filter === "OPEN" ? { in: [...OPEN_REQUEST_STATUSES] } : filter;
}

/** Statuses an Owner/Manager may reply with ("Now in stock" goes through stock). */
export const REPLY_STATUSES = [
  "REVIEWING",
  "COMING_SOON",
  "NOT_AVAILABLE",
  "PENDING",
] as const satisfies readonly RequestStatus[];

export const MAX_REPLY_MESSAGE = 300;

export const emptyStatusCounts = (): Record<RequestStatus, number> => ({
  PENDING: 0,
  REVIEWING: 0,
  COMING_SOON: 0,
  IN_STOCK: 0,
  NOT_AVAILABLE: 0,
});

/** The automatic message to the requester once the item is in stock. */
export function inStockMessage(product: string, available: number, price: string): string {
  return `${product} is now in stock — ${available.toLocaleString("en-GB")} available at ${price}. You can start selling it.`;
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
/** An expected date (a calendar day stored at UTC midnight): "12 Dec 2026". */
export function expectedDateText(date: Date): string {
  return `${date.getUTCDate()} ${MONTHS[date.getUTCMonth()]} ${date.getUTCFullYear()}`;
}

/** Unread for the requester: a reply newer than the last time they saw their replies. */
export function hasUnreadReply(r: { lastReplyAt: Date | null; replyReadAt: Date | null }): boolean {
  return r.lastReplyAt !== null && (r.replyReadAt === null || r.replyReadAt < r.lastReplyAt);
}

export const MAX_ITEM_NAME = 120;
export const MAX_REQUEST_NOTE = 500;
export const MAX_QUANTITY_WANTED = 1_000_000;

/** What is stored: trimmed, inner runs of spaces collapsed to one. */
export function cleanItemName(name: string): string {
  return name.trim().replace(/\s+/g, " ");
}

/** The grouping key for a typed name: "  Rice  COOKER " → "rice cooker". */
export function itemKey(name: string): string {
  return cleanItemName(name).toLocaleLowerCase("en");
}

export type RequestRowForGrouping = {
  id: string;
  itemName: string;
  productId: string | null;
  quantityWanted: number | null;
  note: string | null;
  status: RequestStatus;
  requestedAt: Date;
  loggedByName: string;
  /** Null: no Owner/Manager has opened it yet. */
  seenAt?: Date | null;
  expectedDate?: Date | null;
  /** Reply history, newest first (only loaded for the Requests page). */
  replies?: RequestReplyView[];
};

export type RequestReplyView = {
  status: RequestStatus;
  message: string;
  expectedDate: Date | null;
  automatic: boolean;
  createdAt: Date;
  byName: string;
};

export type GroupProduct = {
  id: string;
  name: string;
  quantityInStock: number;
  isArchived: boolean;
  /** Pesewas; loaded for the Requests page ("Now in stock"). */
  sellingPrice?: number;
};

export type RequestGroup = {
  /** "product:<id>" or "text:<normalised name>" — stable, used in the URL. */
  key: string;
  /** The product's current name, or the most used spelling (ties: the earliest). */
  itemName: string;
  product: GroupProduct | null;
  times: number;
  /** Σ quantity wanted (requests without a quantity count as nothing). */
  quantityWanted: number;
  firstAt: Date;
  lastAt: Date;
  statusCounts: Record<RequestStatus, number>;
  /** Newest first. */
  requests: RequestRowForGrouping[];
};

/**
 * Groups requests by item. `products` gives the current name/stock of linked
 * products. Groups are sorted most requested first, then most recent.
 */
export function groupRequests(
  rows: readonly RequestRowForGrouping[],
  products: ReadonlyMap<string, GroupProduct>,
): RequestGroup[] {
  // Typed names that equal a linked product's name join that product's group.
  const productByName = new Map<string, string>();
  for (const row of rows) {
    const product = row.productId ? products.get(row.productId) : undefined;
    if (product) productByName.set(itemKey(product.name), product.id);
  }

  const groups = new Map<string, RequestGroup>();
  const sorted = [...rows].sort(
    (a, b) => b.requestedAt.getTime() - a.requestedAt.getTime() || b.id.localeCompare(a.id),
  );
  for (const row of sorted) {
    const productId =
      row.productId && products.has(row.productId)
        ? row.productId
        : productByName.get(itemKey(row.itemName));
    const key = productId ? `product:${productId}` : `text:${itemKey(row.itemName)}`;
    let group = groups.get(key);
    if (!group) {
      const product = productId ? products.get(productId)! : null;
      group = {
        key,
        itemName: product?.name ?? cleanItemName(row.itemName),
        product,
        times: 0,
        quantityWanted: 0,
        firstAt: row.requestedAt,
        lastAt: row.requestedAt,
        statusCounts: emptyStatusCounts(),
        requests: [],
      };
      groups.set(key, group);
    }
    group.times += 1;
    group.quantityWanted += row.quantityWanted ?? 0;
    if (row.requestedAt < group.firstAt) group.firstAt = row.requestedAt;
    if (row.requestedAt > group.lastAt) group.lastAt = row.requestedAt;
    group.statusCounts[row.status] += 1;
    group.requests.push(row);
  }

  for (const group of groups.values()) {
    if (!group.product) group.itemName = commonSpelling(group.requests);
  }

  return [...groups.values()].sort(
    (a, b) =>
      b.times - a.times ||
      b.lastAt.getTime() - a.lastAt.getTime() ||
      a.itemName.localeCompare(b.itemName),
  );
}

/** The most used spelling of a free-text item; on a tie, the earliest one. */
function commonSpelling(requests: readonly RequestRowForGrouping[]): string {
  const counts = new Map<string, { count: number; first: number }>();
  for (const r of requests) {
    const name = cleanItemName(r.itemName);
    const seen = counts.get(name);
    const at = r.requestedAt.getTime();
    if (seen) {
      seen.count += 1;
      seen.first = Math.min(seen.first, at);
    } else counts.set(name, { count: 1, first: at });
  }
  return [...counts.entries()].sort(
    ([, a], [, b]) => b.count - a.count || a.first - b.first,
  )[0]![0];
}

/** "2 pending · 1 coming soon", or the single status when they all agree. */
export function groupStatusSummary(counts: Record<RequestStatus, number>): string {
  const parts = REQUEST_STATUSES.filter((s) => counts[s] > 0).map(
    (s) => `${counts[s]} ${REQUEST_STATUS_LABELS[s].toLowerCase()}`,
  );
  return parts.length === 1
    ? REQUEST_STATUS_LABELS[REQUEST_STATUSES.find((s) => counts[s] > 0)!]
    : parts.join(" · ");
}
