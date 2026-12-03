import { z } from "zod";

/**
 * Building blocks for list filters kept in the URL (?q=…&page=…). Anything
 * invalid falls back to "no filter" instead of failing the page.
 */

export type RawParams = Record<string, string | string[] | undefined>;

/** Business "today" ("yyyy-MM-dd"), for the date-range checks (lib/date-filter.ts). */
export type ParseOptions = { today: string };

export const firstValue = (value: unknown) => (Array.isArray(value) ? value[0] : value);

/** Free text, trimmed, at most `max` characters; "" when missing or too long. */
export const textParam = (max: number) =>
  z.preprocess(firstValue, z.string().trim().max(max)).catch("");

/** A record id (cuid and similar), or "". */
export const idParam = z
  .preprocess(firstValue, z.string().regex(/^[A-Za-z0-9_-]{1,64}$/))
  .catch("");

/** 1-based page number; 1 when missing or invalid. */
export const pageParam = z
  .preprocess(firstValue, z.coerce.number().int().min(1).max(100_000))
  .catch(1);

/** "?a=1&b=x" with empty values and page 1 left out; "" when nothing is set. */
export function toQuery(params: Record<string, string | number>): string {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (key === "page" ? Number(value) > 1 : value !== "") query.set(key, String(value));
  }
  const s = query.toString();
  return s ? `?${s}` : "";
}

/** The page to show (clamped to the last one) and the rows to skip/take. */
export function pageWindow(total: number, requested: number, pageSize: number) {
  const pageCount = Math.max(1, Math.ceil(total / pageSize));
  const page = Math.min(requested, pageCount);
  return { page, pageCount, skip: (page - 1) * pageSize, take: pageSize };
}
