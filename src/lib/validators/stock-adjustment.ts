import { z } from "zod";

import { ADJUSTMENT_MODES, ADJUSTMENT_REASONS, MOVEMENT_TYPES } from "@/lib/stock-adjustment-rules";

/**
 * Stock adjustment dialog (UI spec §4.11) and the adjustments / movements
 * list filters. Shared by the browser and the server; text arrives as typed.
 */

export const MAX_ADJUST_QUANTITY = 1_000_000;

export const adjustStockSchema = z
  .object({
    productId: z.string().trim().min(1, "Choose a product").max(64),
    mode: z.enum(ADJUSTMENT_MODES, { message: "Choose how to adjust" }),
    /** Units to remove/add, or the counted quantity (whole number ≥ 0). */
    quantity: z
      .string()
      .trim()
      .transform((v, ctx) => {
        if (!/^\d+$/.test(v) || Number(v) > MAX_ADJUST_QUANTITY) {
          ctx.addIssue({
            code: "custom",
            message: `Enter a whole number from 0 to ${MAX_ADJUST_QUANTITY.toLocaleString("en-GB")}`,
          });
          return z.NEVER;
        }
        return Number(v);
      }),
    reason: z.enum(ADJUSTMENT_REASONS, { message: "Choose a reason" }),
    note: z
      .string()
      .trim()
      .max(300, "Note: use at most 300 characters")
      .transform((v) => (v === "" ? null : v)),
  })
  .superRefine((data, ctx) => {
    if (data.reason === "OTHER" && !data.note) {
      ctx.addIssue({
        code: "custom",
        path: ["note"],
        message: 'Add a note when the reason is "Other"',
      });
    }
  });

export type AdjustStockValues = z.input<typeof adjustStockSchema>;
export type AdjustStockData = z.output<typeof adjustStockSchema>;

// ---------------------------------------------------------------------------
// List filters (kept in the URL; anything invalid falls back to "no filter")

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const firstValue = (value: unknown) => (Array.isArray(value) ? value[0] : value);
const isoDate = z
  .preprocess(
    firstValue,
    z.string().refine((v) => ISO_DATE.test(v) && !Number.isNaN(Date.parse(v))),
  )
  .catch("");
const text = (max: number) => z.preprocess(firstValue, z.string().trim().max(max)).catch("");
const id = z.preprocess(firstValue, z.string().regex(/^[A-Za-z0-9_-]{1,64}$/)).catch("");
const page = z.preprocess(firstValue, z.coerce.number().int().min(1).max(100_000)).catch(1);

type RawParams = Record<string, string | string[] | undefined>;

function orderedRange<T extends { from: string; to: string }>(params: T): T {
  return params.from && params.to && params.from > params.to
    ? { ...params, from: params.to, to: params.from }
    : params;
}

function toQuery(params: Record<string, string | number>): string {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (key === "page" ? Number(value) > 1 : value !== "") query.set(key, String(value));
  }
  const s = query.toString();
  return s ? `?${s}` : "";
}

export type AdjustmentListParams = {
  /** Inclusive "yyyy-MM-dd" in the business time zone, or "". */
  from: string;
  to: string;
  /** Product name or SKU text. */
  q: string;
  /** Exact product (links from a product page), or "". */
  productId: string;
  reason: (typeof ADJUSTMENT_REASONS)[number] | "";
  /** One adjustment (links from the movement ledger), or "". */
  id: string;
  page: number;
};

const adjustmentParamsSchema = z.object({
  from: isoDate,
  to: isoDate,
  q: text(100),
  productId: id,
  reason: z.preprocess(firstValue, z.union([z.enum(ADJUSTMENT_REASONS), z.literal("")])).catch(""),
  id,
  page,
});

export function parseAdjustmentListParams(input: RawParams): AdjustmentListParams {
  return orderedRange(adjustmentParamsSchema.parse(input));
}

export function adjustmentListQuery(params: Partial<AdjustmentListParams>): string {
  return toQuery({
    from: params.from ?? "",
    to: params.to ?? "",
    q: params.q ?? "",
    productId: params.productId ?? "",
    reason: params.reason ?? "",
    id: params.id ?? "",
    page: params.page ?? 1,
  });
}

export type MovementListParams = {
  from: string;
  to: string;
  q: string;
  productId: string;
  type: (typeof MOVEMENT_TYPES)[number] | "";
  page: number;
};

const movementParamsSchema = z.object({
  from: isoDate,
  to: isoDate,
  q: text(100),
  productId: id,
  type: z.preprocess(firstValue, z.union([z.enum(MOVEMENT_TYPES), z.literal("")])).catch(""),
  page,
});

export function parseMovementListParams(input: RawParams): MovementListParams {
  return orderedRange(movementParamsSchema.parse(input));
}

export function movementListQuery(params: Partial<MovementListParams>): string {
  return toQuery({
    from: params.from ?? "",
    to: params.to ?? "",
    q: params.q ?? "",
    productId: params.productId ?? "",
    type: params.type ?? "",
    page: params.page ?? 1,
  });
}
