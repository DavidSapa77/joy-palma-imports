"use server";

import { revalidatePath } from "next/cache";

import { prisma } from "@/lib/db";
import { restockSchema, type RestockValues } from "@/lib/validators/restock";
import { runAction } from "@/server/action-runner";
import { getSettings } from "@/server/queries/settings";
import { restockAs } from "@/server/stock/restock";

/**
 * Restock server action (Stock page, product page) through the shared runner:
 * requirePermission("stock.in") → Zod → transaction + audit
 * (server/stock/restock.ts) → revalidate (the whole app: the menu badge counts
 * products that need restocking).
 */
export async function restockAction(input: RestockValues) {
  return runAction({
    permission: "stock.in",
    schema: restockSchema,
    input,
    revalidate: () => revalidatePath("/", "layout"),
    body: async (actor, data) => {
      const { timeZone } = await getSettings();
      const { product, priceChanged } = await restockAs(prisma, actor, data, { timeZone });
      return { name: product.name, quantityInStock: product.quantityInStock, priceChanged };
    },
  });
}
