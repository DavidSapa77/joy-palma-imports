import type { PrismaClient } from "@prisma/client";

import type { TransactionClient } from "@/lib/counters";

import { logAudit } from "@/lib/audit";
import { DEFAULT_TIME_ZONE } from "@/lib/dates";
import { type Access, assertCan } from "@/lib/permissions";
import type { RestockData } from "@/lib/validators/restock";
import { ActionError } from "@/server/action-runner";
import { InventoryError } from "@/server/services/errors";
import { changePrices } from "@/server/services/products";
import { lockProducts } from "@/server/services/stock";
import { receiveStock } from "@/server/services/stock-in";

/**
 * Restock one product (Stock page / product page), in one transaction:
 * lock the product → optional selling-price change (PriceHistory + audit) →
 * the existing stock-in service (StockIn record, STOCK_IN movement, quantity)
 * at the product's current cost, no supplier → audit row.
 *
 * Enforced here, whatever the browser sends:
 * - stock.in to restock (Owner, Manager);
 * - a different selling price needs product.price.change (Owner, Manager), like the
 *   Change price dialog — for everyone else the price must stay as it is;
 * - active products only.
 */

export type RestockActor = Access & { id: string; ipAddress?: string | null };

type RestockOptions = { now?: Date; timeZone?: string };

export async function restockAs(
  db: PrismaClient,
  actor: RestockActor,
  data: RestockData,
  options: RestockOptions = {},
) {
  assertCan(actor, "stock.in");
  return db.$transaction((tx) => restockInTransaction(tx, actor, data, options));
}

/**
 * The same, inside a caller's transaction (a request marked "Now in stock").
 * A quantity of 0 records no delivery — only a price change, if any.
 */
export async function restockInTransaction(
  tx: TransactionClient,
  actor: RestockActor,
  data: RestockData,
  { now = new Date(), timeZone = DEFAULT_TIME_ZONE }: RestockOptions = {},
) {
  assertCan(actor, "stock.in");
  let product;
  try {
    product = (await lockProducts(tx, [data.productId])).get(data.productId)!;
  } catch (error) {
    if (error instanceof InventoryError && error.code === "PRODUCT_NOT_FOUND") {
      throw new ActionError("PRODUCT_NOT_FOUND", "That product no longer exists");
    }
    throw error;
  }
  if (product.isArchived) {
    throw new ActionError(
      "PRODUCT_ARCHIVED",
      `"${product.name}" is archived. Restore it before restocking.`,
    );
  }
  const before = { quantityInStock: product.quantityInStock, sellingPrice: product.sellingPrice };

  let priceChange = null;
  if (data.sellingPrice !== product.sellingPrice) {
    assertCan(actor, "product.price.change");
    priceChange = await changePrices(tx, {
      productId: product.id,
      newSellingPrice: data.sellingPrice,
      changedById: actor.id,
      changedAt: now,
      note: data.note ?? "Price changed when restocking",
    });
  }

  if (data.quantity === 0) {
    if (priceChange) {
      await logAudit(tx, {
        userId: actor.id,
        action: "UPDATE",
        entityType: "Product",
        entityId: product.id,
        before: { sellingPrice: before.sellingPrice },
        after: {
          sellingPrice: priceChange.newSellingPrice,
          note: priceChange.note,
          priceHistoryId: priceChange.id,
        },
        ipAddress: actor.ipAddress,
      });
    }
    return {
      stockIn: null,
      product: {
        id: product.id,
        name: product.name,
        quantityInStock: before.quantityInStock,
        sellingPrice: data.sellingPrice,
      },
      priceChanged: priceChange !== null,
    };
  }

  const stockIn = await receiveStock(tx, {
    items: [{ productId: product.id, quantity: data.quantity, unitCost: product.costPrice }],
    updateCostPrice: false,
    receivedById: actor.id,
    receivedAt: now,
    note: data.note,
    timeZone,
  });
  const quantityInStock = before.quantityInStock + data.quantity;

  await logAudit(tx, {
    userId: actor.id,
    action: "CREATE",
    entityType: "StockIn",
    entityId: stockIn.id,
    after: {
      reference: stockIn.reference,
      receivedAt: stockIn.receivedAt.toISOString(),
      restock: true,
      productName: product.name,
      note: stockIn.note,
      totalCost: stockIn.totalCost,
      lines: [
        {
          productId: product.id,
          quantity: data.quantity,
          unitCost: product.costPrice,
          lineCost: data.quantity * product.costPrice,
        },
      ],
    },
    ipAddress: actor.ipAddress,
  });
  if (priceChange) {
    await logAudit(tx, {
      userId: actor.id,
      action: "UPDATE",
      entityType: "Product",
      entityId: product.id,
      before: { sellingPrice: before.sellingPrice },
      after: {
        sellingPrice: priceChange.newSellingPrice,
        note: priceChange.note,
        priceHistoryId: priceChange.id,
        stockInReference: stockIn.reference,
      },
      ipAddress: actor.ipAddress,
    });
  }

  return {
    stockIn,
    product: {
      id: product.id,
      name: product.name,
      quantityInStock,
      sellingPrice: data.sellingPrice,
    },
    priceChanged: priceChange !== null,
  };
}
