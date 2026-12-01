import type { PaymentMethod, SaleStatus } from "@prisma/client";
import { z } from "zod";

/**
 * Sales history filters (UI spec §4.5), read from the URL, and the void form
 * (DATABASE_MODEL §6.2). Bad URL values fall back to "no filter" instead of
 * failing the page.
 */

export const PAYMENT_METHODS = [
  "CASH",
  "MOBILE_MONEY",
  "BANK_TRANSFER",
  "CARD",
  "OTHER",
] as const satisfies readonly PaymentMethod[];
export const SALE_STATUSES = ["COMPLETED", "VOIDED"] as const satisfies readonly SaleStatus[];

export const STATUS_LABELS: Readonly<Record<SaleStatus, string>> = {
  COMPLETED: "Completed",
  VOIDED: "Void",
};

export type SaleListParams = {
  /** Inclusive "yyyy-MM-dd" in the business time zone, or "". */
  from: string;
  to: string;
  /** User id of the seller, or "". Ignored for Sales Staff (always themselves). */
  staff: string;
  payment: PaymentMethod | "";
  status: SaleStatus | "";
  /** Receipt number, customer name or phone; case-insensitive "contains". */
  q: string;
  /** 1-based. */
  page: number;
};

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const firstValue = (value: unknown) => (Array.isArray(value) ? value[0] : value);
/** A real calendar date: Date.parse accepts "2026-02-30", the round trip doesn't. */
const isRealDate = (v: string) => {
  const time = Date.parse(`${v}T00:00:00Z`);
  return !Number.isNaN(time) && new Date(time).toISOString().slice(0, 10) === v;
};
const isoDateParam = z
  .preprocess(
    firstValue,
    z.string().refine((v) => ISO_DATE.test(v) && isRealDate(v)),
  )
  .catch("");

const listParamsSchema = z.object({
  from: isoDateParam,
  to: isoDateParam,
  staff: z.preprocess(firstValue, z.string().trim().max(64)).catch(""),
  payment: z.preprocess(firstValue, z.enum([...PAYMENT_METHODS, ""])).catch(""),
  status: z.preprocess(firstValue, z.enum([...SALE_STATUSES, ""])).catch(""),
  q: z.preprocess(firstValue, z.string().trim().max(100)).catch(""),
  page: z.preprocess(firstValue, z.coerce.number().int().min(1).max(100_000)).catch(1),
});

export function parseSaleListParams(
  input: Record<string, string | string[] | undefined>,
): SaleListParams {
  const params: SaleListParams = listParamsSchema.parse(input);
  // A reversed range is read the way it was meant.
  if (params.from && params.to && params.from > params.to) {
    return { ...params, from: params.to, to: params.from };
  }
  return params;
}

/** "?from=2026-11-01&status=VOIDED&page=2", leaving empty values out. */
export function saleListQuery(params: Partial<SaleListParams>): string {
  const query = new URLSearchParams();
  for (const key of ["from", "to", "staff", "payment", "status", "q"] as const) {
    const value = params[key];
    if (value) query.set(key, value);
  }
  if (params.page && params.page > 1) query.set("page", String(params.page));
  const text = query.toString();
  return text ? `?${text}` : "";
}

export function hasSaleFilters(params: SaleListParams): boolean {
  return Boolean(
    params.from || params.to || params.staff || params.payment || params.status || params.q,
  );
}

// ---------------------------------------------------------------------------
// Void

export const MAX_VOID_REASON = 500;

export const voidSaleSchema = z.object({
  saleId: z.string().trim().min(1, "Sale not found").max(64),
  reason: z
    .string({ message: "Enter a reason" })
    .trim()
    .min(1, "Enter a reason for voiding this sale")
    .max(MAX_VOID_REASON, `Use at most ${MAX_VOID_REASON} characters`),
});

export type VoidSaleValues = z.input<typeof voidSaleSchema>;
export type VoidSaleData = z.output<typeof voidSaleSchema>;
