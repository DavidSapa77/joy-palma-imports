import { Prisma, type PrismaClient } from "@prisma/client";

import { logAudit } from "@/lib/audit";
import { DEFAULT_TIME_ZONE } from "@/lib/dates";
import { nextSku, type TransactionClient } from "@/lib/counters";
import { type Access, assertCan, ForbiddenError } from "@/lib/permissions";
import { isEditable, productPriceRules, type PriceFieldRule } from "@/lib/product-rules";
import type { ChangePriceData, ProductFormData } from "@/lib/validators/product-form";
import { ActionError } from "@/server/action-runner";
import { InventoryError } from "@/server/services/errors";
import { changePrices, createProduct } from "@/server/services/products";
import { lockProducts } from "@/server/services/stock";
import { receiveStock } from "@/server/services/stock-in";

/**
 * Product create / edit / change price / archive (PLAN 4.2–4.4), each in one
 * transaction with its audit row. Permission rules from PRD §4.1 are enforced
 * here — not only in the UI — with the same rules the form uses
 * (lib/product-rules.ts):
 *
 * - create: product.edit; selling price needs product.price.setInitial, cost
 *   price product.cost.setInitial; both are required.
 * - edit: product.edit; changing the selling price needs
 *   product.price.change (Owner, Manager) and the cost price product.cost.change (Owner).
 *   Price edits go through changePrices, so PriceHistory is written.
 * - change price: product.price.change (+ product.cost.change for the cost).
 * - archive / restore: product.archive.
 *
 * Prices and the "before" values are always read from the database.
 */

/** Who does it: their role and effective permissions (role + overrides). */
export type ProductActor = Access & { id: string; ipAddress?: string | null };

/** What to do with the product image on save. */
export type ImageChange = { kind: "keep" } | { kind: "remove" } | { kind: "set"; url: string };

const AUDIT_SELECT = {
  id: true,
  sku: true,
  name: true,
  description: true,
  categoryId: true,
  unit: true,
  sellingPrice: true,
  costPrice: true,
  lowStockThreshold: true,
  imageUrl: true,
  isArchived: true,
} as const satisfies Prisma.ProductSelect;

type ProductSnapshot = Prisma.ProductGetPayload<{ select: typeof AUDIT_SELECT }>;

const skuTaken = () => new ActionError("SKU_TAKEN", "Another product already uses this SKU", "sku");

async function skuInUse(tx: TransactionClient, sku: string, exceptId?: string) {
  const clash = await tx.product.findFirst({
    where: {
      sku: { equals: sku, mode: "insensitive" },
      ...(exceptId ? { id: { not: exceptId } } : {}),
    },
    select: { id: true },
  });
  return clash !== null;
}

/** The next free JPI-00001… SKU (skips numbers someone already typed in by hand). */
async function allocateSku(tx: TransactionClient): Promise<string> {
  for (let attempt = 0; attempt < 1000; attempt++) {
    const sku = await nextSku(tx);
    if (!(await skuInUse(tx, sku))) return sku;
  }
  throw new Error("Could not allocate a free SKU");
}

/** SKUs are unique case-insensitively ("jpi-1" clashes with "JPI-1"). */
async function assertSkuFree(tx: TransactionClient, sku: string, exceptId?: string) {
  if (await skuInUse(tx, sku, exceptId)) throw skuTaken();
}

async function assertActiveCategory(tx: TransactionClient, categoryId: string) {
  const category = await tx.category.findUnique({
    where: { id: categoryId },
    select: { isActive: true },
  });
  if (!category?.isActive) {
    throw new ActionError(
      "CATEGORY_UNAVAILABLE",
      "Choose one of the active categories",
      "categoryId",
    );
  }
}

/** The unique index on sku turns a lost race into P2002. */
async function mapSkuViolation<T>(work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (error) {
    if (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === "P2002" &&
      String(error.meta?.target ?? "").includes("sku")
    ) {
      throw skuTaken();
    }
    throw error;
  }
}

/** Locks the product row for the rest of the transaction and returns its current values. */
async function lockProduct(tx: TransactionClient, productId: string): Promise<ProductSnapshot> {
  try {
    await lockProducts(tx, [productId]);
  } catch (error) {
    if (error instanceof InventoryError && error.code === "PRODUCT_NOT_FOUND") {
      throw new ActionError("PRODUCT_NOT_FOUND", "That product no longer exists");
    }
    throw error;
  }
  return tx.product.findUniqueOrThrow({ where: { id: productId }, select: AUDIT_SELECT });
}

const PRICE_LABEL = { sellingPrice: "selling price", costPrice: "cost price" } as const;

/** Checks a price field on the create form against the role's rule. */
function createPrice(
  field: "sellingPrice" | "costPrice",
  rule: PriceFieldRule,
  value: number | null,
): number | null {
  if (!isEditable(rule)) {
    if (value !== null) {
      throw new ForbiddenError(
        field === "sellingPrice" ? "product.price.setInitial" : "product.cost.setInitial",
      );
    }
    return null;
  }
  if (rule === "required" && value === null) {
    throw new ActionError("PRICE_REQUIRED", `Enter the ${PRICE_LABEL[field]}`, field);
  }
  return value;
}

function changedFields(before: ProductSnapshot, after: ProductSnapshot) {
  const keys = (Object.keys(AUDIT_SELECT) as (keyof ProductSnapshot)[]).filter(
    (key) => before[key] !== after[key],
  );
  const pick = (snap: ProductSnapshot) => Object.fromEntries(keys.map((k) => [k, snap[k]]));
  return { keys, before: pick(before), after: pick(after) };
}

// ---------------------------------------------------------------------------

/**
 * Creates a product. A starting quantity (needs stock.in) is recorded in the
 * same transaction as the product's first stock-in at its cost price, so the
 * stock ledger stays complete.
 */
export async function createProductAs<T = undefined>(
  db: PrismaClient,
  actor: ProductActor,
  data: ProductFormData,
  imageUrl: string | null = null,
  {
    timeZone = DEFAULT_TIME_ZONE,
    then,
  }: {
    timeZone?: string;
    /** More work in the same transaction (registering a requested item). */
    then?: (
      tx: TransactionClient,
      product: ProductSnapshot & { quantityInStock: number },
    ) => Promise<T>;
  } = {},
) {
  assertCan(actor, "product.edit");
  const startingQuantity = data.startingQuantity ?? 0;
  if (startingQuantity > 0) assertCan(actor, "stock.in");
  const rules = productPriceRules(actor, "create");
  const sellingPrice = createPrice("sellingPrice", rules.sellingPrice, data.sellingPrice);
  const costPrice = createPrice("costPrice", rules.costPrice, data.costPrice);
  if (sellingPrice === null) throw new ForbiddenError("product.price.setInitial");
  if (costPrice === null) throw new ForbiddenError("product.cost.setInitial");

  return mapSkuViolation(() =>
    db.$transaction(async (tx) => {
      if (data.categoryId) await assertActiveCategory(tx, data.categoryId);
      // An untouched suggested SKU is allocated afresh: two people may have opened the form at once.
      const autoSku = data.sku === null || data.sku === data.suggestedSku;
      if (!autoSku) await assertSkuFree(tx, data.sku!);
      const sku = autoSku ? await allocateSku(tx) : data.sku!;

      const created = await createProduct(tx, {
        name: data.name,
        sku,
        description: data.description,
        categoryId: data.categoryId,
        unit: data.unit,
        sellingPrice,
        costPrice,
        lowStockThreshold: data.lowStockThreshold,
        imageUrl,
        createdById: actor.id,
      });
      if (startingQuantity > 0) {
        await receiveStock(tx, {
          items: [{ productId: created.id, quantity: startingQuantity, unitCost: costPrice }],
          updateCostPrice: false,
          receivedById: actor.id,
          note: "Starting quantity",
          timeZone,
        });
      }
      const after = await tx.product.findUniqueOrThrow({
        where: { id: created.id },
        select: AUDIT_SELECT,
      });
      await logAudit(tx, {
        userId: actor.id,
        action: "CREATE",
        entityType: "Product",
        entityId: created.id,
        after: startingQuantity > 0 ? { ...after, startingQuantity } : after,
        ipAddress: actor.ipAddress,
      });
      const product = { ...after, quantityInStock: startingQuantity };
      const extra = then ? await then(tx, product) : (undefined as T);
      return Object.assign(product, { extra });
    }),
  );
}

/**
 * Saves the edit form. A price that differs from the stored one needs the
 * matching change permission (Owner); for everyone else the prices are
 * read-only, and a changed value is refused rather than ignored.
 */
export async function updateProductAs(
  db: PrismaClient,
  actor: ProductActor,
  productId: string,
  data: ProductFormData,
  image: ImageChange = { kind: "keep" },
) {
  assertCan(actor, "product.edit");
  const rules = productPriceRules(actor, "edit");
  if (data.sku === null) throw new ActionError("SKU_REQUIRED", "Enter a SKU", "sku");
  const sku = data.sku;

  return mapSkuViolation(() =>
    db.$transaction(async (tx) => {
      const before = await lockProduct(tx, productId);

      const newSellingPrice =
        data.sellingPrice !== null && data.sellingPrice !== before.sellingPrice
          ? data.sellingPrice
          : undefined;
      const newCostPrice =
        data.costPrice !== null && data.costPrice !== before.costPrice ? data.costPrice : undefined;
      if (newSellingPrice !== undefined && !isEditable(rules.sellingPrice)) {
        throw new ForbiddenError("product.price.change");
      }
      if (newCostPrice !== undefined && !isEditable(rules.costPrice)) {
        throw new ForbiddenError("product.cost.change");
      }

      if (sku !== before.sku) await assertSkuFree(tx, sku, productId);
      // A product may keep an archived category, but can't be moved into one.
      if (data.categoryId && data.categoryId !== before.categoryId) {
        await assertActiveCategory(tx, data.categoryId);
      }

      await tx.product.update({
        where: { id: productId },
        data: {
          name: data.name,
          sku,
          categoryId: data.categoryId,
          unit: data.unit,
          lowStockThreshold: data.lowStockThreshold,
          description: data.description,
          ...(image.kind === "remove" && { imageUrl: null }),
          ...(image.kind === "set" && { imageUrl: image.url }),
        },
      });
      if (newSellingPrice !== undefined || newCostPrice !== undefined) {
        await changePrices(tx, { productId, newSellingPrice, newCostPrice, changedById: actor.id });
      }

      const after = await tx.product.findUniqueOrThrow({
        where: { id: productId },
        select: AUDIT_SELECT,
      });
      const diff = changedFields(before, after);
      if (diff.keys.length > 0) {
        await logAudit(tx, {
          userId: actor.id,
          action: "UPDATE",
          entityType: "Product",
          entityId: productId,
          before: diff.before,
          after: diff.after,
          ipAddress: actor.ipAddress,
        });
      }
      return { product: after, changed: diff.keys };
    }),
  );
}

/** Change price dialog (Owner): writes PriceHistory and an audit row. Refuses a "change" that changes nothing. */
export async function changeProductPrices(
  db: PrismaClient,
  actor: ProductActor,
  input: ChangePriceData,
) {
  assertCan(actor, "product.price.change");
  return db.$transaction(async (tx) => {
    const before = await lockProduct(tx, input.productId);
    if (input.costPrice !== before.costPrice) assertCan(actor, "product.cost.change");

    const history = await changePrices(tx, {
      productId: input.productId,
      newSellingPrice: input.sellingPrice,
      newCostPrice: input.costPrice,
      changedById: actor.id,
      note: input.note,
    });
    if (!history) {
      throw new ActionError(
        "NO_CHANGE",
        "The new prices are the same as the current ones",
        "sellingPrice",
      );
    }
    await logAudit(tx, {
      userId: actor.id,
      action: "UPDATE",
      entityType: "Product",
      entityId: input.productId,
      before: { sellingPrice: before.sellingPrice, costPrice: before.costPrice },
      after: {
        sellingPrice: history.newSellingPrice,
        costPrice: history.newCostPrice,
        note: history.note,
        priceHistoryId: history.id,
      },
      ipAddress: actor.ipAddress,
    });
    return history;
  });
}

/**
 * Archive (hidden from sale screens, history kept) or restore a product.
 * Nothing is ever deleted. Returns false when it was already in that state.
 */
export async function setProductArchived(
  db: PrismaClient,
  actor: ProductActor,
  productId: string,
  archived: boolean,
) {
  assertCan(actor, "product.archive");
  return db.$transaction(async (tx) => {
    const before = await lockProduct(tx, productId);
    if (before.isArchived === archived) return false;
    await tx.product.update({ where: { id: productId }, data: { isArchived: archived } });
    await logAudit(tx, {
      userId: actor.id,
      action: archived ? "ARCHIVE" : "RESTORE",
      entityType: "Product",
      entityId: productId,
      before: { isArchived: before.isArchived },
      after: { isArchived: archived },
      ipAddress: actor.ipAddress,
    });
    return true;
  });
}
