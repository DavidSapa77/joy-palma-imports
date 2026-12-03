import type { PrismaClient } from "@prisma/client";

import { logAudit } from "@/lib/audit";
import { type Access, assertCan } from "@/lib/permissions";
import { computeAdjustment } from "@/lib/stock-adjustment-rules";
import type { AdjustStockData } from "@/lib/validators/stock-adjustment";
import { ActionError } from "@/server/action-runner";
import { InventoryError } from "@/server/services/errors";
import { adjustStock, lockProducts } from "@/server/services/stock";

/**
 * Manual stock adjustment (UI spec §4.11, DATABASE_MODEL §6.4) in one
 * transaction: stock.adjust → lock the product → work out the change from the
 * *locked* stock (so "set counted quantity" is right even if the page was
 * stale) → refuse 0 and anything below zero → adjustStock (StockAdjustment +
 * StockMovement) → audit row.
 */

/** Who does it: their role and effective permissions (role + overrides). */
export type AdjustActor = Access & { id: string; ipAddress?: string | null };

export async function adjustStockAs(
  db: PrismaClient,
  actor: AdjustActor,
  data: AdjustStockData,
  { now = new Date() }: { now?: Date } = {},
) {
  assertCan(actor, "stock.adjust");

  return db.$transaction(async (tx) => {
    let product;
    try {
      product = (await lockProducts(tx, [data.productId])).get(data.productId)!;
    } catch (error) {
      if (error instanceof InventoryError && error.code === "PRODUCT_NOT_FOUND") {
        throw new ActionError("PRODUCT_NOT_FOUND", "That product no longer exists", "productId");
      }
      throw error;
    }

    const result = computeAdjustment(data.mode, data.quantity, product.quantityInStock);
    if (!result.ok) throw new ActionError(result.code, result.message, "quantity");
    const before = product.quantityInStock;

    const adjustment = await adjustStock(tx, {
      productId: product.id,
      quantityChange: result.change,
      reason: data.reason,
      note: data.note,
      adjustedById: actor.id,
      adjustedAt: now,
    });

    await logAudit(tx, {
      userId: actor.id,
      action: "CREATE",
      entityType: "StockAdjustment",
      entityId: adjustment.id,
      before: { productId: product.id, quantityInStock: before },
      after: {
        productId: product.id,
        productName: product.name,
        quantityInStock: result.newQuantity,
        quantityChange: result.change,
        mode: data.mode,
        enteredQuantity: data.quantity,
        reason: data.reason,
        note: adjustment.note,
      },
      ipAddress: actor.ipAddress,
    });

    return { adjustment, before, after: result.newQuantity, productName: product.name };
  });
}
