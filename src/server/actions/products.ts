"use server";

import { revalidatePath } from "next/cache";

import { prisma } from "@/lib/db";
import {
  changePriceSchema,
  productFormSchema,
  productIdSchema,
  updateProductSchema,
  type ChangePriceInput,
  type ProductIdInput,
} from "@/lib/validators/product-form";
import { ActionError, runAction } from "@/server/action-runner";
import {
  changeProductPrices,
  createProductAs,
  setProductArchived,
  updateProductAs,
  type ImageChange,
} from "@/server/products/manage-products";
import { PRODUCT_IMAGE_MESSAGES, storeProductImage } from "@/server/products/product-images";
import { getSettings } from "@/server/queries/settings";

/**
 * Product server actions (UI spec §4.8–4.9) through the shared runner:
 * requirePermission → Zod → transaction + audit (server/products/manage-products.ts)
 * → revalidatePath. The role-dependent price rules are enforced in
 * manage-products.ts, whatever the browser sends.
 */

const TEXT_FIELDS = [
  "productId",
  "name",
  "sku",
  "suggestedSku",
  "categoryId",
  "unit",
  "sellingPrice",
  "costPrice",
  "lowStockThreshold",
  "startingQuantity",
  "description",
  "removeImage",
] as const;

function textFields(formData: FormData): Record<string, string> {
  return Object.fromEntries(
    TEXT_FIELDS.flatMap((key) => {
      const value = formData.get(key);
      return typeof value === "string" ? [[key, value]] : [];
    }),
  );
}

function withEmptyDefaults(fields: Record<string, string>) {
  return {
    name: "",
    sku: "",
    suggestedSku: "",
    categoryId: "",
    unit: "",
    sellingPrice: "",
    costPrice: "",
    lowStockThreshold: "",
    startingQuantity: "",
    description: "",
    ...fields,
  };
}

/** Stores the uploaded image, if any (only after the text fields were valid). */
async function uploadedImage(formData: FormData): Promise<string | null> {
  const file = formData.get("imageFile");
  if (!(file instanceof File) || file.size === 0) return null;
  const stored = await storeProductImage(file);
  if (!stored.ok) {
    throw new ActionError("BAD_IMAGE", PRODUCT_IMAGE_MESSAGES[stored.error], "imageFile");
  }
  return stored.url;
}

/** Everything: product changes also move the "Stock" menu badge (low / out of stock). */
function revalidateProducts() {
  revalidatePath("/", "layout");
}

export async function createProductAction(formData: FormData) {
  return runAction({
    permission: "product.edit",
    schema: productFormSchema,
    input: withEmptyDefaults(textFields(formData)),
    revalidate: revalidateProducts,
    body: async (actor, data) => {
      const imageUrl = await uploadedImage(formData);
      const { timeZone } = await getSettings();
      const product = await createProductAs(prisma, actor, data, imageUrl, { timeZone });
      return { productId: product.id, sku: product.sku, name: product.name };
    },
  });
}

export async function updateProductAction(formData: FormData) {
  return runAction({
    permission: "product.edit",
    schema: updateProductSchema,
    input: withEmptyDefaults(textFields(formData)),
    revalidate: revalidateProducts,
    body: async (actor, data) => {
      const url = data.removeImage ? null : await uploadedImage(formData);
      const image: ImageChange = data.removeImage
        ? { kind: "remove" }
        : url
          ? { kind: "set", url }
          : { kind: "keep" };
      const { product, changed } = await updateProductAs(
        prisma,
        actor,
        data.productId,
        data,
        image,
      );
      return { productId: product.id, changed };
    },
  });
}

export async function changeProductPriceAction(input: ChangePriceInput) {
  return runAction({
    permission: "product.price.change",
    schema: changePriceSchema,
    input,
    revalidate: revalidateProducts,
    body: async (actor, data) => {
      const history = await changeProductPrices(prisma, actor, data);
      return { sellingPrice: history.newSellingPrice, costPrice: history.newCostPrice };
    },
  });
}

export async function archiveProductAction(input: ProductIdInput) {
  return runAction({
    permission: "product.archive",
    schema: productIdSchema,
    input,
    revalidate: revalidateProducts,
    body: async (actor, { productId }) => ({
      changed: await setProductArchived(prisma, actor, productId, true),
    }),
  });
}

export async function restoreProductAction(input: ProductIdInput) {
  return runAction({
    permission: "product.archive",
    schema: productIdSchema,
    input,
    revalidate: revalidateProducts,
    body: async (actor, { productId }) => ({
      changed: await setProductArchived(prisma, actor, productId, false),
    }),
  });
}
