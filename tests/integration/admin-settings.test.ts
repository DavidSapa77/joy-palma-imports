import { randomUUID } from "node:crypto";
import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import { PrismaClient, type Role } from "@prisma/client";
import type { Session } from "next-auth";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { getTestDatabaseUrl } from "./test-env";
import { roleAccess } from "@/lib/permissions";

/**
 * Admin → Categories and Admin → Settings server actions against the test
 * database (session mocked), plus the settings cache: next/cache is replaced
 * by a small tag-aware in-memory cache so invalidation can be observed.
 */

const testUrl = getTestDatabaseUrl();
process.env.DATABASE_URL = testUrl;
const uploads = await mkdtemp(path.join(tmpdir(), "jpi-uploads-"));
process.env.UPLOAD_DIR = uploads;

const mocks = vi.hoisted(() => ({
  session: null as Session | null,
  cache: new Map<string, { value: unknown; tags: string[] }>(),
}));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/auth", () => ({
  auth: vi.fn(async () => mocks.session),
  clientIp: () => "203.0.113.9",
}));
vi.mock("next/headers", () => ({ headers: async () => new Headers() }));
vi.mock("next/cache", () => ({
  unstable_cache:
    <A extends unknown[], R>(
      fn: (...args: A) => Promise<R>,
      keyParts: string[],
      options?: { tags?: string[] },
    ) =>
    async (...args: A): Promise<R> => {
      const key = JSON.stringify([keyParts, args]);
      const hit = mocks.cache.get(key);
      if (hit) return hit.value as R;
      const value = await fn(...args);
      mocks.cache.set(key, { value, tags: options?.tags ?? [] });
      return value;
    },
  revalidateTag: vi.fn((tag: string) => {
    for (const [key, entry] of mocks.cache) if (entry.tags.includes(tag)) mocks.cache.delete(key);
  }),
  revalidatePath: vi.fn(),
}));

const categories = await import("@/server/actions/categories");
const { saveSettingsAction } = await import("@/server/actions/settings");
const { getSettings, getFormatters, loadSettings, SETTINGS_TAG } =
  await import("@/server/queries/settings");
const { listCategories } = await import("@/server/queries/categories");
const { DEFAULT_SETTINGS } = await import("@/lib/validators/settings");
const { revalidateTag, revalidatePath } = await import("next/cache");

let prisma: PrismaClient;
const run = randomUUID().slice(0, 8);
const uniq = (label: string) => `${label} ${run} ${randomUUID().slice(0, 4)}`;

async function makeUser(role: Role) {
  return prisma.user.create({
    data: {
      name: `${role} ${run}`,
      email: `${role.toLowerCase()}-${run}-${randomUUID().slice(0, 6)}@test.local`,
      passwordHash: "x",
      role,
      mustChangePassword: false,
    },
  });
}

async function actAs(role: Role) {
  const user = await makeUser(role);
  mocks.session = {
    expires: new Date(Date.now() + 3_600_000).toISOString(),
    user: {
      id: user.id,
      name: user.name,
      email: user.email,
      ...roleAccess(role),
      mustChangePassword: false,
    },
  };
  return user;
}

const audits = (entityType: string, entityId: string) =>
  prisma.auditLog.findMany({ where: { entityType, entityId }, orderBy: { createdAt: "asc" } });

beforeAll(async () => {
  prisma = new PrismaClient({ datasourceUrl: testUrl });
});

afterAll(async () => {
  await prisma.$disconnect();
  await rm(uploads, { recursive: true, force: true });
});

beforeEach(() => {
  mocks.session = null;
  mocks.cache.clear();
  vi.mocked(revalidateTag).mockClear();
  vi.mocked(revalidatePath).mockClear();
});

// ---------------------------------------------------------------------------
// Categories
// ---------------------------------------------------------------------------

describe("categories", () => {
  it.each(["MANAGER", "SALES", "VIEWER"] as const)("%s can't manage categories", async (role) => {
    await actAs(role);
    const name = uniq("Blocked");
    expect(await categories.createCategoryAction({ name })).toEqual({
      ok: false,
      error: "You don't have permission to do that",
    });
    expect(await prisma.category.findFirst({ where: { name } })).toBeNull();
  });

  it("creates a category with an audit row", async () => {
    const owner = await actAs("OWNER");
    const name = uniq("Kitchen");
    const result = await categories.createCategoryAction({ name: `  ${name}  ` });
    if (!result.ok) throw new Error(result.error);
    expect(result.name).toBe(name);
    expect(revalidatePath).toHaveBeenCalledWith("/admin/categories");
    expect(await audits("Category", result.categoryId)).toMatchObject([
      { action: "CREATE", userId: owner.id, after: { name, isActive: true } },
    ]);
  });

  it("names are unique case-insensitively, on create and rename", async () => {
    await actAs("OWNER");
    const name = uniq("Rice Cookers");
    const first = await categories.createCategoryAction({ name });
    if (!first.ok) throw new Error(first.error);

    for (const clash of [name.toUpperCase(), name.toLowerCase(), ` ${name.replace(" ", "   ")} `]) {
      expect(await categories.createCategoryAction({ name: clash })).toMatchObject({
        ok: false,
        error: "A category with this name already exists",
        fieldErrors: { name: expect.any(String) },
      });
    }

    const other = await categories.createCategoryAction({ name: uniq("Blenders") });
    if (!other.ok) throw new Error(other.error);
    expect(
      await categories.renameCategoryAction({
        categoryId: other.categoryId,
        name: name.toUpperCase(),
      }),
    ).toMatchObject({ ok: false, fieldErrors: { name: expect.any(String) } });

    // Changing only the capitals of its own name is allowed.
    expect(
      await categories.renameCategoryAction({
        categoryId: first.categoryId,
        name: name.toUpperCase(),
      }),
    ).toEqual({ ok: true });
  });

  it("archived categories still block their name", async () => {
    await actAs("OWNER");
    const name = uniq("Old Stock");
    const created = await categories.createCategoryAction({ name });
    if (!created.ok) throw new Error(created.error);
    await categories.archiveCategoryAction({ categoryId: created.categoryId });
    expect(await categories.createCategoryAction({ name: name.toLowerCase() })).toMatchObject({
      ok: false,
    });
  });

  it("the database index enforces it too (race-proof)", async () => {
    const name = uniq("Fans");
    await prisma.category.create({ data: { name } });
    await expect(
      prisma.category.create({ data: { name: name.toUpperCase() } }),
    ).rejects.toMatchObject({ code: "P2002" });
  });

  it("renames with before/after in the audit log", async () => {
    await actAs("OWNER");
    const created = await categories.createCategoryAction({ name: uniq("Phnes") });
    if (!created.ok) throw new Error(created.error);
    const fixed = uniq("Phones");
    expect(
      await categories.renameCategoryAction({ categoryId: created.categoryId, name: fixed }),
    ).toEqual({ ok: true });
    expect((await audits("Category", created.categoryId)).at(-1)).toMatchObject({
      action: "UPDATE",
      before: { name: created.name },
      after: { name: fixed },
    });
  });

  it("archiving keeps the category on its products; counts per category; restore", async () => {
    const owner = await actAs("OWNER");
    const created = await categories.createCategoryAction({ name: uniq("Chairs") });
    if (!created.ok) throw new Error(created.error);
    const categoryId = created.categoryId;
    const product = (archived: boolean) =>
      prisma.product.create({
        data: {
          sku: `T-${randomUUID().slice(0, 10)}`,
          name: "Plastic chair",
          sellingPrice: 12_500,
          categoryId,
          isArchived: archived,
          createdById: owner.id,
        },
      });
    const [p1] = await Promise.all([product(false), product(false), product(true)]);

    let row = (await listCategories()).find((c) => c.id === categoryId);
    expect(row).toMatchObject({ productCount: 2, archivedProductCount: 1, isActive: true });

    expect(await categories.archiveCategoryAction({ categoryId })).toEqual({ ok: true });
    row = (await listCategories()).find((c) => c.id === categoryId);
    expect(row).toMatchObject({ isActive: false, productCount: 2 });
    expect((await prisma.product.findUniqueOrThrow({ where: { id: p1.id } })).categoryId).toBe(
      categoryId,
    );

    expect(await categories.restoreCategoryAction({ categoryId })).toEqual({ ok: true });
    expect((await audits("Category", categoryId)).map((a) => a.action)).toEqual([
      "CREATE",
      "ARCHIVE",
      "RESTORE",
    ]);
  });
});

// ---------------------------------------------------------------------------
// Settings
// ---------------------------------------------------------------------------

const form = (overrides: Record<string, string | File> = {}) => {
  const fd = new FormData();
  const values: Record<string, string | File> = {
    businessName: "Joy Palma Imports Limited",
    logoUrl: "",
    address: "Spintex Road, Accra",
    phone: "+233 24 123 4567",
    email: "shop@joypalma.example",
    timeZone: "Africa/Accra",
    defaultLowStockThreshold: "5",
    importLeadTimeDays: "90",
    receiptFooter: "Thank you!",
    ...overrides,
  };
  for (const [k, v] of Object.entries(values)) fd.set(k, v);
  return fd;
};

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13]);

describe("settings", () => {
  it.each(["MANAGER", "SALES", "VIEWER"] as const)("%s can't change settings", async (role) => {
    await actAs(role);
    const result = await saveSettingsAction(form({ businessName: "Hacked" }));
    expect(result).toEqual({ ok: false, error: "You don't have permission to do that" });
    expect(revalidateTag).not.toHaveBeenCalled();
  });

  it("rejects invalid values with field errors and saves nothing", async () => {
    await actAs("OWNER");
    const before = await prisma.setting.findUnique({ where: { id: 1 } });
    const result = await saveSettingsAction(form({ businessName: "", timeZone: "Nowhere/Land" }));
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(Object.keys(result.fieldErrors ?? {}).sort()).toEqual(["businessName", "timeZone"]);
    expect(await prisma.setting.findUnique({ where: { id: 1 } })).toEqual(before);
  });

  it("saves, audits only changed fields, and invalidates the settings cache", async () => {
    const owner = await actAs("OWNER");
    expect((await saveSettingsAction(form())).ok).toBe(true); // known baseline

    // Cached: a direct database change is not seen until the cache is invalidated.
    mocks.cache.clear();
    expect((await getSettings()).businessName).toBe("Joy Palma Imports Limited");
    await prisma.setting.update({ where: { id: 1 }, data: { phone: "+233 20 000 0000" } });
    expect((await getSettings()).phone).toBe("+233 24 123 4567");

    vi.mocked(revalidateTag).mockClear();
    const result = await saveSettingsAction(
      form({ businessName: "Joy Palma Ghana", phone: "+233 20 000 0000" }),
    );
    expect(result).toMatchObject({ ok: true, changed: ["businessName"] });
    expect(revalidateTag).toHaveBeenCalledWith(SETTINGS_TAG);
    expect(revalidatePath).toHaveBeenCalledWith("/", "layout");

    // Next read is fresh, and the formatters follow.
    const fresh = await getSettings();
    expect(fresh).toMatchObject({ businessName: "Joy Palma Ghana" });
    expect((await getFormatters()).money(125_000)).toBe("₵1,250.00");

    const audit = (await audits("Setting", "1")).at(-1);
    expect(audit).toMatchObject({
      action: "UPDATE",
      userId: owner.id,
      before: { businessName: "Joy Palma Imports Limited" },
      after: { businessName: "Joy Palma Ghana" },
    });
    expect(Object.keys(audit!.after as object)).toEqual(["businessName"]);

    // Saving the same values again changes nothing and writes no audit row.
    const count = (await audits("Setting", "1")).length;
    const again = await saveSettingsAction(
      form({ businessName: "Joy Palma Ghana", phone: "+233 20 000 0000" }),
    );
    expect(again).toMatchObject({ ok: true, changed: [] });
    expect(await audits("Setting", "1")).toHaveLength(count);
  });

  it("the currency is always Ghana cedi: a different currency sent is ignored, the database refuses one", async () => {
    await actAs("OWNER");
    expect((await saveSettingsAction(form())).ok).toBe(true); // known baseline
    const count = (await audits("Setting", "1")).length;

    // Even the Owner can't change it: the fields are ignored, nothing is written.
    const result = await saveSettingsAction(
      form({ currencyCode: "USD", currencySymbol: "$", timeZone: "Africa/Accra" }),
    );
    expect(result).toMatchObject({ ok: true, changed: [] });
    expect(await audits("Setting", "1")).toHaveLength(count);
    expect(
      await prisma.setting.findUniqueOrThrow({
        where: { id: 1 },
        select: { currencyCode: true, currencySymbol: true },
      }),
    ).toEqual({ currencyCode: "GHS", currencySymbol: "₵" });

    // Together with a real change, only the real change is saved.
    const withName = await saveSettingsAction(
      form({ businessName: "Joy Palma Cedi", currencyCode: "EUR", currencySymbol: "€" }),
    );
    expect(withName).toMatchObject({ ok: true, changed: ["businessName"] });
    const audit = (await audits("Setting", "1")).at(-1);
    expect(JSON.stringify(audit!.after)).not.toMatch(/currency|EUR|€/);
    expect((await saveSettingsAction(form())).ok).toBe(true); // back to the baseline

    // Settings never carry a currency; money always formats with ₵.
    mocks.cache.clear();
    expect(await getSettings()).not.toHaveProperty("currencySymbol");
    expect((await getFormatters()).money(125_000)).toBe("₵1,250.00");

    // The database itself refuses any other currency (CHECK setting_currency_ghs).
    await expect(
      prisma.setting.update({ where: { id: 1 }, data: { currencySymbol: "$" } }),
    ).rejects.toThrow();
    await expect(
      prisma.setting.update({ where: { id: 1 }, data: { currencyCode: "USD" } }),
    ).rejects.toThrow();
  });

  it("saves the import lead time (7–365 days), and the database refuses anything else", async () => {
    await actAs("OWNER");
    expect((await saveSettingsAction(form())).ok).toBe(true); // known baseline
    expect(await saveSettingsAction(form({ importLeadTimeDays: "120" }))).toMatchObject({
      ok: true,
      changed: ["importLeadTimeDays"],
    });
    expect((await loadSettings()).importLeadTimeDays).toBe(120);

    const tooShort = await saveSettingsAction(form({ importLeadTimeDays: "3" }));
    expect(tooShort.ok).toBe(false);
    if (!tooShort.ok)
      expect(Object.keys(tooShort.fieldErrors ?? {})).toEqual(["importLeadTimeDays"]);
    await expect(
      prisma.setting.update({ where: { id: 1 }, data: { importLeadTimeDays: 400 } }),
    ).rejects.toThrow();

    expect((await saveSettingsAction(form())).ok).toBe(true); // back to 90
    expect((await loadSettings()).importLeadTimeDays).toBe(90);
  });

  it("falls back to defaults when no settings row exists", async () => {
    const row = await prisma.setting.findUnique({ where: { id: 1 } });
    await prisma.setting.deleteMany({ where: { id: 1 } });
    try {
      expect(await loadSettings()).toEqual(DEFAULT_SETTINGS);
    } finally {
      if (row) await prisma.setting.create({ data: row });
    }
  });

  it("stores an uploaded logo and serves its URL; refuses non-images and big files", async () => {
    await actAs("OWNER");
    const ok = await saveSettingsAction(
      form({ logoFile: new File([PNG], "logo.png", { type: "image/png" }) }),
    );
    if (!ok.ok) throw new Error(ok.error);
    expect(ok.logoUrl).toMatch(/^\/files\/logo\/logo-[a-f0-9]{24}\.png$/);
    expect(await readdir(uploads)).toContain(ok.logoUrl!.split("/").at(-1));
    expect((await prisma.setting.findUniqueOrThrow({ where: { id: 1 } })).logoUrl).toBe(ok.logoUrl);

    // An SVG renamed .png is refused by content, not by name or MIME type.
    const svg = new File(["<svg><script>alert(1)</script></svg>"], "logo.png", {
      type: "image/png",
    });
    expect(await saveSettingsAction(form({ logoFile: svg }))).toMatchObject({
      ok: false,
      fieldErrors: { logoFile: "Upload a PNG, JPEG or WebP image" },
    });
    const big = new File([PNG, new Uint8Array(1024 * 1024)], "big.png", { type: "image/png" });
    expect(await saveSettingsAction(form({ logoFile: big }))).toMatchObject({
      ok: false,
      fieldErrors: { logoFile: "The logo must be 1 MB or smaller" },
    });

    // Invalid other fields: the file isn't stored at all.
    const files = (await readdir(uploads)).length;
    await saveSettingsAction(
      form({ businessName: "", logoFile: new File([PNG], "l.png", { type: "image/png" }) }),
    );
    expect(await readdir(uploads)).toHaveLength(files);

    // Remove logo.
    const removed = await saveSettingsAction(form({ logoUrl: ok.logoUrl!, removeLogo: "on" }));
    expect(removed).toMatchObject({ ok: true, logoUrl: null });
  });
});
