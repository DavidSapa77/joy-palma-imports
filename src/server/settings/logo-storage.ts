import "server-only";

import { randomBytes } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";

import { LOGO_FILE_NAME, LOGO_PATH_PREFIX } from "@/lib/validators/settings";

/**
 * Logo files, stored on the local disk under public/uploads (gitignored) for
 * now. Production needs real file storage (docs/PLAN.md Phase 11): local disk
 * on Vercel is read-only and not shared between instances.
 *
 * Files are served by app/files/logo/[name]/route.ts rather than straight
 * from /public, because `next start` only serves public files that existed at
 * build time.
 */

export const MAX_LOGO_BYTES = 1024 * 1024; // 1 MB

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

export type LogoUploadError = "TOO_LARGE" | "NOT_AN_IMAGE" | "EMPTY";

export const LOGO_UPLOAD_MESSAGES: Record<LogoUploadError, string> = {
  EMPTY: "The chosen file is empty",
  TOO_LARGE: "The logo must be 1 MB or smaller",
  NOT_AN_IMAGE: "Upload a PNG, JPEG or WebP image",
};

/** Checks and stores an uploaded logo; returns its public URL ("/files/logo/logo-….png"). */
export async function storeLogo(
  file: File,
): Promise<{ ok: true; url: string } | { ok: false; error: LogoUploadError }> {
  if (file.size === 0) return { ok: false, error: "EMPTY" };
  if (file.size > MAX_LOGO_BYTES) return { ok: false, error: "TOO_LARGE" };
  const bytes = new Uint8Array(await file.arrayBuffer());
  const type = sniffImage(bytes);
  if (!type) return { ok: false, error: "NOT_AN_IMAGE" };

  const name = `logo-${randomBytes(12).toString("hex")}.${type.ext}`;
  await mkdir(uploadDir(), { recursive: true });
  await writeFile(path.join(uploadDir(), name), bytes);
  return { ok: true, url: `${LOGO_PATH_PREFIX}${name}` };
}

/** Reads a stored logo by file name; null for unknown or malformed names (no path traversal). */
export async function readLogo(
  name: string,
): Promise<{ bytes: Uint8Array<ArrayBuffer>; contentType: string } | null> {
  if (!LOGO_FILE_NAME.test(name)) return null;
  try {
    const bytes = new Uint8Array(await readFile(path.join(uploadDir(), name)));
    const type = sniffImage(bytes);
    return type ? { bytes, contentType: type.contentType } : null;
  } catch {
    return null;
  }
}
