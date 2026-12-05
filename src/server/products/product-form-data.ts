import "server-only";

import { ActionError } from "@/server/action-runner";
import { PRODUCT_IMAGE_MESSAGES, storeProductImage } from "@/server/products/product-images";

/**
 * Reading the product form's FormData (product create / edit, and registering
 * a requested item from the Requests page).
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

export function textFields(formData: FormData): Record<string, string> {
  return Object.fromEntries(
    TEXT_FIELDS.flatMap((key) => {
      const value = formData.get(key);
      return typeof value === "string" ? [[key, value]] : [];
    }),
  );
}

export function withEmptyDefaults(fields: Record<string, string>) {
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
export async function uploadedImage(formData: FormData): Promise<string | null> {
  const file = formData.get("imageFile");
  if (!(file instanceof File) || file.size === 0) return null;
  const stored = await storeProductImage(file);
  if (!stored.ok) {
    throw new ActionError("BAD_IMAGE", PRODUCT_IMAGE_MESSAGES[stored.error], "imageFile");
  }
  return stored.url;
}
