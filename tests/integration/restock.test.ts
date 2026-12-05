import { randomUUID } from "node:crypto";

import { PrismaClient, type Role } from "@prisma/client";
import type { Session } from "next-auth";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { formatDecimal } from "@/lib/money";
import { roleAccess } from "@/lib/permissions";
import type { RestockValues } from "@/lib/validators/restock";

import { getTestDatabaseUrl } from "./test-env";

/**
 * Stock page (client decision, Dec 2026): the "needs restock" list, Restock
 * (quantity + optional price change) and the stock ledger, against the test
 * database.
 */

const testUrl = getTestDatabaseUrl();
process.env.DATABASE_URL = testUrl;

const mocks = vi.hoisted(() => ({ session: null as Session | null }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/auth", () => ({
  auth: vi.fn(async () => mocks.session),
  clientIp: () => "203.0.113.11",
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
const { restockSchema } = await import("@/lib/validators/restock");
const { restockAs } = await import("@/server/stock/restock");
const { restockAction } = await import("@/server/actions/stock");
const { countNeedingRestock, getRestockList, listAllStock } =
  await import("@/server/queries/stock");
const { adjustStock, findStockMismatches, rebuildStock } = await import("@/server/services/stock");
const { receiveStock } = await import("@/server/services/stock-in");
const { recordSale, voidSale } = await import("@/server/services/sales");
const { InventoryError } = await import("@/server/services/errors");

let prisma: PrismaClient;
const run = randomUUID().slice(0, 8);
const users = {} as Record<Role, string>;

const actor = (role: Role) => ({ id: users[role], ...roleAccess(role), ipAddress: "203.0.113.11" });

function actAs(role: Role) {
  mocks.session = {
    expires: new Date(Date.now() + 3_600_000).toISOString(),
    user: {
      id: users[role],
      name: role,
      email: `${role}@t.local`,
      role,
      permissions: roleAccess(role).permissions,
      mustChangePassword: false,
    },
  };
}

/** Dialog text as the browser sends it. */
const values = (
  productId: string,
  {
    quantity = "1",
    price = 2_000,
    note = "",
  }: { quantity?: string; price?: number; note?: string } = {},
): RestockValues => ({ productId, quantity, sellingPrice: formatDecimal(price), note });
const restock = (productId: string, options?: Parameters<typeof values>[1]) =>
  restockSchema.parse(values(productId, options));

let counter = 0;
/** A product priced ₵20 (cost ₵12) with `stock` units received through a real stock-in. */
async function product(stock = 0, lowStockThreshold: number | null = null, name?: string) {
  counter += 1;
  const created = await prisma.product.create({
    data: {
      name: name ?? `RST ${run} item ${counter}`,
      sku: `RST-${run}-${counter}`,
      sellingPrice: 2_000,
      costPrice: 1_200,
      lowStockThreshold,
      createdById: users.OWNER,
    },
  });
  if (stock > 0) {
    await prisma.$transaction((tx) =>
      receiveStock(tx, {
        items: [{ productId: created.id, quantity: stock, unitCost: 1_200 }],
        updateCostPrice: false,
        receivedById: users.OWNER,
      }),
    );
  }
  return created;
}

const stockOf = async (id: string) =>
  (await prisma.product.findUniqueOrThrow({ where: { id } })).quantityInStock;
const ledgerSum = async (id: string) =>
  (
    await prisma.stockMovement.aggregate({
      where: { productId: id },
      _sum: { quantityChange: true },
    })
  )._sum.quantityChange ?? 0;

beforeAll(async () => {
  prisma = new PrismaClient({ datasourceUrl: testUrl });
  for (const role of ["OWNER", "MANAGER", "SALES", "VIEWER"] as const) {
    users[role] = (
      await prisma.user.create({
        data: {
          name: `${role} ${run}`,
          email: `rst-${role.toLowerCase()}-${run}@test.local`,
          passwordHash: "x",
          role,
          mustChangePassword: false,
        },
      })
    ).id;
  }
});

afterAll(async () => {
  await prisma.$disconnect();
});

beforeEach(() => {
  mocks.session = null;
});

describe("needs-restock list", () => {
  it("lists out-of-stock and low products (own threshold, else the default), out-of-stock first", async () => {
    // A default far above any other test data would flood the list; use the product's own thresholds.
    const ctx = { ...roleAccess("MANAGER"), defaultLowStockThreshold: 4 };
    const out = await product(0, null, `RST ${run} zz out`);
    const lowOwn = await product(8, 10, `RST ${run} low own`);
    const lowDefault = await product(4, null, `RST ${run} low default`);
    const fine = await product(5, null, `RST ${run} fine`);
    const offAlert = await product(1, 0, `RST ${run} threshold 0`);
    const archived = await product(0, null, `RST ${run} archived`);
    await prisma.product.update({ where: { id: archived.id }, data: { isArchived: true } });

    const mine = (await getRestockList(ctx)).filter((r) => r.name.includes(run));
    expect(mine.map((r) => [r.id, r.stockStatus])).toEqual([
      [out.id, "OUT"],
      [lowDefault.id, "LOW"],
      [lowOwn.id, "LOW"],
    ]);
    const ids = mine.map((r) => r.id);
    for (const p of [fine, offAlert, archived]) expect(ids).not.toContain(p.id);
    expect(mine[0]).toMatchObject({ quantityInStock: 0, sellingPrice: 2_000, sku: out.sku });

    // The menu badge counts the same products.
    expect(await countNeedingRestock(ctx)).toBe((await getRestockList(ctx)).length);
  });

  it("All products lists every active product, with search", async () => {
    const p = await product(50, null, `RST ${run} plenty`);
    const ctx = { ...roleAccess("OWNER"), defaultLowStockThreshold: 4 };
    const result = await listAllStock(ctx, { q: `RST ${run} plenty` });
    expect(result.rows).toMatchObject([{ id: p.id, quantityInStock: 50, stockStatus: "IN_STOCK" }]);
  });

  it.each(["SALES", "VIEWER"] as const)("%s can't read the Stock page lists", async (role) => {
    const ctx = { ...roleAccess(role), defaultLowStockThreshold: 4 };
    await expect(getRestockList(ctx)).rejects.toBeInstanceOf(ForbiddenError);
    await expect(listAllStock(ctx)).rejects.toBeInstanceOf(ForbiddenError);
    expect(await countNeedingRestock(ctx)).toBe(0);
  });
});

describe("restock", () => {
  it("adds the quantity: stock-in at cost (no supplier), STOCK_IN movement, audit row", async () => {
    const p = await product(2);
    const { product: after, priceChanged } = await restockAs(
      prisma,
      actor("MANAGER"),
      restock(p.id, { quantity: "10", note: "December shipment" }),
    );
    expect(after.quantityInStock).toBe(12);
    expect(priceChanged).toBe(false);
    expect(await stockOf(p.id)).toBe(12);
    expect(await ledgerSum(p.id)).toBe(12);
    const movement = await prisma.stockMovement.findFirstOrThrow({
      where: { productId: p.id, quantityChange: 10 },
    });
    const stockIn = await prisma.stockIn.findUniqueOrThrow({
      where: { id: movement.referenceId },
      include: { items: true },
    });
    expect(stockIn).toMatchObject({
      supplier: null,
      note: "December shipment",
      totalCost: 12_000,
      receivedById: users.MANAGER,
    });
    expect(stockIn.items).toMatchObject([{ productId: p.id, quantity: 10, unitCost: 1_200 }]);
    const audit = await prisma.auditLog.findFirstOrThrow({
      where: { entityType: "StockIn", entityId: stockIn.id },
    });
    expect(audit).toMatchObject({ action: "CREATE", userId: users.MANAGER });
    expect(audit.after).toMatchObject({ restock: true, reference: stockIn.reference });
    // Unchanged price: no price history.
    expect(await prisma.priceHistory.count({ where: { productId: p.id } })).toBe(0);
    expect((await prisma.product.findUniqueOrThrow({ where: { id: p.id } })).costPrice).toBe(1_200);
  });

  it("Owner may change the selling price: price history and a Product audit row", async () => {
    const p = await product(1);
    const { priceChanged } = await restockAs(
      prisma,
      actor("OWNER"),
      restock(p.id, { quantity: "4", price: 2_550 }),
    );
    expect(priceChanged).toBe(true);
    const stored = await prisma.product.findUniqueOrThrow({ where: { id: p.id } });
    expect(stored).toMatchObject({ quantityInStock: 5, sellingPrice: 2_550, costPrice: 1_200 });
    expect(
      await prisma.priceHistory.findFirstOrThrow({ where: { productId: p.id } }),
    ).toMatchObject({
      oldSellingPrice: 2_000,
      newSellingPrice: 2_550,
      oldCostPrice: 1_200,
      newCostPrice: 1_200,
    });
    const audit = await prisma.auditLog.findFirstOrThrow({
      where: { entityType: "Product", entityId: p.id, action: "UPDATE" },
    });
    expect(audit.before).toEqual({ sellingPrice: 2_000 });
    expect(audit.after).toMatchObject({ sellingPrice: 2_550 });
  });

  it("Manager may change the price too; without product.price.change nothing is written", async () => {
    const m = await product(1);
    const { priceChanged } = await restockAs(
      prisma,
      actor("MANAGER"),
      restock(m.id, { quantity: "2", price: 2_100 }),
    );
    expect(priceChanged).toBe(true);
    expect((await prisma.product.findUniqueOrThrow({ where: { id: m.id } })).sellingPrice).toBe(
      2_100,
    );

    // Someone given stock.in only (e.g. a Sales Staff member covering for the manager).
    const p = await product(1);
    const stockOnly = {
      ...actor("SALES"),
      permissions: [...actor("SALES").permissions, "stock.in" as const],
    };
    await expect(
      restockAs(prisma, stockOnly, restock(p.id, { quantity: "4", price: 2_550 })),
    ).rejects.toBeInstanceOf(ForbiddenError);
    expect(await stockOf(p.id)).toBe(1);
    expect(await prisma.priceHistory.count({ where: { productId: p.id } })).toBe(0);
  });

  it("refuses archived and unknown products", async () => {
    const p = await product(1);
    await prisma.product.update({ where: { id: p.id }, data: { isArchived: true } });
    await expect(restockAs(prisma, actor("OWNER"), restock(p.id))).rejects.toMatchObject({
      code: "PRODUCT_ARCHIVED",
    });
    await expect(
      restockAs(prisma, actor("OWNER"), restock(`missing-${run}`)),
    ).rejects.toMatchObject({ code: "PRODUCT_NOT_FOUND" });
  });

  it("the dialog needs a whole quantity above 0 and a price", () => {
    for (const quantity of ["", "0", "-2", "1.5", "x", "1000001"]) {
      expect(restockSchema.safeParse(values("p1", { quantity })).success).toBe(false);
    }
    expect(restockSchema.safeParse({ ...values("p1"), sellingPrice: "" }).success).toBe(false);
    expect(restockSchema.parse(values("p1", { quantity: " 7 ", note: "  " }))).toMatchObject({
      quantity: 7,
      sellingPrice: 2_000,
      note: null,
    });
  });
});

describe("restock: roles on the server", () => {
  it("Manager restocks through the action", async () => {
    const p = await product(0);
    actAs("MANAGER");
    const result = await restockAction(values(p.id, { quantity: "6" }));
    expect(result).toMatchObject({ ok: true, quantityInStock: 6, priceChanged: false });
    expect(await stockOf(p.id)).toBe(6);
  });

  it.each(["SALES", "VIEWER"] as const)("%s can't restock, whatever they send", async (role) => {
    const p = await product(0);
    actAs(role);
    expect(await restockAction(values(p.id, { quantity: "6" }))).toMatchObject({
      ok: false,
      error: "You don't have permission to do that",
    });
    await expect(restockAs(prisma, actor(role), restock(p.id))).rejects.toBeInstanceOf(
      ForbiddenError,
    );
    expect(await stockOf(p.id)).toBe(0);
  });

  it("signed-out users are refused; bad input comes back per field", async () => {
    const p = await product(0);
    expect((await restockAction(values(p.id))).ok).toBe(false);
    actAs("OWNER");
    const result = await restockAction(values(p.id, { quantity: "0" }));
    expect(result.ok).toBe(false);
    expect(!result.ok && result.fieldErrors?.quantity).toBeTruthy();
  });
});

describe("ledger and rebuildStock", () => {
  it("after stock-ins, sales, voids and adjustments, every product's ledger equals its stock", async () => {
    const a = await product(0);
    const b = await product(0);
    await prisma.$transaction(async (tx) => {
      await receiveStock(tx, {
        items: [
          { productId: a.id, quantity: 30, unitCost: 1_000 },
          { productId: b.id, quantity: 12, unitCost: 500 },
        ],
        updateCostPrice: false,
        receivedById: users.OWNER,
      });
    });
    const sale1 = await prisma.$transaction((tx) =>
      recordSale(tx, {
        items: [
          { productId: a.id, quantity: 4 },
          { productId: b.id, quantity: 2 },
        ],
        soldById: users.SALES,
      }),
    );
    await prisma.$transaction((tx) =>
      recordSale(tx, { items: [{ productId: a.id, quantity: 6 }], soldById: users.SALES }),
    );
    await prisma.$transaction((tx) =>
      voidSale(tx, { saleId: sale1.id, reason: "Wrong item", voidedById: users.MANAGER }),
    );
    // Older adjustments stay in the ledger (the page is gone, the service and rows remain).
    await prisma.$transaction((tx) =>
      adjustStock(tx, {
        productId: a.id,
        quantityChange: -1,
        reason: "DAMAGED",
        adjustedById: users.OWNER,
      }),
    );
    await restockAs(prisma, actor("MANAGER"), restock(b.id, { quantity: "5", price: 2_000 }));

    // a: 30 − 4 − 6 + 4 (void) − 1 = 23; b: 12 − 2 + 2 (void) + 5 = 17.
    expect(await stockOf(a.id)).toBe(23);
    expect(await stockOf(b.id)).toBe(17);
    for (const id of [a.id, b.id]) expect(await ledgerSum(id)).toBe(await stockOf(id));
    expect(await findStockMismatches(prisma)).toEqual([]);

    const types = (await prisma.stockMovement.findMany({ where: { productId: a.id } })).map(
      (m) => m.type,
    );
    expect(new Set(types)).toEqual(new Set(["STOCK_IN", "SALE", "SALE_VOID", "ADJUSTMENT"]));
  });

  it("rebuildStock repairs a corrupted cache from the ledger and is a no-op when healthy", async () => {
    const p = await product(7);
    expect(await prisma.$transaction((tx) => rebuildStock(tx, p.id))).toEqual({
      productId: p.id,
      before: 7,
      ledgerTotal: 7,
      corrected: false,
    });
    // Simulate a bad write that bypassed the ledger.
    await prisma.product.update({ where: { id: p.id }, data: { quantityInStock: 99 } });
    expect((await findStockMismatches(prisma)).map((m) => m.productId)).toContain(p.id);

    const movementsBefore = await prisma.stockMovement.count({ where: { productId: p.id } });
    expect(await prisma.$transaction((tx) => rebuildStock(tx, p.id))).toMatchObject({
      before: 99,
      ledgerTotal: 7,
      corrected: true,
    });
    expect(await stockOf(p.id)).toBe(7);
    // Repairs the cache only; the ledger is untouched.
    expect(await prisma.stockMovement.count({ where: { productId: p.id } })).toBe(movementsBefore);
    expect(await findStockMismatches(prisma)).toEqual([]);
  });

  it("rebuildStock refuses unknown products", async () => {
    await expect(
      prisma.$transaction((tx) => rebuildStock(tx, `missing-${run}`)),
    ).rejects.toBeInstanceOf(InventoryError);
  });
});
