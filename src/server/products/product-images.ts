import "server-only";

import { PRODUCT_IMAGE_FILE_NAME, PRODUCT_IMAGE_PATH_PREFIX } from "@/lib/validators/product-form";
import { readImageFile, storeImageFile, type ImageUploadError } from "@/server/uploads/image-files";

/**
 * Product photos: the same local upload code as the business logo (PNG, JPEG
 * or WebP, at most 1 MB, checked by content), served to signed-in users by
 * app/files/products/[name]/route.ts.
 */

export const PRODUCT_IMAGE_MESSAGES: Record<ImageUploadError, string> = {
  EMPTY: "The chosen file is empty",
  TOO_LARGE: "The image must be 1 MB or smaller",
  NOT_AN_IMAGE: "Upload a PNG, JPEG or WebP image",
};

/** Checks and stores an uploaded product image; returns its URL ("/files/products/product-….jpg"). */
export async function storeProductImage(
  file: File,
): Promise<{ ok: true; url: string } | { ok: false; error: ImageUploadError }> {
  const stored = await storeImageFile(file, "product");
  return stored.ok ? { ok: true, url: `${PRODUCT_IMAGE_PATH_PREFIX}${stored.name}` } : stored;
}

export function readProductImage(name: string) {
  return readImageFile(name, PRODUCT_IMAGE_FILE_NAME);
}
