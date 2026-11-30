"use server";

import { revalidatePath } from "next/cache";

import { prisma } from "@/lib/db";
import { stockInFormSchema, type StockInFormValues } from "@/lib/validators/stock-in";
import { runAction } from "@/server/action-runner";
import { getSettings } from "@/server/queries/settings";
import { receiveStockAs } from "@/server/stock/receive-stock";

/**
 * Stock-in server action (UI spec §4.10) through the shared runner:
 * requirePermission("stock.in") → Zod → transaction + audit
 * (server/stock/receive-stock.ts) → revalidatePath.
 */
export async function receiveStockAction(input: StockInFormValues) {
  return runAction({
    permission: "stock.in",
    schema: stockInFormSchema,
    input,
    revalidate: () => {
      revalidatePath("/stock", "layout");
      revalidatePath("/products", "layout");
    },
    body: async (actor, data) => {
      const { timeZone } = await getSettings();
      const { stockIn } = await receiveStockAs(prisma, actor, data, { timeZone });
      return { stockInId: stockIn.id, reference: stockIn.reference };
    },
  });
}
