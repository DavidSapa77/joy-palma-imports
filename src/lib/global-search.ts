import type { SaleStatus } from "@prisma/client";

import { formatReceiptNumber } from "@/lib/counters";
import { type Access, can } from "@/lib/permissions";
import type { StockStatus } from "@/lib/stock-status";

/**
 * Global search in the top bar (UI spec §4.2). Pure rules shared by the
 * server query (server/queries/search.ts), the /api/search route and the
 * search box, so they agree on what is searched and who sees what.
 */

export const SEARCH_DEBOUNCE_MS = 200;
export const SEARCH_PRODUCT_LIMIT = 8;
export const SEARCH_RECEIPT_LIMIT = 5;
/** Longer input is cut: nobody types a 100-character product name. */
export const SEARCH_MAX_LENGTH = 100;
/** Each word must match; more words than this are ignored. */
export const SEARCH_MAX_WORDS = 5;

/** Trimmed, inner spaces collapsed, at most SEARCH_MAX_LENGTH characters. */
export function normalizeSearchQuery(raw: unknown): string {
  if (typeof raw !== "string") return "";
  return raw.replace(/\s+/g, " ").trim().slice(0, SEARCH_MAX_LENGTH).trim();
}

/** The words that must each appear in the name or SKU (lower case). */
export function searchWords(query: string): string[] {
  return normalizeSearchQuery(query)
    .toLowerCase()
    .split(" ")
    .filter(Boolean)
    .slice(0, SEARCH_MAX_WORDS);
}

/** Escapes % _ and \ so typed text is matched literally by LIKE / ILIKE. */
export function escapeLike(text: string): string {
  return text.replace(/[\\%_]/g, (c) => `\\${c}`);
}

/**
 * Archived products appear in search only for people who manage or review the
 * catalogue (Owner, Manager, Viewer). Sales Staff never see them: search is
 * for finding something to sell.
 */
export function canSeeArchivedProducts(access: Access): boolean {
  return can(access, "product.archive") || can(access, "stock.view");
}

/** Receipts are searched for anyone who may open a sale (Sales Staff: own, today). */
export function canSearchReceipts(access: Access): boolean {
  return can(access, "sale.viewAll") || can(access, "sale.viewOwnToday");
}

/**
 * Receipt numbers always contain digits, so words without any ("rice") skip
 * the receipt search: "r" alone would otherwise match every receipt.
 */
export function looksLikeReceiptQuery(query: string): boolean {
  return /\d/.test(query);
}

/**
 * The receipt a short form means: "R-2026-0001", "r 2026 1" or "R20261" all
 * mean R-2026-000001 (receipts use six digits). Null when it isn't that shape.
 */
export function receiptNumberFor(query: string): string | null {
  const m = /^r[\s-]?(\d{4})[\s-]?(\d{1,6})$/i.exec(normalizeSearchQuery(query));
  if (!m) return null;
  const sequence = Number(m[2]);
  return sequence > 0 ? formatReceiptNumber(Number(m[1]), sequence) : null;
}

export type SearchProductHit = {
  id: string;
  name: string;
  sku: string;
  /** Pesewas. */
  sellingPrice: number;
  quantityInStock: number;
  stockStatus: StockStatus;
  isArchived: boolean;
};

export type SearchReceiptHit = {
  id: string;
  receiptNumber: string;
  /** ISO date-time. */
  soldAt: string;
  /** Pesewas. */
  total: number;
  status: SaleStatus;
};

export type SearchResults = {
  query: string;
  products: SearchProductHit[];
  /** Null when this person can't search receipts at all. */
  receipts: SearchReceiptHit[] | null;
};

/** Sent by the top-bar search on the New Sale page instead of reloading it. */
export const ADD_TO_SALE_EVENT = "joy:add-to-sale";
