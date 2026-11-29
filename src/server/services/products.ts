import type { UnitOfMeasure } from "@prisma/client";

import { nextSku, type TransactionClient } from "@/lib/counters";

import { InventoryError } from "./errors";
import { lockProducts } from "./stock";

function assertPesewas(value: number, label: string): void {
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new InventoryError("INVALID_AMOUNT", `${label} must be a whole number of pesewas ≥ 0`);
  }
}

export type CreateProductInput = {
  name: string;
  /** Leave empty to auto-generate JPI-00001… */
  sku?: string | null;
  description?: string | null;
  categoryId?: string | null;
  unit?: UnitOfMeasure;
  sellingPrice: number;
  costPrice?: number;
  lowStockThreshold?: number | null;
  imageUrl?: string | null;
  createdById: string;
};

/** Creates a product with zero stock. Stock arrives only through a stock-in. */
export async function createProduct(tx: TransactionClient, input: CreateProductInput) {
  assertPesewas(input.sellingPrice, "Selling price");
  assertPesewas(input.costPrice ?? 0, "Cost price");
  const sku = input.sku?.trim() || (await nextSku(tx));
  return tx.product.create({
    data: {
      sku,
      name: input.name.trim(),
      description: input.description ?? null,
      categoryId: input.categoryId ?? null,
      unit: input.unit ?? "PIECE",
      sellingPrice: input.sellingPrice,
      costPrice: input.costPrice ?? 0,
      lowStockThreshold: input.lowStockThreshold ?? null,
      imageUrl: input.imageUrl ?? null,
      createdById: input.createdById,
    },
  });
}

export type ChangePricesInput = {
  productId: string;
  /** Pesewas; omit to keep the current selling price. */
  newSellingPrice?: number;
  /** Pesewas; omit to keep the current cost price. */
  newCostPrice?: number;
  changedById: string;
  note?: string | null;
  changedAt?: Date;
};

/**
 * DATABASE_MODEL §6.5: locks the product, writes one PriceHistory row with
 * the old and new selling and cost prices, then updates the product. The old
 * prices are always read from the locked row, never from the caller.
 * Permissions are checked by the caller (Owner only); returns null and writes
 * nothing when neither price actually changes.
 */
export async function changePrices(tx: TransactionClient, input: ChangePricesInput) {
  if (input.newSellingPrice !== undefined) assertPesewas(input.newSellingPrice, "Selling price");
  if (input.newCostPrice !== undefined) assertPesewas(input.newCostPrice, "Cost price");
  const product = (await lockProducts(tx, [input.productId])).get(input.productId)!;
  const newSellingPrice = input.newSellingPrice ?? product.sellingPrice;
  const newCostPrice = input.newCostPrice ?? product.costPrice;
  if (newSellingPrice === product.sellingPrice && newCostPrice === product.costPrice) return null;

  const history = await tx.priceHistory.create({
    data: {
      productId: product.id,
      oldSellingPrice: product.sellingPrice,
      newSellingPrice,
      oldCostPrice: product.costPrice,
      newCostPrice,
      changedById: input.changedById,
      changedAt: input.changedAt ?? new Date(),
      note: input.note ?? null,
    },
  });
  await tx.product.update({
    where: { id: product.id },
    data: { sellingPrice: newSellingPrice, costPrice: newCostPrice },
  });
  product.sellingPrice = newSellingPrice;
  product.costPrice = newCostPrice;
  return history;
}

export type ChangeSellingPriceInput = Omit<ChangePricesInput, "newCostPrice"> & {
  newSellingPrice: number;
};

/** Selling price only (seed data); the cost stays as it is. Null when the price is unchanged. */
export function changeSellingPrice(tx: TransactionClient, input: ChangeSellingPriceInput) {
  return changePrices(tx, input);
}
