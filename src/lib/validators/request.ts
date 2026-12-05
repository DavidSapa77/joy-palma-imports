import type { RequestStatus } from "@prisma/client";
import { z } from "zod";

import { parseDateRange } from "@/lib/date-filter";
import {
  MAX_ITEM_NAME,
  MAX_QUANTITY_WANTED,
  MAX_REQUEST_NOTE,
  REQUEST_STATUSES,
} from "@/lib/request-rules";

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

export const setRequestStatusSchema = z.object({
  requestIds: z
    .array(z.string().trim().min(1).max(64))
    .min(1, "Choose at least one request")
    .max(1000, "Too many requests at once"),
  status: z.enum(REQUEST_STATUSES, { message: "Choose a status" }),
});

export type SetRequestStatusValues = z.input<typeof setRequestStatusSchema>;
export type SetRequestStatusData = z.output<typeof setRequestStatusSchema>;

// ---------------------------------------------------------------------------
// List filters

export const CATALOGUE_FILTERS = ["in", "out"] as const;
export type CatalogueFilter = (typeof CATALOGUE_FILTERS)[number];

export type RequestListParams = {
  /** Inclusive "yyyy-MM-dd" in the business time zone, or "" (lib/date-filter.ts). */
  from: string;
  to: string;
  status: RequestStatus | "";
  /** "in": linked to a product; "out": free text only. */
  catalogue: CatalogueFilter | "";
  /** 1-based page of groups. */
  page: number;
  /** One item's group only ("product:<id>" / "text:<name>"), e.g. from the Most Requested report. */
  item: string;
  /** Only requests logged by this user (id), e.g. from the Staff page. */
  by: string;
};

const firstValue = (value: unknown) => (Array.isArray(value) ? value[0] : value);
const paramsSchema = z.object({
  status: z.preprocess(firstValue, z.enum([...REQUEST_STATUSES, ""])).catch(""),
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
  for (const key of ["from", "to", "status", "catalogue", "item", "by"] as const) {
    const value = params[key];
    if (value) query.set(key, value);
  }
  if (params.page && params.page > 1) query.set("page", String(params.page));
  const text = query.toString();
  return text ? `?${text}` : "";
}

export function hasRequestFilters(params: RequestListParams): boolean {
  return Boolean(
    params.from || params.to || params.status || params.catalogue || params.item || params.by,
  );
}
