import { z } from "zod";

import { isIsoDate, parseDateRange } from "@/lib/date-filter";
import {
  MAX_ITEM_NAME,
  MAX_QUANTITY_WANTED,
  MAX_REPLY_MESSAGE,
  MAX_REQUEST_NOTE,
  REPLY_STATUSES,
  REQUEST_STATUS_FILTERS,
  type RequestStatusFilter,
} from "@/lib/request-rules";
import { moneyText } from "@/lib/validators/product-form";
import { MAX_RESTOCK_QUANTITY, quantityText } from "@/lib/validators/restock";

/**
 * Customer requests (UI spec §4.12): the "Log request" form, status changes
 * and the list filters kept in the URL.
 */

export const logRequestSchema = z
  .object({
    /** Set when an existing product was chosen; its name then comes from the database. */
    productId: z
      .string()
      .trim()
      .max(64)
      .nullish()
      .transform((v) => (v ? v : null)),
    itemName: z
      .string({ message: "What did the customer ask for?" })
      .trim()
      .max(MAX_ITEM_NAME, `Use at most ${MAX_ITEM_NAME} characters`)
      .default(""),
    quantityWanted: z
      .number({ message: "Enter a whole number" })
      .int("Enter a whole number")
      .min(1, "Quantity must be at least 1")
      .max(MAX_QUANTITY_WANTED, "Quantity is too large")
      .nullish()
      .transform((v) => v ?? null),
    note: z
      .string()
      .trim()
      .max(MAX_REQUEST_NOTE, `Use at most ${MAX_REQUEST_NOTE} characters`)
      .nullish()
      .transform((v) => (v ? v : null)),
  })
  .superRefine((value, ctx) => {
    if (!value.productId && !value.itemName) {
      ctx.addIssue({
        code: "custom",
        path: ["itemName"],
        message: "What did the customer ask for?",
      });
    }
  });

export type LogRequestValues = z.input<typeof logRequestSchema>;
export type LogRequestData = z.output<typeof logRequestSchema>;

export const requestIdsSchema = z
  .array(z.string().trim().min(1).max(64))
  .min(1, "Choose at least one request")
  .max(1000, "Too many requests at once")
  .transform((ids) => [...new Set(ids)]);

/**
 * Owner/Manager reply: a status and a short message; "Coming soon" may carry
 * an expected date ("yyyy-MM-dd"). "Now in stock" goes through
 * requestInStockSchema or registering the product instead.
 */
export const replyRequestSchema = z
  .object({
    requestIds: requestIdsSchema,
    status: z.enum(REPLY_STATUSES, { message: "Choose a status" }),
    message: z
      .string({ message: "Type a short message" })
      .trim()
      .min(1, "Type a short message")
      .max(MAX_REPLY_MESSAGE, `Use at most ${MAX_REPLY_MESSAGE} characters`),
    expectedDate: z
      .string()
      .trim()
      .default("")
      .refine((v) => v === "" || isIsoDate(v), "Enter a real date"),
  })
  .transform((v) => ({
    ...v,
    expectedDate: v.status === "COMING_SOON" && v.expectedDate ? v.expectedDate : null,
  }));

export type ReplyRequestValues = z.input<typeof replyRequestSchema>;
export type ReplyRequestData = z.output<typeof replyRequestSchema>;

/**
 * "Now in stock" for requests linked to a product: the quantity arriving
 * (blank when it is already on the shelf) and the selling price, as in Restock.
 */
export const requestInStockSchema = z.object({
  requestIds: requestIdsSchema,
  productId: z.string().trim().min(1, "Choose a product").max(64),
  quantity: quantityText(
    0,
    `Enter how many arrived: a whole number up to ${MAX_RESTOCK_QUANTITY.toLocaleString("en-GB")}`,
  ),
  sellingPrice: moneyText("selling price").pipe(z.number({ message: "Enter the selling price" })),
});

export type RequestInStockValues = z.input<typeof requestInStockSchema>;
export type RequestInStockData = z.output<typeof requestInStockSchema>;

/** Requests the requester has now seen the replies to (their own only — checked on the server). */
export const markRepliesReadSchema = z.object({ requestIds: requestIdsSchema });
export type MarkRepliesReadValues = z.input<typeof markRepliesReadSchema>;

// ---------------------------------------------------------------------------
// List filters

export const CATALOGUE_FILTERS = ["in", "out"] as const;
export type CatalogueFilter = (typeof CATALOGUE_FILTERS)[number];

export type RequestListParams = {
  /** Inclusive "yyyy-MM-dd" in the business time zone, or "" (lib/date-filter.ts). */
  from: string;
  to: string;
  status: RequestStatusFilter | "";
  /** "in": linked to a product; "out": free text only. */
  catalogue: CatalogueFilter | "";
  /** 1-based page of groups. */
  page: number;
  /** One item's group only ("product:<id>" / "text:<name>"), e.g. from the Most Requested report. */
  item: string;
  /** Only requests logged by this user (id), e.g. from the Staff page. */
  by: string;
  /** One request, opened from the dashboard alert: its group, expanded. */
  request: string;
};

const firstValue = (value: unknown) => (Array.isArray(value) ? value[0] : value);
const paramsSchema = z.object({
  status: z.preprocess(firstValue, z.enum([...REQUEST_STATUS_FILTERS, ""])).catch(""),
  catalogue: z.preprocess(firstValue, z.enum([...CATALOGUE_FILTERS, ""])).catch(""),
  page: z.preprocess(firstValue, z.coerce.number().int().min(1).max(100_000)).catch(1),
  item: z
    .preprocess(
      firstValue,
      z
        .string()
        .max(200)
        .regex(/^(product|text):\S/),
    )
    .catch(""),
  by: z
    .preprocess(
      firstValue,
      z
        .string()
        .max(64)
        .regex(/^[A-Za-z0-9_-]+$/),
    )
    .catch(""),
  request: z
    .preprocess(
      firstValue,
      z
        .string()
        .max(64)
        .regex(/^[A-Za-z0-9_-]+$/),
    )
    .catch(""),
});

export function parseRequestListParams(
  input: Record<string, string | string[] | undefined>,
  options: { today: string },
): RequestListParams {
  const { from, to } = parseDateRange(input.from, input.to, options);
  return { from, to, ...paramsSchema.parse(input) };
}

export function requestListQuery(params: Partial<RequestListParams>): string {
  const query = new URLSearchParams();
  for (const key of ["from", "to", "status", "catalogue", "item", "by", "request"] as const) {
    const value = params[key];
    if (value) query.set(key, value);
  }
  if (params.page && params.page > 1) query.set("page", String(params.page));
  const text = query.toString();
  return text ? `?${text}` : "";
}

export function hasRequestFilters(params: RequestListParams): boolean {
  return Boolean(
    params.from ||
    params.to ||
    params.status ||
    params.catalogue ||
    params.item ||
    params.by ||
    params.request,
  );
}
