import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import { PrismaClient, type Role } from "@prisma/client";
import type { Session } from "next-auth";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { getTestDatabaseUrl } from "./test-env";
import { roleAccess } from "@/lib/permissions";

/**
 * Product create / edit / change price / archive (Task 4.2) against the test
 * database: the PRD §4.1 price rules per role and field, enforced on the
 * server; SKU uniqueness; PriceHistory and audit rows; archived products
 * can't be sold.
 */

const testUrl = getTestDatabaseUrl();
process.env.DATABASE_URL = testUrl;

const mocks = vi.hoisted(() => ({ session: null as Session | null }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/auth", () => ({
  auth: vi.fn(async () => mocks.session),
  clientIp: () => "203.0.113.7",
}));
vi.mock("next/headers", () => ({ headers: async () => new Headers() }));
vi.mock("next/cache", () => ({
  unstable_cache:
    <A extends unknown[], R>(fn: (...args: A) => Promise<R>) =>
    (...args: A) =>
      fn(...args),
  revalidateTag: vi.fn(),
  revalidatePath: vi.fn(),
}));

const { ForbiddenError } = await import("@/lib/permissions");
const { productFormSchema } = await import("@/lib/validators/product-form");
const { ActionError } = await import("@/server/action-runner");
const { changeProductPrices, createProductAs, setProductArchived, updateProductAs } =
  await import("@/server/products/manage-products");
const actions = await import("@/server/actions/products");
const { GET: productImage } = await import("@/app/files/products/[name]/route");
const { receiveStock } = await import("@/server/services/stock-in");
const { recordSale } = await import("@/server/services/sales");
const { InventoryError } = await import("@/server/services/errors");

let prisma: PrismaClient;
let uploadDir: string;
const run = randomUUID().slice(0, 8);
const users = {} as Record<Role, string>;
let activeCategory: string;
let archivedCategory: string;

const actor = (role: Role) => ({ id: users[role], ...roleAccess(role), ipAddress: "203.0.113.7" });

type FormText = Partial<Record<keyof typeof productFormSchema.shape, string>>;
let counter = 0;
/** Form text as the browser sends it. */
function rawForm(overrides: FormText = {}) {
  counter += 1;
  return {
    name: `MP ${run} item ${counter}`,
    sku: "",
    suggestedSku: "",
    categoryId: "",
    unit: "PIECE",
    sellingPrice: "",
    costPrice: "",
    lowStockThreshold: "",
    description: "",
    ...overrides,
  };
}

/** Form text parsed by the real schema. */
const form = (overrides: FormText = {}) => productFormSchema.parse(rawForm(overrides));

function formData(fields: Record<string, string>, file?: File) {
  const data = new FormData();
  for (const [key, value] of Object.entries(fields)) data.set(key, value);
  if (file) data.set("imageFile", file);
  return data;
}

function actAs(role: Role) {
  mocks.session = {
    expires: new Date(Date.now() + 3_600_000).toISOString(),
    user: {
      id: users[role],
      name: role,
      email: `${role}@test.local`,
      role,
      permissions: roleAccess(role).permissions,
      mustChangePassword: false,
    },
  };
}

const ownerProduct = (overrides: FormText = {}) =>
  createProductAs(
    prisma,
    actor("OWNER"),
    form({ sellingPrice: "450", costPrice: "300", ...overrides }),
  );

beforeAll(async () => {
  prisma = new PrismaClient({ datasourceUrl: testUrl });
  uploadDir = await mkdtemp(path.join(tmpdir(), "jpi-products-"));
  process.env.UPLOAD_DIR = uploadDir;
  for (const role of ["OWNER", "MANAGER", "SALES", "VIEWER"] as const) {
    users[role] = (
      await prisma.user.create({
        data: {
          name: `${role} ${run}`,
          email: `mp-${role.toLowerCase()}-${run}@test.local`,
          passwordHash: "x",
          role,
          mustChangePassword: false,
        },
      })
    ).id;
  }
  activeCategory = (await prisma.category.create({ data: { name: `MP Active ${run}` } })).id;
  archivedCategory = (
    await prisma.category.create({ data: { name: `MP Old ${run}`, isActive: false } })
  ).id;
});

afterAll(async () => {
  await prisma.$disconnect();
  await rm(uploadDir, { recursive: true, force: true });
});

beforeEach(() => {
  mocks.session = null;
});

describe("create: price rules per role", () => {
  it("Owner: selling price and cost price required, zero stock, audited", async () => {
    await expect(
      createProductAs(prisma, actor("OWNER"), form({ costPrice: "800" })),
    ).rejects.toMatchObject({ code: "PRICE_REQUIRED", field: "sellingPrice" });
    // No ₵0 cost by accident: a blank cost is refused for the Owner too.
    await expect(
      createProductAs(prisma, actor("OWNER"), form({ sellingPrice: "1,250.50" })),
    ).rejects.toMatchObject({ code: "PRICE_REQUIRED", field: "costPrice" });
    const product = await createProductAs(
      prisma,
      actor("OWNER"),
      form({
        sellingPrice: "1,250.50",
        costPrice: "800",
        categoryId: activeCategory,
        lowStockThreshold: "3",
      }),
    );
    expect(product).toMatchObject({
      sellingPrice: 125050,
      costPrice: 80000,
      categoryId: activeCategory,
      lowStockThreshold: 3,
      isArchived: false,
    });
    const stored = await prisma.product.findUniqueOrThrow({ where: { id: product.id } });
    expect(stored.quantityInStock).toBe(0);
    expect(stored.createdById).toBe(users.OWNER);
    const audit = await prisma.auditLog.findFirstOrThrow({
      where: { entityType: "Product", entityId: product.id },
    });
    expect(audit).toMatchObject({ action: "CREATE", userId: users.OWNER });
    expect(audit.after).toMatchObject({ sku: product.sku, sellingPrice: 125050 });
  });

  it("Manager: both selling price and cost price are required", async () => {
    await expect(
      createProductAs(prisma, actor("MANAGER"), form({ sellingPrice: "450" })),
    ).rejects.toMatchObject({ code: "PRICE_REQUIRED", field: "costPrice" });
    await expect(
      createProductAs(prisma, actor("MANAGER"), form({ costPrice: "300" })),
    ).rejects.toMatchObject({ code: "PRICE_REQUIRED", field: "sellingPrice" });
    const product = await createProductAs(
      prisma,
      actor("MANAGER"),
      form({ sellingPrice: "450", costPrice: "300" }),
    );
    expect(product).toMatchObject({ sellingPrice: 45000, costPrice: 30000 });
  });

  it.each(["SALES", "VIEWER"] as const)("%s can't create products", async (role) => {
    await expect(
      createProductAs(prisma, actor(role), form({ sellingPrice: "1", costPrice: "1" })),
    ).rejects.toBeInstanceOf(ForbiddenError);
    actAs(role);
    const result = await actions.createProductAction(
      formData({ name: `MP ${run} sneaky`, unit: "PIECE", sellingPrice: "1", costPrice: "1" }),
    );
    expect(result).toMatchObject({ ok: false, error: "You don't have permission to do that" });
    expect(await prisma.product.count({ where: { name: `MP ${run} sneaky` } })).toBe(0);
  });

  it("a starting quantity is registered with the product: stock-in at cost, ledger, audit", async () => {
    const product = await ownerProduct({ startingQuantity: "12" });
    expect(product.quantityInStock).toBe(12);
    const stored = await prisma.product.findUniqueOrThrow({ where: { id: product.id } });
    expect(stored.quantityInStock).toBe(12);
    const movements = await prisma.stockMovement.findMany({ where: { productId: product.id } });
    expect(movements).toMatchObject([{ type: "STOCK_IN", quantityChange: 12, balanceAfter: 12 }]);
    const stockIn = await prisma.stockIn.findUniqueOrThrow({
      where: { id: movements[0]!.referenceId },
      include: { items: true },
    });
    expect(stockIn).toMatchObject({ supplier: null, note: "Starting quantity", totalCost: 360000 });
    expect(stockIn.items).toMatchObject([{ quantity: 12, unitCost: 30000 }]);
    const audit = await prisma.auditLog.findFirstOrThrow({
      where: { entityType: "Product", entityId: product.id },
    });
    expect(audit.after).toMatchObject({ startingQuantity: 12 });

    // Blank means 0: no stock-in at all.
    const empty = await ownerProduct({ startingQuantity: "" });
    expect(await prisma.stockMovement.count({ where: { productId: empty.id } })).toBe(0);
  });

  it("starting quantity: Manager may, the form refuses negatives and fractions, SALES can't create", async () => {
    const product = await createProductAs(
      prisma,
      actor("MANAGER"),
      form({ sellingPrice: "10", costPrice: "5", startingQuantity: "3" }),
    );
    expect(product.quantityInStock).toBe(3);
    for (const bad of ["-1", "1.5", "abc"]) {
      expect(productFormSchema.safeParse({ ...rawForm(), startingQuantity: bad }).success).toBe(
        false,
      );
    }
    actAs("SALES");
    const result = await actions.createProductAction(
      formData({
        name: `MP ${run} staff stock`,
        unit: "PIECE",
        sellingPrice: "1",
        costPrice: "1",
        startingQuantity: "5",
      }),
    );
    expect(result).toMatchObject({ ok: false, error: "You don't have permission to do that" });
    expect(await prisma.product.count({ where: { name: `MP ${run} staff stock` } })).toBe(0);
  });

  it("only active categories can be chosen", async () => {
    await expect(ownerProduct({ categoryId: archivedCategory })).rejects.toMatchObject({
      code: "CATEGORY_UNAVAILABLE",
      field: "categoryId",
    });
    await expect(ownerProduct({ categoryId: "no-such-category" })).rejects.toBeInstanceOf(
      ActionError,
    );
  });
});

describe("SKU", () => {
  it("is generated when blank or when the suggested one is left untouched", async () => {
    const blank = await ownerProduct();
    expect(blank.sku).toMatch(/^JPI-\d{5}$/);
    // Two forms opened at once both suggest the same number; each save gets its own.
    const next = `JPI-${String(Number(blank.sku.slice(4)) + 1).padStart(5, "0")}`;
    const a = await ownerProduct({ sku: next, suggestedSku: next });
    const b = await ownerProduct({ sku: next, suggestedSku: next });
    expect(a.sku).toBe(next);
    expect(b.sku).not.toBe(next);
    expect(b.sku).toMatch(/^JPI-\d{5}$/);
  });

  it("skips numbers someone already typed in by hand", async () => {
    const counter = await prisma.counter.findUniqueOrThrow({ where: { key: "sku" } });
    const taken = `JPI-${String(counter.value + 1).padStart(5, "0")}`;
    await ownerProduct({ sku: taken });
    const auto = await ownerProduct();
    expect(auto.sku).not.toBe(taken);
  });

  it("must be unique, ignoring case, on create and on edit", async () => {
    const first = await ownerProduct({ sku: `mp-${run}-A` });
    await expect(ownerProduct({ sku: `MP-${run}-a` })).rejects.toMatchObject({
      code: "SKU_TAKEN",
      field: "sku",
    });
    const second = await ownerProduct({ sku: `mp-${run}-B` });
    await expect(
      updateProductAs(
        prisma,
        actor("MANAGER"),
        second.id,
        form({ name: second.name, sku: first.sku.toUpperCase() }),
      ),
    ).rejects.toMatchObject({ code: "SKU_TAKEN" });
    // Keeping its own SKU is fine.
    await expect(
      updateProductAs(
        prisma,
        actor("MANAGER"),
        second.id,
        form({ name: "Renamed", sku: second.sku }),
      ),
    ).resolves.toMatchObject({ changed: ["name"] });
  });

  it("can't be blanked on edit", async () => {
    const product = await ownerProduct();
    await expect(
      updateProductAs(prisma, actor("OWNER"), product.id, form({ sku: "" })),
    ).rejects.toMatchObject({ code: "SKU_REQUIRED", field: "sku" });
  });
});

describe("edit: price rules per role", () => {
  it("Manager may change details but not the cost price", async () => {
    const product = await ownerProduct({ sku: `mp-${run}-edit` });
    const details = {
      name: `MP ${run} renamed`,
      sku: `mp-${run}-edit2`,
      categoryId: activeCategory,
      unit: "CARTON",
      lowStockThreshold: "12",
      description: "Twelve per carton",
    };

    await expect(
      updateProductAs(prisma, actor("MANAGER"), product.id, form({ ...details, costPrice: "250" })),
    ).rejects.toBeInstanceOf(ForbiddenError);
    // Nothing was written by the refused saves.
    expect(await prisma.product.findUniqueOrThrow({ where: { id: product.id } })).toMatchObject({
      name: product.name,
      sellingPrice: 45000,
      costPrice: 30000,
    });

    // Unchanged (read-only) prices sent back are fine; so are blank ones.
    const { changed } = await updateProductAs(
      prisma,
      actor("MANAGER"),
      product.id,
      form({ ...details, sellingPrice: "450.00", costPrice: "300" }),
    );
    expect(changed.sort()).toEqual(
      ["categoryId", "description", "lowStockThreshold", "name", "sku", "unit"].sort(),
    );
    expect(await prisma.product.findUniqueOrThrow({ where: { id: product.id } })).toMatchObject({
      name: details.name,
      sku: details.sku,
      categoryId: activeCategory,
      unit: "CARTON",
      lowStockThreshold: 12,
      description: "Twelve per carton",
      sellingPrice: 45000,
      costPrice: 30000,
    });
    expect(await prisma.priceHistory.count({ where: { productId: product.id } })).toBe(0);
    const audit = await prisma.auditLog.findFirstOrThrow({
      where: { entityId: product.id, action: "UPDATE" },
    });
    expect(audit.before).toMatchObject({ name: product.name, unit: "PIECE" });
    expect(audit.after).toMatchObject({ name: details.name, unit: "CARTON" });
  });

  it("Manager changes the selling price on the form: PriceHistory written (client decision)", async () => {
    const product = await ownerProduct();
    const { changed } = await updateProductAs(
      prisma,
      actor("MANAGER"),
      product.id,
      form({ name: product.name, sku: product.sku, sellingPrice: "480", costPrice: "300" }),
    );
    expect(changed).toContain("sellingPrice");
    expect(
      await prisma.priceHistory.findFirstOrThrow({ where: { productId: product.id } }),
    ).toMatchObject({
      oldSellingPrice: 45000,
      newSellingPrice: 48000,
      changedById: users.MANAGER,
    });
  });

  it("the server refuses a Manager's cost change sent straight to the action", async () => {
    const product = await ownerProduct();
    actAs("MANAGER");
    const result = await actions.updateProductAction(
      formData({
        productId: product.id,
        name: product.name,
        sku: product.sku,
        unit: "PIECE",
        costPrice: "1",
      }),
    );
    expect(result).toMatchObject({ ok: false, error: "You don't have permission to do that" });
    expect((await prisma.product.findUniqueOrThrow({ where: { id: product.id } })).costPrice).toBe(
      30000,
    );
  });

  it("Owner price edits on the form are written to PriceHistory", async () => {
    const product = await ownerProduct();
    await updateProductAs(
      prisma,
      actor("OWNER"),
      product.id,
      form({ name: product.name, sku: product.sku, sellingPrice: "475", costPrice: "310" }),
    );
    const history = await prisma.priceHistory.findMany({ where: { productId: product.id } });
    expect(history).toEqual([
      expect.objectContaining({
        oldSellingPrice: 45000,
        newSellingPrice: 47500,
        oldCostPrice: 30000,
        newCostPrice: 31000,
        changedById: users.OWNER,
      }),
    ]);
  });

  it("a product keeps an archived category, but can't be moved into one", async () => {
    const product = await ownerProduct({ categoryId: activeCategory });
    const other = await ownerProduct();
    await prisma.product.update({
      where: { id: product.id },
      data: { categoryId: archivedCategory },
    });
    await expect(
      updateProductAs(
        prisma,
        actor("MANAGER"),
        product.id,
        form({ name: "Still old category", sku: product.sku, categoryId: archivedCategory }),
      ),
    ).resolves.toMatchObject({ changed: ["name"] });
    await expect(
      updateProductAs(
        prisma,
        actor("MANAGER"),
        other.id,
        form({ name: other.name, sku: other.sku, categoryId: archivedCategory }),
      ),
    ).rejects.toMatchObject({ code: "CATEGORY_UNAVAILABLE" });
  });

  it.each(["SALES", "VIEWER"] as const)("%s can't edit products", async (role) => {
    const product = await ownerProduct();
    await expect(
      updateProductAs(prisma, actor(role), product.id, form({ sku: product.sku })),
    ).rejects.toBeInstanceOf(ForbiddenError);
  });
});

describe("change price (Owner)", () => {
  it("writes PriceHistory and an audit row, with the old prices read from the database", async () => {
    const product = await ownerProduct();
    const history = await changeProductPrices(prisma, actor("OWNER"), {
      productId: product.id,
      sellingPrice: 49900,
      costPrice: 32000,
      note: "New shipment cost more",
    });
    expect(history).toMatchObject({
      oldSellingPrice: 45000,
      newSellingPrice: 49900,
      oldCostPrice: 30000,
      newCostPrice: 32000,
      note: "New shipment cost more",
      changedById: users.OWNER,
    });
    expect(await prisma.product.findUniqueOrThrow({ where: { id: product.id } })).toMatchObject({
      sellingPrice: 49900,
      costPrice: 32000,
    });
    const audit = await prisma.auditLog.findFirstOrThrow({
      where: { entityId: product.id, action: "UPDATE" },
    });
    expect(audit.before).toEqual({ sellingPrice: 45000, costPrice: 30000 });
    expect(audit.after).toMatchObject({ sellingPrice: 49900, costPrice: 32000 });
  });

  it("rejects a save with no change and writes nothing", async () => {
    const product = await ownerProduct();
    await expect(
      changeProductPrices(prisma, actor("OWNER"), {
        productId: product.id,
        sellingPrice: 45000,
        costPrice: 30000,
        note: null,
      }),
    ).rejects.toMatchObject({ code: "NO_CHANGE" });
    expect(await prisma.priceHistory.count({ where: { productId: product.id } })).toBe(0);
  });

  it("Manager changes the selling price with Change price, but not the cost", async () => {
    const product = await ownerProduct();
    await expect(
      changeProductPrices(prisma, actor("MANAGER"), {
        productId: product.id,
        sellingPrice: 45000,
        costPrice: 1,
        note: null,
      }),
    ).rejects.toBeInstanceOf(ForbiddenError);
    const history = await changeProductPrices(prisma, actor("MANAGER"), {
      productId: product.id,
      sellingPrice: 47500,
      costPrice: 30000,
      note: "Market price",
    });
    expect(history).toMatchObject({ oldSellingPrice: 45000, newSellingPrice: 47500 });
    expect(
      await prisma.auditLog.count({
        where: { entityId: product.id, action: "UPDATE", userId: users.MANAGER },
      }),
    ).toBe(1);
  });

  it.each(["SALES", "VIEWER"] as const)("%s can't change prices", async (role) => {
    const product = await ownerProduct();
    await expect(
      changeProductPrices(prisma, actor(role), {
        productId: product.id,
        sellingPrice: 1,
        costPrice: 30000,
        note: null,
      }),
    ).rejects.toBeInstanceOf(ForbiddenError);
    actAs(role);
    expect(
      await actions.changeProductPriceAction({
        productId: product.id,
        sellingPrice: "1",
        costPrice: "300",
      }),
    ).toMatchObject({ ok: false });
    expect(await prisma.priceHistory.count({ where: { productId: product.id } })).toBe(0);
  });

  it("the action validates the amounts", async () => {
    const product = await ownerProduct();
    actAs("OWNER");
    const result = await actions.changeProductPriceAction({
      productId: product.id,
      sellingPrice: "12.345",
      costPrice: "",
    });
    expect(result).toMatchObject({ ok: false });
    if (!result.ok) {
      expect(result.fieldErrors?.sellingPrice).toMatch(/amount like/);
      expect(result.fieldErrors?.costPrice).toBe("Enter the new cost price");
    }
  });
});

describe("archive / restore", () => {
  it("archived products can't be sold but keep their history; restored ones can", async () => {
    const product = await ownerProduct();
    await prisma.$transaction((tx) =>
      receiveStock(tx, {
        items: [{ productId: product.id, quantity: 5, unitCost: 30000 }],
        updateCostPrice: false,
        receivedById: users.OWNER,
      }),
    );
    const sale = await prisma.$transaction((tx) =>
      recordSale(tx, { items: [{ productId: product.id, quantity: 1 }], soldById: users.SALES }),
    );

    expect(await setProductArchived(prisma, actor("MANAGER"), product.id, true)).toBe(true);
    expect(await setProductArchived(prisma, actor("MANAGER"), product.id, true)).toBe(false);
    const sell = () =>
      prisma.$transaction((tx) =>
        recordSale(tx, { items: [{ productId: product.id, quantity: 1 }], soldById: users.SALES }),
      );
    await expect(sell()).rejects.toMatchObject({ code: "PRODUCT_ARCHIVED" });
    await expect(sell()).rejects.toBeInstanceOf(InventoryError);

    // History is kept: the earlier sale and the stock movements are untouched.
    expect(await prisma.saleItem.count({ where: { saleId: sale.id } })).toBe(1);
    expect(await prisma.stockMovement.count({ where: { productId: product.id } })).toBe(2);
    expect(
      await prisma.auditLog.findFirst({ where: { entityId: product.id, action: "ARCHIVE" } }),
    ).toMatchObject({ userId: users.MANAGER });

    expect(await setProductArchived(prisma, actor("OWNER"), product.id, false)).toBe(true);
    await expect(sell()).resolves.toMatchObject({ status: "COMPLETED" });
    expect(
      await prisma.auditLog.count({ where: { entityId: product.id, action: "RESTORE" } }),
    ).toBe(1);
  });

  it.each(["SALES", "VIEWER"] as const)("%s can't archive", async (role) => {
    const product = await ownerProduct();
    await expect(setProductArchived(prisma, actor(role), product.id, true)).rejects.toBeInstanceOf(
      ForbiddenError,
    );
    actAs(role);
    expect(await actions.archiveProductAction({ productId: product.id })).toMatchObject({
      ok: false,
    });
  });
});

describe("image upload", () => {
  const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);

  it("stores a PNG and serves it to signed-in users only", async () => {
    actAs("MANAGER");
    const result = await actions.createProductAction(
      formData(
        {
          name: `MP ${run} with image`,
          unit: "PIECE",
          sellingPrice: "10",
          costPrice: "5",
        },
        new File([png], "photo.png", { type: "image/png" }),
      ),
    );
    expect(result).toMatchObject({ ok: true });
    if (!result.ok) return;
    const { imageUrl } = await prisma.product.findUniqueOrThrow({
      where: { id: result.productId },
    });
    expect(imageUrl).toMatch(/^\/files\/products\/product-[a-f0-9]{24}\.png$/);

    const name = imageUrl!.split("/").at(-1)!;
    const get = () => productImage(new Request("http://x"), { params: Promise.resolve({ name }) });
    actAs("SALES");
    const response = await get();
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("image/png");
    mocks.session = null;
    expect((await get()).status).toBe(401);
  });

  it("refuses files that aren't PNG, JPEG or WebP, or are over 1 MB", async () => {
    actAs("OWNER");
    const fields = { name: `MP ${run} bad image`, unit: "PIECE", sellingPrice: "10" };
    const svg = new File(["<svg><script/></svg>"], "x.png", { type: "image/png" });
    expect(await actions.createProductAction(formData(fields, svg))).toMatchObject({
      ok: false,
      fieldErrors: { imageFile: "Upload a PNG, JPEG or WebP image" },
    });
    const big = new Uint8Array(1024 * 1024 + 1);
    big.set(png);
    expect(
      await actions.createProductAction(formData(fields, new File([big], "big.png"))),
    ).toMatchObject({ ok: false, fieldErrors: { imageFile: "The image must be 1 MB or smaller" } });
    expect(await prisma.product.count({ where: { name: fields.name } })).toBe(0);
  });
});
