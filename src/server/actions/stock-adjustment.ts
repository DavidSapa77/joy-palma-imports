"use server";

import { revalidatePath } from "next/cache";

import { prisma } from "@/lib/db";
import { adjustStockSchema, type AdjustStockValues } from "@/lib/validators/stock-adjustment";
import { runAction } from "@/server/action-runner";
import { adjustStockAs } from "@/server/stock/adjust-stock";

/**
 * Adjust stock (UI spec §4.11) through the shared runner:
 * requirePermission("stock.adjust") → Zod → transaction + audit
 * (server/stock/adjust-stock.ts) → revalidatePath.
 */
export async function adjustStockAction(input: AdjustStockValues) {
  return runAction({
    permission: "stock.adjust",
    schema: adjustStockSchema,
    input,
    revalidate: () => {
      revalidatePath("/stock", "layout");
      revalidatePath("/products", "layout");
    },
    body: async (actor, data) => {
      const { adjustment, before, after, productName } = await adjustStockAs(prisma, actor, data);
      return {
        adjustmentId: adjustment.id,
        productId: adjustment.productId,
        productName,
        before,
        after,
        change: adjustment.quantityChange,
      };
    },
  });
}
