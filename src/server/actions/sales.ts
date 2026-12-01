"use server";

import { revalidatePath } from "next/cache";

import { prisma } from "@/lib/db";
import { createSaleSchema, type CreateSaleValues } from "@/lib/validators/sale";
import { voidSaleSchema, type VoidSaleValues } from "@/lib/validators/sale-history";
import { runAction } from "@/server/action-runner";
import { getSettings } from "@/server/queries/settings";
import { createSaleAs } from "@/server/sales/create-sale";
import { voidSaleAs } from "@/server/sales/void-sale";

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

/**
 * Void a sale (UI spec §4.5, DATABASE_MODEL §6.2) through the shared runner:
 * requirePermission("sale.void") → Zod (reason required) → transaction +
 * audit (server/sales/void-sale.ts) → revalidatePath.
 */
export async function voidSaleAction(input: VoidSaleValues) {
  return runAction({
    permission: "sale.void",
    schema: voidSaleSchema,
    input,
    revalidate: () => {
      revalidatePath("/sales", "layout");
      revalidatePath("/products", "layout");
      revalidatePath("/stock", "layout");
      revalidatePath("/dashboard");
    },
    body: async (actor, data) => {
      const sale = await voidSaleAs(prisma, actor, data);
      return { saleId: sale.id, receiptNumber: sale.receiptNumber };
    },
  });
}
