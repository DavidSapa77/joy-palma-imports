import { z } from "zod";

import { parseMoneyInput } from "@/lib/money";
import type { ProductPriceRules } from "@/lib/product-rules";
import { UNITS } from "@/lib/units";

/**
 * Product form (UI spec §4.9), change-price dialog and archive actions.
 * Shared by the browser (React Hook Form) and the server actions. Every field
 * arrives as text, exactly as typed; money becomes integer pesewas here.
 *
 * Which price fields are required or allowed depends on the role
 * (lib/product-rules.ts). The browser adds those rules with
 * `withPriceRules`; the server enforces them again in
 * server/products/manage-products.ts.
 */

/** Our own uploaded product images: "/files/products/product-<hex>.png". */
export const PRODUCT_IMAGE_PATH_PREFIX = "/files/products/";
export const PRODUCT_IMAGE_FILE_NAME = /^product-[a-z0-9]{16,32}\.(png|jpg|webp)$/;

export const MAX_THRESHOLD = 100_000;
export const MAX_STARTING_QUANTITY = 1_000_000;

const optionalText = (max: number, label: string) =>
  z
    .string()
    .trim()
    .max(max, `${label}: use at most ${max} characters`)
    .transform((v) => (v === "" ? null : v));

/** Blank → null; otherwise "1250" or "1,250.50" → pesewas. */
export const moneyText = (label: string) =>
  z
    .string()
    .trim()
    .transform((v, ctx) => {
      if (v === "") return null;
      const pesewas = parseMoneyInput(v);
      if (pesewas === null) {
        ctx.addIssue({
          code: "custom",
          message: `Enter the ${label} as an amount like 1250 or 1,250.50`,
        });
        return z.NEVER;
      }
      return pesewas;
    });

export const SKU_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._/-]*$/;

export const productFormSchema = z.object({
  name: z
    .string()
    .trim()
    .transform((v) => v.replace(/\s+/g, " "))
    .pipe(z.string().min(1, "Enter the product name").max(120, "Use at most 120 characters")),
  /** Blank → generate the next JPI-00001… number. */
  sku: z
    .string()
    .trim()
    .max(40, "Use at most 40 characters")
    .refine((v) => v === "" || SKU_PATTERN.test(v), "Use letters, numbers and - _ . / only")
    .transform((v) => (v === "" ? null : v)),
  /** The SKU the form suggested; when `sku` still equals it, the server allocates a fresh one. */
  suggestedSku: z
    .string()
    .trim()
    .max(40)
    .transform((v) => (v === "" ? null : v)),
  /** Category id, or "" for no category. */
  categoryId: z
    .string()
    .trim()
    .max(64)
    .transform((v) => (v === "" ? null : v)),
  unit: z.enum(UNITS, { message: "Choose a unit" }),
  sellingPrice: moneyText("selling price"),
  costPrice: moneyText("cost price"),
  /** Blank → use the default from Settings. */
  lowStockThreshold: z
    .string()
    .trim()
    .transform((v, ctx) => {
      if (v === "") return null;
      if (!/^\d+$/.test(v) || Number(v) > MAX_THRESHOLD) {
        ctx.addIssue({
          code: "custom",
          message: `Enter a whole number from 0 to ${MAX_THRESHOLD.toLocaleString("en-GB")}, or leave it blank`,
        });
        return z.NEVER;
      }
      return Number(v);
    }),
  /**
   * Create only: units on hand when the product is registered (blank → 0),
   * recorded internally as its first stock-in. Ignored when editing.
   */
  startingQuantity: z
    .string()
    .trim()
    .default("")
    .transform((v, ctx) => {
      if (v === "") return 0;
      if (!/^\d+$/.test(v) || Number(v) > MAX_STARTING_QUANTITY) {
        ctx.addIssue({
          code: "custom",
          message: `Enter a whole number from 0 to ${MAX_STARTING_QUANTITY.toLocaleString("en-GB")}`,
        });
        return z.NEVER;
      }
      return Number(v);
    }),
  description: optionalText(1000, "Description"),
  /** "on" → remove the current image (edit only). */
  removeImage: z
    .string()
    .optional()
    .transform((v) => v === "on" || v === "true"),
});

export type ProductFormValues = z.input<typeof productFormSchema>;
export type ProductFormData = z.output<typeof productFormSchema>;

export const productIdSchema = z.object({ productId: z.string().trim().min(1).max(64) });
export type ProductIdInput = z.input<typeof productIdSchema>;

export const updateProductSchema = productFormSchema.extend(productIdSchema.shape);

const PRICE_LABELS = { sellingPrice: "selling price", costPrice: "cost price" } as const;

/** The form schema plus the role's required price fields (for the browser). */
export function withPriceRules(rules: ProductPriceRules) {
  return productFormSchema.superRefine((data, ctx) => {
    for (const field of ["sellingPrice", "costPrice"] as const) {
      if (rules[field] === "required" && data[field] === null) {
        ctx.addIssue({
          code: "custom",
          path: [field],
          message: `Enter the ${PRICE_LABELS[field]}`,
        });
      }
    }
  });
}

/** Change price dialog (Owner, Manager; the cost only for the Owner). Both prices are required; the note is optional. */
export const changePriceSchema = z.object({
  productId: z.string().trim().min(1).max(64),
  sellingPrice: moneyText("new selling price").pipe(
    z.number({ message: "Enter the new selling price" }),
  ),
  costPrice: moneyText("new cost price").pipe(z.number({ message: "Enter the new cost price" })),
  note: z.string().default("").pipe(optionalText(300, "Note")),
});

export type ChangePriceInput = z.input<typeof changePriceSchema>;
export type ChangePriceData = z.output<typeof changePriceSchema>;
