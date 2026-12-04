import { randomUUID } from "node:crypto";

import { PrismaClient, type Role } from "@prisma/client";
import type { Session } from "next-auth";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import type { AdjustStockValues } from "@/lib/validators/stock-adjustment";

import { TEST_TIME_ZONE, pinTestTimeZone } from "./business-zone";
import { getTestDatabaseUrl } from "./test-env";
import { roleAccess } from "@/lib/permissions";

/**
 * Stock adjustments, the movement ledger and rebuildStock (Task 5.2,
 * DATABASE_MODEL §6.4) against the test database.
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
const { businessToday } = await import("@/lib/stock-in-rules");
const { adjustStockSchema } = await import("@/lib/validators/stock-adjustment");
const { adjustStockAs } = await import("@/server/stock/adjust-stock");
const { adjustStockAction } = await import("@/server/actions/stock-adjustment");
const { listAdjustments, listMovements } = await import("@/server/queries/stock-ledger");
const { adjustStock, findStockMismatches, rebuildStock } = await import("@/server/services/stock");
const { receiveStock } = await import("@/server/services/stock-in");
const { recordSale, voidSale } = await import("@/server/services/sales");
const { InventoryError } = await import("@/server/services/errors");

let prisma: PrismaClient;
const run = randomUUID().slice(0, 8);
const users = {} as Record<Role, string>;
// A zone where it's midday now, so "today" can't change during the run.
const TZ = TEST_TIME_ZONE;
pinTestTimeZone(testUrl);
const today = () => businessToday(new Date(), TZ);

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

type Form = Omit<AdjustStockValues, "productId" | "note"> & { note?: string };
const values = (productId: string, form: Form): AdjustStockValues => ({
  productId,
  note: "",
  ...form,
});
const parse = (productId: string, form: Form) => adjustStockSchema.parse(values(productId, form));

let counter = 0;
/** A product with `stock` units received through a real stock-in. */
async function product(stock = 0) {
  counter += 1;
  const created = await prisma.product.create({
    data: {
      name: `ADJ ${run} item ${counter}`,
      sku: `ADJ-${run}-${counter}`,
      sellingPrice: 2_000,
      costPrice: 1_200,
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
  const url = new URL(testUrl);
  url.searchParams.set("connection_limit", "10"); // room for the concurrency tests
  prisma = new PrismaClient({ datasourceUrl: url.toString() });
  for (const role of ["OWNER", "MANAGER", "SALES", "VIEWER"] as const) {
    users[role] = (
      await prisma.user.create({
        data: {
          name: `${role} ${run}`,
          email: `adj-${role.toLowerCase()}-${run}@test.local`,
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

describe("adjust stock", () => {
  it("removes damaged stock: adjustment, ADJUSTMENT movement and audit row", async () => {
    const p = await product(10);
    const { adjustment, before, after } = await adjustStockAs(
      prisma,
      actor("OWNER"),
      parse(p.id, { mode: "remove", quantity: "2", reason: "DAMAGED", note: " Dropped " }),
    );
    expect({ before, after }).toEqual({ before: 10, after: 8 });
    expect(adjustment).toMatchObject({
      quantityChange: -2,
      reason: "DAMAGED",
      note: "Dropped",
      adjustedById: users.OWNER,
    });
    expect(await stockOf(p.id)).toBe(8);
    const movement = await prisma.stockMovement.findFirstOrThrow({
      where: { referenceId: adjustment.id },
    });
    expect(movement).toMatchObject({ type: "ADJUSTMENT", quantityChange: -2, balanceAfter: 8 });
    const audit = await prisma.auditLog.findFirstOrThrow({
      where: { entityType: "StockAdjustment", entityId: adjustment.id },
    });
    expect(audit).toMatchObject({ action: "CREATE", userId: users.OWNER });
    expect(audit.before).toMatchObject({ quantityInStock: 10 });
    expect(audit.after).toMatchObject({
      quantityInStock: 8,
      quantityChange: -2,
      reason: "DAMAGED",
    });
  });

  it("refuses a result below zero and writes nothing", async () => {
    const p = await product(3);
    await expect(
      adjustStockAs(
        prisma,
        actor("OWNER"),
        parse(p.id, { mode: "remove", quantity: "4", reason: "LOST" }),
      ),
    ).rejects.toMatchObject({ code: "BELOW_ZERO", field: "quantity" });
    await expect(
      adjustStockAs(
        prisma,
        actor("OWNER"),
        parse(p.id, { mode: "count", quantity: "0", reason: "RECOUNT" }),
      ),
    ).resolves.toMatchObject({ after: 0 }); // counting to exactly 0 is fine
    expect(await prisma.stockAdjustment.count({ where: { productId: p.id } })).toBe(1);
    expect(await stockOf(p.id)).toBe(0);
  });

  it("refuses a change of 0", async () => {
    const p = await product(5);
    for (const form of [
      { mode: "remove", quantity: "0", reason: "DAMAGED" },
      { mode: "add", quantity: "0", reason: "RETURNED_BY_CUSTOMER" },
      { mode: "count", quantity: "5", reason: "RECOUNT" },
    ] satisfies Form[]) {
      await expect(
        adjustStockAs(prisma, actor("MANAGER"), parse(p.id, form)),
      ).rejects.toMatchObject({
        code: "NO_CHANGE",
      });
    }
    expect(await prisma.stockAdjustment.count({ where: { productId: p.id } })).toBe(0);
  });

  it("set counted quantity works from the locked stock, not what the page showed", async () => {
    const p = await product(20);
    // The page showed 20; meanwhile a sale of 3 went through.
    await prisma.$transaction((tx) =>
      recordSale(tx, { items: [{ productId: p.id, quantity: 3 }], soldById: users.SALES }),
    );
    const { adjustment, before, after } = await adjustStockAs(
      prisma,
      actor("MANAGER"),
      parse(p.id, { mode: "count", quantity: "15", reason: "RECOUNT" }),
    );
    expect({ before, after, change: adjustment.quantityChange }).toEqual({
      before: 17,
      after: 15,
      change: -2,
    });
    expect(await stockOf(p.id)).toBe(15);
  });

  it('"Other" needs a note: in the form, and in the service', async () => {
    const p = await product(5);
    expect(
      adjustStockSchema.safeParse(values(p.id, { mode: "remove", quantity: "1", reason: "OTHER" }))
        .success,
    ).toBe(false);
    await expect(
      prisma.$transaction((tx) =>
        adjustStock(tx, {
          productId: p.id,
          quantityChange: -1,
          reason: "OTHER",
          adjustedById: users.OWNER,
        }),
      ),
    ).rejects.toMatchObject({ code: "NOTE_REQUIRED" });
    await adjustStockAs(
      prisma,
      actor("OWNER"),
      parse(p.id, { mode: "remove", quantity: "1", reason: "OTHER", note: "Sample for a client" }),
    );
    expect(await stockOf(p.id)).toBe(4);
  });

  it("unknown products are refused", async () => {
    await expect(
      adjustStockAs(
        prisma,
        actor("OWNER"),
        parse(`missing-${run}`, { mode: "add", quantity: "1", reason: "RECOUNT" }),
      ),
    ).rejects.toMatchObject({ code: "PRODUCT_NOT_FOUND" });
  });
});

describe("roles", () => {
  it("Manager adjusts through the action", async () => {
    const p = await product(6);
    actAs("MANAGER");
    const result = await adjustStockAction(
      values(p.id, { mode: "add", quantity: "2", reason: "RETURNED_BY_CUSTOMER" }),
    );
    expect(result).toMatchObject({ ok: true, before: 6, after: 8, change: 2 });
    expect(await stockOf(p.id)).toBe(8);
  });

  it.each(["SALES", "VIEWER"] as const)(
    "%s is refused on the server and nothing changes",
    async (role) => {
      const p = await product(6);
      await expect(
        adjustStockAs(
          prisma,
          actor(role),
          parse(p.id, { mode: "remove", quantity: "1", reason: "THEFT" }),
        ),
      ).rejects.toBeInstanceOf(ForbiddenError);
      actAs(role);
      const result = await adjustStockAction(
        values(p.id, { mode: "remove", quantity: "1", reason: "THEFT" }),
      );
      expect(result).toEqual({ ok: false, error: "You don't have permission to do that" });
      expect(await stockOf(p.id)).toBe(6);
      expect(await prisma.stockAdjustment.count({ where: { productId: p.id } })).toBe(0);
    },
  );

  it("the action reports invalid input and server-side rule failures", async () => {
    const p = await product(1);
    actAs("OWNER");
    expect(
      await adjustStockAction(values(p.id, { mode: "remove", quantity: "x", reason: "LOST" })),
    ).toMatchObject({
      ok: false,
      error: "Check the highlighted fields",
    });
    expect(
      await adjustStockAction(values(p.id, { mode: "remove", quantity: "2", reason: "LOST" })),
    ).toEqual({
      ok: false,
      error: "Can't remove 2: only 1 in stock",
      fieldErrors: { quantity: "Can't remove 2: only 1 in stock" },
    });
  });
});

describe("concurrency", () => {
  it("parallel removals on one product never go below zero; ledger stays consistent", async () => {
    const p = await product(5);
    const results = await Promise.allSettled(
      Array.from({ length: 5 }, () =>
        adjustStockAs(
          prisma,
          actor("OWNER"),
          parse(p.id, { mode: "remove", quantity: "2", reason: "DAMAGED" }),
        ),
      ),
    );
    const ok = results.filter((r) => r.status === "fulfilled");
    const refused = results.filter((r) => r.status === "rejected");
    expect(ok).toHaveLength(2); // 5 → 3 → 1
    expect(refused).toHaveLength(3);
    for (const r of refused) {
      expect((r as PromiseRejectedResult).reason).toMatchObject({ code: "BELOW_ZERO" });
    }
    expect(await stockOf(p.id)).toBe(1);
    expect(await ledgerSum(p.id)).toBe(1);
    const balances = (
      await prisma.stockMovement.findMany({
        where: { productId: p.id, type: "ADJUSTMENT" },
        orderBy: { balanceAfter: "desc" },
      })
    ).map((m) => m.balanceAfter);
    expect(balances).toEqual([3, 1]);
  });

  it("parallel counts and additions serialise on the row lock", async () => {
    const p = await product(10);
    await Promise.all([
      adjustStockAs(
        prisma,
        actor("OWNER"),
        parse(p.id, { mode: "add", quantity: "4", reason: "RETURNED_BY_CUSTOMER" }),
      ),
      adjustStockAs(
        prisma,
        actor("MANAGER"),
        parse(p.id, { mode: "remove", quantity: "3", reason: "EXPIRED" }),
      ),
      adjustStockAs(
        prisma,
        actor("OWNER"),
        parse(p.id, { mode: "add", quantity: "1", reason: "RECOUNT" }),
      ),
    ]);
    expect(await stockOf(p.id)).toBe(12);
    expect(await ledgerSum(p.id)).toBe(12);
  });
});

describe("stock history lists check permissions themselves (Task 10.2)", () => {
  it("refuse Sales Staff even if called without the page guard", async () => {
    const ctx = { ...roleAccess("SALES"), timeZone: TZ, today: today() };
    const params = { from: "", to: "", q: "", productId: "", page: 1 };
    await expect(listAdjustments({ ...params, id: "", reason: "" }, ctx)).rejects.toBeInstanceOf(
      ForbiddenError,
    );
    await expect(listMovements({ ...params, type: "" }, ctx)).rejects.toBeInstanceOf(
      ForbiddenError,
    );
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
    await adjustStockAs(
      prisma,
      actor("OWNER"),
      parse(a.id, { mode: "remove", quantity: "1", reason: "DAMAGED" }),
    );
    await adjustStockAs(
      prisma,
      actor("MANAGER"),
      parse(b.id, { mode: "count", quantity: "9", reason: "RECOUNT" }),
    );

    // a: 30 − 4 − 6 + 4 (void) − 1 = 23; b: 12 − 2 + 2 (void) → counted 9.
    expect(await stockOf(a.id)).toBe(23);
    expect(await stockOf(b.id)).toBe(9);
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

describe("lists", () => {
  it("adjustments filter by reason, product text and id", async () => {
    const p = await product(9);
    const { adjustment } = await adjustStockAs(
      prisma,
      actor("OWNER"),
      parse(p.id, { mode: "remove", quantity: "1", reason: "THEFT", note: "Shop front" }),
    );
    const ctx = { ...roleAccess("VIEWER"), timeZone: TZ, today: today() }; // stock.view, read-only
    const base = {
      from: today(),
      to: today(),
      q: "",
      productId: "",
      reason: "" as const,
      id: "",
      page: 1,
    };

    const byReason = await listAdjustments({ ...base, reason: "THEFT", q: p.sku }, ctx);
    expect(byReason.rows).toEqual([
      expect.objectContaining({
        id: adjustment.id,
        productName: p.name,
        quantityChange: -1,
        reason: "THEFT",
        note: "Shop front",
        adjustedByName: `OWNER ${run}`,
      }),
    ]);
    expect((await listAdjustments({ ...base, reason: "LOST", q: p.sku }, ctx)).total).toBe(0);
    expect(
      (await listAdjustments({ ...base, from: "", to: "", id: adjustment.id }, ctx)).rows,
    ).toHaveLength(1);
    expect(
      (await listAdjustments({ ...base, from: "2001-01-01", to: "2001-01-31", q: p.sku }, ctx))
        .total,
    ).toBe(0);
  });

  it("movements: product and type filters, references to the stock-in and adjustment", async () => {
    const p = await product(4);
    const { adjustment } = await adjustStockAs(
      prisma,
      actor("OWNER"),
      parse(p.id, { mode: "remove", quantity: "1", reason: "EXPIRED" }),
    );
    const ctx = { ...roleAccess("VIEWER"), timeZone: TZ, today: today() }; // stock.view, read-only
    const base = { from: "", to: "", q: "", productId: p.id, type: "" as const, page: 1 };

    const all = await listMovements(base, ctx);
    expect(all.rows.map((r) => [r.type, r.quantityChange, r.balanceAfter])).toEqual([
      ["ADJUSTMENT", -1, 3],
      ["STOCK_IN", 4, 4],
    ]);
    expect(all.rows[0]!.reference).toEqual({
      kind: "adjustment",
      id: adjustment.id,
      label: "Expired",
    });
    expect(all.rows[1]!.reference).toMatchObject({
      kind: "stockIn",
      label: expect.stringMatching(/^SI-/),
    });

    const onlyIns = await listMovements({ ...base, type: "STOCK_IN" }, ctx);
    expect(onlyIns.rows.map((r) => r.type)).toEqual(["STOCK_IN"]);
  });
});
