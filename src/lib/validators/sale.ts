import { z } from "zod";

import { MAX_PESEWAS } from "@/lib/money";
import { SALE_PAYMENT_METHODS } from "@/lib/sale-rules";

/** Only Cash and MoMo are taken (client decision, Dec 2026). */
export const PAYMENT_METHOD_MESSAGE = "Choose Cash or MoMo";

/**
 * New Sale (UI spec §4.4, DATABASE_MODEL §6.1). Shared by the browser and
 * the server action. Only products and quantities are accepted: unit prices,
 * costs and totals are always read from the database, and any extra keys
 * (e.g. a "unitPrice" sent by a tampered browser) are stripped by Zod.
 * Who may discount or back-date is checked on the server (lib/sale-rules.ts).
 */

export const MAX_SALE_LINES = 100;
export const MAX_SALE_QUANTITY = 1_000_000;

const optionalText = (max: number, label: string) =>
  z
    .string()
    .trim()
    .max(max, `${label}: use at most ${max} characters`)
    .nullish()
    .transform((v) => (v ? v : null));

export const saleLineSchema = z.object({
  productId: z.string().trim().min(1, "Choose a product").max(64),
  quantity: z
    .number({ message: "Enter a quantity" })
    .int("Quantity must be a whole number")
    .min(1, "Quantity must be at least 1")
    .max(MAX_SALE_QUANTITY, `Quantity can be at most ${MAX_SALE_QUANTITY.toLocaleString("en-GB")}`),
});

export const createSaleSchema = z.object({
  lines: z
    .array(saleLineSchema)
    .min(1, "Add at least one product")
    .max(MAX_SALE_LINES, `Use at most ${MAX_SALE_LINES} lines per sale`),
  /** Pesewas; 0 or left out = no discount. */
  discount: z
    .number({ message: "Enter a valid discount" })
    .int("Discount must be whole pesewas")
    .min(0, "Discount can't be negative")
    .max(MAX_PESEWAS, "Discount is too large")
    .optional()
    .default(0),
  paymentMethod: z.enum(SALE_PAYMENT_METHODS, { message: PAYMENT_METHOD_MESSAGE }),
  customerName: optionalText(100, "Customer name"),
  customerPhone: optionalText(30, "Customer phone").refine(
    (v) => v === null || /^[+\d][\d\s()-]*$/.test(v),
    "Enter a phone number using digits, spaces, + or -",
  ),
  note: optionalText(500, "Note"),
  /** "yyyy-MM-ddTHH:mm" in the business time zone; left out = now. */
  soldAt: z
    .string()
    .trim()
    .max(16)
    .nullish()
    .transform((v) => (v ? v : null)),
});

export type CreateSaleValues = z.input<typeof createSaleSchema>;
export type CreateSaleData = z.output<typeof createSaleSchema>;
