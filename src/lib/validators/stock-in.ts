import { z } from "zod";

import { isIsoDate, parseDateRange } from "@/lib/date-filter";
import { moneyText } from "@/lib/validators/product-form";

/**
 * Stock-in form (UI spec §4.10). Shared by the browser (React Hook Form) and
 * the server action. Text arrives exactly as typed; money becomes integer
 * pesewas, quantities whole numbers. Who may back-date, duplicate lines and
 * the cost update are checked by lib/stock-in-rules.ts and the server.
 */

export const MAX_STOCK_IN_LINES = 100;
export const MAX_LINE_QUANTITY = 1_000_000;

const optionalText = (max: number, label: string) =>
  z
    .string()
    .trim()
    .max(max, `${label}: use at most ${max} characters`)
    .transform((v) => (v === "" ? null : v));

export const stockInLineSchema = z.object({
  productId: z.string().trim().min(1, "Choose a product").max(64),
  quantity: z
    .string()
    .trim()
    .transform((v, ctx) => {
      if (!/^\d+$/.test(v) || Number(v) < 1 || Number(v) > MAX_LINE_QUANTITY) {
        ctx.addIssue({
          code: "custom",
          message: `Enter a whole number from 1 to ${MAX_LINE_QUANTITY.toLocaleString("en-GB")}`,
        });
        return z.NEVER;
      }
      return Number(v);
    }),
  unitCost: moneyText("unit cost").pipe(z.number({ message: "Enter the unit cost" })),
});

export const stockInFormSchema = z.object({
  /** "yyyy-MM-dd" in the business time zone. */
  date: z.string().trim().refine(isIsoDate, "Choose a valid date"),
  supplier: optionalText(120, "Supplier / shipment ref"),
  note: optionalText(500, "Note"),
  /** Also set each product's cost price to this unit cost (stock.in.updateCost). */
  updateCostPrice: z.boolean(),
  lines: z
    .array(stockInLineSchema)
    .min(1, "Add at least one product")
    .max(MAX_STOCK_IN_LINES, `Use at most ${MAX_STOCK_IN_LINES} lines per stock-in`),
});

export type StockInFormValues = z.input<typeof stockInFormSchema>;
export type StockInFormData = z.output<typeof stockInFormSchema>;

// ---------------------------------------------------------------------------
// Stock-in history filters (kept in the URL; anything invalid falls back to "no filter")

export type StockInListParams = {
  /** Inclusive "yyyy-MM-dd" in the business time zone, or "". */
  from: string;
  to: string;
  /** Matched against the supplier / shipment ref, case-insensitively. */
  supplier: string;
  /** 1-based. */
  page: number;
};

const firstValue = (value: unknown) => (Array.isArray(value) ? value[0] : value);

const listParamsSchema = z.object({
  supplier: z.preprocess(firstValue, z.string().trim().max(120)).catch(""),
  page: z.preprocess(firstValue, z.coerce.number().int().min(1).max(100_000)).catch(1),
});

/** Bad dates reset the date filter (lib/date-filter.ts); `today` is the business date. */
export function parseStockInListParams(
  input: Record<string, string | string[] | undefined>,
  options: { today: string },
): StockInListParams {
  const { from, to } = parseDateRange(input.from, input.to, options);
  return { from, to, ...listParamsSchema.parse(input) };
}

/** "?from=2026-11-01&supplier=accra&page=2", leaving empty values out. */
export function stockInListQuery(params: Partial<StockInListParams>): string {
  const query = new URLSearchParams();
  if (params.from) query.set("from", params.from);
  if (params.to) query.set("to", params.to);
  if (params.supplier) query.set("supplier", params.supplier);
  if (params.page && params.page > 1) query.set("page", String(params.page));
  const text = query.toString();
  return text ? `?${text}` : "";
}
