import { z } from "zod";

import { moneyText } from "@/lib/validators/product-form";

/**
 * Restock dialog (Stock page and product page). Shared by the browser and the
 * server action. Text arrives as typed: the quantity becomes a whole number,
 * the price integer pesewas. Who may change the price is checked on the server
 * (server/stock/restock.ts).
 */

export const MAX_RESTOCK_QUANTITY = 1_000_000;

/** "" → 0 when blank is allowed; otherwise a whole number in [min, MAX_RESTOCK_QUANTITY]. */
export const quantityText = (min: 0 | 1, message: string) =>
  z
    .string()
    .trim()
    .transform((v, ctx) => {
      if (v === "" && min === 0) return 0;
      if (!/^\d+$/.test(v) || Number(v) < min || Number(v) > MAX_RESTOCK_QUANTITY) {
        ctx.addIssue({ code: "custom", message });
        return z.NEVER;
      }
      return Number(v);
    });

export const restockSchema = z.object({
  productId: z.string().trim().min(1, "Choose a product").max(64),
  quantity: quantityText(
    1,
    `Enter how many arrived: a whole number from 1 to ${MAX_RESTOCK_QUANTITY.toLocaleString("en-GB")}`,
  ),
  sellingPrice: moneyText("selling price").pipe(z.number({ message: "Enter the selling price" })),
  note: z
    .string()
    .default("")
    .pipe(
      z
        .string()
        .trim()
        .max(300, "Note: use at most 300 characters")
        .transform((v) => (v === "" ? null : v)),
    ),
});

export type RestockValues = z.input<typeof restockSchema>;
export type RestockData = z.output<typeof restockSchema>;
