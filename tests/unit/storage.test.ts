import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * File storage drivers (Task 11.1): local disk in development, a private
 * Vercel Blob store in production. The Blob SDK is replaced by an in-memory
 * fake, so this checks what we ask of it (private access, no overwrite, our
 * own names) without a Vercel account.
 */

vi.mock("server-only", () => ({}));

const blob = vi.hoisted(() => {
  class BlobNotFoundError extends Error {}
  const files = new Map<string, { bytes: Uint8Array<ArrayBuffer>; contentType: string }>();
  return {
    files,
    BlobNotFoundError,
    put: vi.fn(async (pathname: string, body: Buffer, options: { contentType: string }) => {
      files.set(pathname, { bytes: new Uint8Array(body), contentType: options.contentType });
      return { pathname, url: `https://store.private.blob.vercel-storage.com/${pathname}` };
    }),
    get: vi.fn(async (pathname: string) => {
      const file = files.get(pathname);
      if (!file) return null;
      return {
        statusCode: 200 as const,
        stream: new Response(file.bytes).body!,
        headers: new Headers(),
        blob: { size: file.bytes.length, contentType: file.contentType },
      };
    }),
  };
});
vi.mock("@vercel/blob", () => ({
  put: blob.put,
  get: blob.get,
  BlobNotFoundError: blob.BlobNotFoundError,
}));

const { BLOB_FOLDER, fileStore, STORAGE_NOT_CONFIGURED, storageDriver } =
  await import("@/server/uploads/storage");
const { readImageFile, storeImageFile } = await import("@/server/uploads/image-files");

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);
const NAME = /^product-[a-f0-9]{24}\.png$/;
const pngFile = (bytes: Uint8Array<ArrayBuffer> = PNG) =>
  new File([bytes], "photo.png", { type: "image/png" });

let dir: string;
beforeAll(async () => {
  dir = await mkdtemp(path.join(tmpdir(), "jpi-storage-"));
});
afterAll(async () => {
  vi.unstubAllEnvs();
  await rm(dir, { recursive: true, force: true });
});
beforeEach(() => {
  vi.unstubAllEnvs();
  blob.files.clear();
  blob.put.mockClear();
  blob.get.mockClear();
});

describe("storageDriver", () => {
  it("uses the local disk unless a Blob store is configured", () => {
    expect(storageDriver({})).toBe("local");
    expect(storageDriver({ BLOB_READ_WRITE_TOKEN: "  " })).toBe("local");
    expect(storageDriver({ BLOB_READ_WRITE_TOKEN: "vercel_blob_rw_x" })).toBe("vercel-blob");
    // Connected on Vercel without a token: the store id + Vercel's own OIDC token.
    expect(storageDriver({ VERCEL: "1", BLOB_STORE_ID: "store_x" })).toBe("vercel-blob");
    expect(storageDriver({ BLOB_STORE_ID: "store_x" })).toBe("local");
  });

  it("refuses the local disk on Vercel (read-only, not shared)", () => {
    expect(() => fileStore({ VERCEL: "1" })).toThrow(STORAGE_NOT_CONFIGURED);
    expect(fileStore({ UPLOAD_DIR: dir }).driver).toBe("local");
  });
});

describe("local driver", () => {
  it("stores and reads back, with the same checks as before", async () => {
    vi.stubEnv("UPLOAD_DIR", dir);
    const stored = await storeImageFile(pngFile(), "product");
    if (!stored.ok) throw new Error(stored.error);
    expect(stored.name).toMatch(NAME);
    expect(new Uint8Array(await readFile(path.join(dir, stored.name)))).toEqual(PNG);
    expect(await readImageFile(stored.name, NAME)).toEqual({
      bytes: PNG,
      contentType: "image/png",
    });
    expect(await readImageFile("product-000000000000000000000000.png", NAME)).toBeNull();
    expect(blob.put).not.toHaveBeenCalled();
  });
});

describe("Vercel Blob driver", () => {
  beforeEach(() => {
    vi.stubEnv("BLOB_READ_WRITE_TOKEN", "vercel_blob_rw_test");
    vi.stubEnv("UPLOAD_DIR", path.join(dir, "must-not-be-used"));
  });

  it("stores in the private store under our random name, never overwriting", async () => {
    const stored = await storeImageFile(pngFile(), "product");
    if (!stored.ok) throw new Error(stored.error);
    expect(stored.name).toMatch(NAME);
    expect(blob.put).toHaveBeenCalledTimes(1);
    const [pathname, , options] = blob.put.mock.calls[0]!;
    expect(pathname).toBe(`${BLOB_FOLDER}${stored.name}`);
    expect(options).toMatchObject({
      access: "private",
      contentType: "image/png",
      addRandomSuffix: false,
      allowOverwrite: false,
      token: "vercel_blob_rw_test",
    });
  });

  it("reads back through the store and sniffs the bytes again", async () => {
    const stored = await storeImageFile(pngFile(), "product");
    if (!stored.ok) throw new Error(stored.error);
    expect(await readImageFile(stored.name, NAME)).toEqual({
      bytes: PNG,
      contentType: "image/png",
    });
    expect(blob.get).toHaveBeenCalledWith(`${BLOB_FOLDER}${stored.name}`, {
      access: "private",
      token: "vercel_blob_rw_test",
    });

    // Missing file, or something that isn't an image after all → null (404).
    expect(await readImageFile("product-000000000000000000000000.png", NAME)).toBeNull();
    blob.files.set(`${BLOB_FOLDER}product-111111111111111111111111.png`, {
      bytes: new TextEncoder().encode("<svg onload=alert(1)>"),
      contentType: "image/png",
    });
    expect(await readImageFile("product-111111111111111111111111.png", NAME)).toBeNull();
    blob.get.mockRejectedValueOnce(new blob.BlobNotFoundError("gone"));
    expect(await readImageFile(stored.name, NAME)).toBeNull();
  });

  it("never asks the store for a name that fails the pattern (no path tricks)", async () => {
    expect(await readImageFile("../uploads/product-x.png", NAME)).toBeNull();
    expect(blob.get).not.toHaveBeenCalled();
  });

  it("keeps the size and content checks before anything is uploaded", async () => {
    expect(await storeImageFile(pngFile(new Uint8Array()), "product")).toEqual({
      ok: false,
      error: "EMPTY",
    });
    const huge = new Uint8Array(1024 * 1024 + 1);
    huge.set(PNG);
    expect(await storeImageFile(pngFile(huge), "product")).toEqual({
      ok: false,
      error: "TOO_LARGE",
    });
    expect(await storeImageFile(pngFile(new TextEncoder().encode("<svg/>")), "product")).toEqual({
      ok: false,
      error: "NOT_AN_IMAGE",
    });
    expect(blob.put).not.toHaveBeenCalled();
  });
});
