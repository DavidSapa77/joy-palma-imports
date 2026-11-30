"use server";

import { revalidatePath } from "next/cache";

import { prisma } from "@/lib/db";
import { createSaleSchema, type CreateSaleValues } from "@/lib/validators/sale";
import { runAction } from "@/server/action-runner";
import { getSettings } from "@/server/queries/settings";
import { createSaleAs } from "@/server/sales/create-sale";

/**
 * Record a sale (UI spec §4.4) through the shared runner:
 * requirePermission("sale.create") → Zod → transaction + audit
 * (server/sales/create-sale.ts) → revalidatePath.
 * Returns only what the success dialog shows — never costs.
 */
export async function createSaleAction(input: CreateSaleValues) {
  return runAction({
    permission: "sale.create",
    schema: createSaleSchema,
    input,
    revalidate: () => {
      revalidatePath("/sales", "layout");
      revalidatePath("/products", "layout");
      revalidatePath("/stock", "layout");
      revalidatePath("/dashboard");
    },
    body: async (actor, data) => {
      const { timeZone } = await getSettings();
      const { sale } = await createSaleAs(prisma, actor, data, { timeZone });
      return { saleId: sale.id, receiptNumber: sale.receiptNumber, total: sale.total };
    },
  });
}
