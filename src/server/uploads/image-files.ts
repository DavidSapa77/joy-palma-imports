import "server-only";

import { randomBytes } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";

/**
 * Uploaded images (business logo, product photos), stored on the local disk
 * under public/uploads (gitignored) for now. Production needs real file
 * storage (docs/PLAN.md Phase 11): local disk on Vercel is read-only and not
 * shared between instances.
 *
 * Files are served by route handlers under app/files/ rather than straight
 * from /public, because `next start` only serves public files that existed at
 * build time. File names are random and never reused; replaced images are
 * kept on disk (nothing is hard-deleted).
 */

export const MAX_IMAGE_BYTES = 1024 * 1024; // 1 MB

/** Upload directory; tests point UPLOAD_DIR at a temp folder. */
export function uploadDir(): string {
  return process.env.UPLOAD_DIR ?? path.join(process.cwd(), "public", "uploads");
}

type ImageType = { ext: "png" | "jpg" | "webp"; contentType: string };

/** Identifies PNG, JPEG and WebP by their first bytes (never trust the browser's MIME type). SVG is refused: it can carry scripts. */
export function sniffImage(bytes: Uint8Array): ImageType | null {
  const starts = (sig: number[], offset = 0) => sig.every((b, i) => bytes[offset + i] === b);
  if (starts([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) {
    return { ext: "png", contentType: "image/png" };
  }
  if (starts([0xff, 0xd8, 0xff])) return { ext: "jpg", contentType: "image/jpeg" };
  if (starts([0x52, 0x49, 0x46, 0x46]) && starts([0x57, 0x45, 0x42, 0x50], 8)) {
    return { ext: "webp", contentType: "image/webp" };
  }
  return null;
}

export type ImageUploadError = "TOO_LARGE" | "NOT_AN_IMAGE" | "EMPTY";

/**
 * Checks and stores an uploaded image as `<namePrefix>-<random>.<ext>`; returns
 * the stored file name.
 */
export async function storeImageFile(
  file: File,
  namePrefix: string,
): Promise<{ ok: true; name: string } | { ok: false; error: ImageUploadError }> {
  if (file.size === 0) return { ok: false, error: "EMPTY" };
  if (file.size > MAX_IMAGE_BYTES) return { ok: false, error: "TOO_LARGE" };
  const bytes = new Uint8Array(await file.arrayBuffer());
  const type = sniffImage(bytes);
  if (!type) return { ok: false, error: "NOT_AN_IMAGE" };

  const name = `${namePrefix}-${randomBytes(12).toString("hex")}.${type.ext}`;
  await mkdir(uploadDir(), { recursive: true });
  await writeFile(path.join(uploadDir(), name), bytes);
  return { ok: true, name };
}

/**
 * Reads a stored image by file name; null unless the name matches `pattern`
 * (no path traversal) and the file really is an image.
 */
export async function readImageFile(
  name: string,
  pattern: RegExp,
): Promise<{ bytes: Uint8Array<ArrayBuffer>; contentType: string } | null> {
  if (!pattern.test(name)) return null;
  try {
    const bytes = new Uint8Array(await readFile(path.join(uploadDir(), name)));
    const type = sniffImage(bytes);
    return type ? { bytes, contentType: type.contentType } : null;
  } catch {
    return null;
  }
}
