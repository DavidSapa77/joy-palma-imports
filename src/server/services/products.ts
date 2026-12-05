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
  lowStockThreshold?: number | null;
  imageUrl?: string | null;
  createdById: string;
};

/**
 * Creates a product with zero stock. Stock arrives only through a stock-in.
 * There is no cost price (client decision, Dec 2026): the column is kept and
 * written as 0.
 */
export async function createProduct(tx: TransactionClient, input: CreateProductInput) {
  assertPesewas(input.sellingPrice, "Selling price");
  const sku = input.sku?.trim() || (await nextSku(tx));
  return tx.product.create({
    data: {
      sku,
      name: input.name.trim(),
      description: input.description ?? null,
      categoryId: input.categoryId ?? null,
      unit: input.unit ?? "PIECE",
      sellingPrice: input.sellingPrice,
      costPrice: 0,
      lowStockThreshold: input.lowStockThreshold ?? null,
      imageUrl: input.imageUrl ?? null,
      createdById: input.createdById,
    },
  });
}

export type ChangePricesInput = {
  productId: string;
  /** Pesewas. */
  newSellingPrice: number;
  changedById: string;
  note?: string | null;
  changedAt?: Date;
};

/**
 * DATABASE_MODEL §6.5: locks the product, writes one PriceHistory row with
 * the old and new selling price, then updates the product. The old price is
 * always read from the locked row, never from the caller. Permissions are
 * checked by the caller; returns null and writes nothing when the price
 * doesn't actually change. (The unused cost columns are copied unchanged.)
 */
export async function changePrices(tx: TransactionClient, input: ChangePricesInput) {
  assertPesewas(input.newSellingPrice, "Selling price");
  const product = (await lockProducts(tx, [input.productId])).get(input.productId)!;
  const newSellingPrice = input.newSellingPrice;
  if (newSellingPrice === product.sellingPrice) return null;

  const history = await tx.priceHistory.create({
    data: {
      productId: product.id,
      oldSellingPrice: product.sellingPrice,
      newSellingPrice,
      oldCostPrice: product.costPrice,
      newCostPrice: product.costPrice,
      changedById: input.changedById,
      changedAt: input.changedAt ?? new Date(),
      note: input.note ?? null,
    },
  });
  await tx.product.update({ where: { id: product.id }, data: { sellingPrice: newSellingPrice } });
  product.sellingPrice = newSellingPrice;
  return history;
}

/** Same as changePrices (kept for the seed data). Null when the price is unchanged. */
export const changeSellingPrice = changePrices;
