import "server-only";

import { LOGO_FILE_NAME, LOGO_PATH_PREFIX } from "@/lib/validators/settings";
import {
  MAX_IMAGE_BYTES,
  readImageFile,
  storeImageFile,
  type ImageUploadError,
} from "@/server/uploads/image-files";

/**
 * The business logo, stored with the shared image upload code
 * (server/uploads/image-files.ts) and served publicly by
 * app/files/logo/[name]/route.ts (it shows on the login page and receipts).
 */

export { sniffImage, uploadDir } from "@/server/uploads/image-files";

export const MAX_LOGO_BYTES = MAX_IMAGE_BYTES;

export type LogoUploadError = ImageUploadError;

export const LOGO_UPLOAD_MESSAGES: Record<LogoUploadError, string> = {
  EMPTY: "The chosen file is empty",
  TOO_LARGE: "The logo must be 1 MB or smaller",
  NOT_AN_IMAGE: "Upload a PNG, JPEG or WebP image",
};

/** Checks and stores an uploaded logo; returns its public URL ("/files/logo/logo-….png"). */
export async function storeLogo(
  file: File,
): Promise<{ ok: true; url: string } | { ok: false; error: LogoUploadError }> {
  const stored = await storeImageFile(file, "logo");
  return stored.ok ? { ok: true, url: `${LOGO_PATH_PREFIX}${stored.name}` } : stored;
}

/** Reads a stored logo by file name; null for unknown or malformed names (no path traversal). */
export function readLogo(name: string) {
  return readImageFile(name, LOGO_FILE_NAME);
}
