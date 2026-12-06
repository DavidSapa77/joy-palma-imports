import { randomUUID } from "node:crypto";

import { PrismaClient, type Role } from "@prisma/client";
import type { Session } from "next-auth";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { TEST_TIME_ZONE, pinTestTimeZone } from "./business-zone";
import { getTestDatabaseUrl } from "./test-env";
import { roleAccess } from "@/lib/permissions";

/**
 * createSale (Task 6.1, DATABASE_MODEL §6.1) against the test database:
 * totals, price from the database (never the browser), no cost, discount and
 * back-dating by role, per-line stock errors, merged lines, the audit row,
 * and two concurrent sales of the last unit.
 */

const testUrl = getTestDatabaseUrl();
process.env.DATABASE_URL = testUrl;

const mocks = vi.hoisted(() => ({ session: null as Session | null }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/auth", () => ({
  auth: vi.fn(async () => mocks.session),
  clientIp: () => "203.0.113.9",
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
const { businessDateTimeLocal } = await import("@/lib/sale-rules");
const { createSaleSchema } = await import("@/lib/validators/sale");
const { ActionError } = await import("@/server/action-runner");
const { createSaleAs } = await import("@/server/sales/create-sale");
const { createSaleAction } = await import("@/server/actions/sales");
const { findStockMismatches } = await import("@/server/services/stock");

let prisma: PrismaClient;
const run = randomUUID().slice(0, 8);
const users = {} as Record<Role, string>;
// Pinned-clock tests below spell out UTC times, so they keep Accra (UTC+0).
const ACCRA = "Africa/Accra";
// Real-clock tests: a zone where it's midday now (no midnight during the run).
const TZ = TEST_TIME_ZONE;
pinTestTimeZone(testUrl);

const actor = (role: Role) => ({ id: users[role], ...roleAccess(role), ipAddress: "203.0.113.9" });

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

let counter = 0;
/** A product with `stock` units received through a real STOCK_IN movement. */
async function product({ price = 4_500, stock = 10, archived = false } = {}) {
  counter += 1;
  const p = await prisma.product.create({
    data: {
      name: `SL ${run} item ${counter}`,
      sku: `SL-${run}-${counter}`,
      sellingPrice: price,
      quantityInStock: stock,
      isArchived: archived,
      createdById: users.OWNER,
    },
  });
  if (stock > 0) {
    await prisma.stockMovement.create({
      data: {
        productId: p.id,
        type: "STOCK_IN",
        quantityChange: stock,
        balanceAfter: stock,
        referenceId: `seed-${run}-${counter}`,
        userId: users.OWNER,
        occurredAt: new Date(),
      },
    });
  }
  return p;
}

type Lines = { productId: string; quantity: number }[];
const input = (lines: Lines, overrides: Record<string, unknown> = {}) =>
  createSaleSchema.parse({ lines, paymentMethod: "CASH", ...overrides });

const stockOf = async (id: string) =>
  (await prisma.product.findUniqueOrThrow({ where: { id } })).quantityInStock;

async function rejection(promise: Promise<unknown>) {
  try {
    await promise;
  } catch (error) {
    return error;
  }
  throw new Error("Expected the sale to be refused");
}

beforeAll(async () => {
  prisma = new PrismaClient({ datasourceUrl: testUrl });
  for (const role of ["OWNER", "MANAGER", "SALES", "VIEWER"] as const) {
    users[role] = (
      await prisma.user.create({
        data: {
          name: `${role} ${run}`,
          email: `sl-${role.toLowerCase()}-${run}@test.local`,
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

describe("createSale totals", () => {
  it("snapshots the price (cost stays 0), reduces stock, writes movements and an audit row", async () => {
    const a = await product({ price: 4_500, stock: 10 });
    const b = await product({ price: 125_050, stock: 4 });
    const { sale, backdated } = await createSaleAs(
      prisma,
      actor("SALES"),
      input(
        [
          { productId: a.id, quantity: 3 },
          { productId: b.id, quantity: 2 },
        ],
        { paymentMethod: "MOBILE_MONEY", customerName: " Ama ", customerPhone: "024 123 4567" },
      ),
      { timeZone: TZ },
    );

    expect(backdated).toBe(false);
    expect(sale).toMatchObject({
      subtotal: 3 * 4_500 + 2 * 125_050,
      discount: 0,
      total: 3 * 4_500 + 2 * 125_050,
      totalCost: 0,
      paymentMethod: "MOBILE_MONEY",
      customerName: "Ama",
      customerPhone: "024 123 4567",
      soldById: users.SALES,
      status: "COMPLETED",
    });
    expect(sale.receiptNumber).toMatch(/^R-\d{4}-\d{6}$/);
    expect(
      sale.items.map((i) => [i.productId, i.quantity, i.unitPrice, i.unitCost, i.lineTotal]),
    ).toEqual([
      [a.id, 3, 4_500, 0, 13_500],
      [b.id, 2, 125_050, 0, 250_100],
    ]);
    expect(await stockOf(a.id)).toBe(7);
    expect(await stockOf(b.id)).toBe(2);

    const movements = await prisma.stockMovement.findMany({ where: { referenceId: sale.id } });
    expect(
      movements.map((m) => [m.productId, m.type, m.quantityChange, m.balanceAfter]).sort(),
    ).toEqual(
      [
        [a.id, "SALE", -3, 7],
        [b.id, "SALE", -2, 2],
      ].sort(),
    );

    const audit = await prisma.auditLog.findFirstOrThrow({
      where: { entityType: "Sale", entityId: sale.id },
    });
    expect(audit).toMatchObject({
      action: "CREATE",
      userId: users.SALES,
      ipAddress: "203.0.113.9",
    });
    expect(audit.after).toMatchObject({
      receiptNumber: sale.receiptNumber,
      total: sale.total,
      backdated: false,
    });
    expect(await findStockMismatches(prisma)).toEqual([]);
  });

  it("merges the same product on two lines into one", async () => {
    const p = await product({ stock: 5 });
    const { sale } = await createSaleAs(
      prisma,
      actor("SALES"),
      input([
        { productId: p.id, quantity: 2 },
        { productId: p.id, quantity: 1 },
      ]),
      { timeZone: TZ },
    );
    expect(sale.items).toHaveLength(1);
    expect(sale.items[0]).toMatchObject({ quantity: 3, lineTotal: 3 * 4_500 });
    expect(await stockOf(p.id)).toBe(2);
  });

  it("ignores a price, cost or total sent by the browser", async () => {
    const p = await product({ price: 4_500, stock: 5 });
    actAs("SALES");
    const result = await createSaleAction({
      lines: [{ productId: p.id, quantity: 2, unitPrice: 1 }],
      paymentMethod: "CASH",
      total: 2,
      subtotal: 2,
    } as unknown as Parameters<typeof createSaleAction>[0]);
    expect(result).toMatchObject({ ok: true, total: 9_000 });
    if (!result.ok) return;
    const sale = await prisma.sale.findUniqueOrThrow({
      where: { id: result.saleId },
      include: { items: true },
    });
    expect(sale).toMatchObject({ subtotal: 9_000, total: 9_000, totalCost: 0 });
    expect(sale.items[0]).toMatchObject({ unitPrice: 4_500 });
    // The action never sends cost back to the browser.
    expect(result).not.toHaveProperty("totalCost");
  });
});

describe("payment method: Cash and MoMo only", () => {
  it("records Cash and MoMo", async () => {
    const p = await product({ stock: 5 });
    for (const paymentMethod of ["CASH", "MOBILE_MONEY"] as const) {
      const { sale } = await createSaleAs(
        prisma,
        actor("SALES"),
        input([{ productId: p.id, quantity: 1 }], { paymentMethod }),
        { timeZone: TZ },
      );
      expect(sale.paymentMethod).toBe(paymentMethod);
    }
  });

  it.each(["BANK_TRANSFER", "CARD", "OTHER", "CHEQUE"])(
    "refuses %s on the server, even past the form",
    async (paymentMethod) => {
      const p = await product({ stock: 5 });
      actAs("OWNER");
      const viaAction = await createSaleAction({
        lines: [{ productId: p.id, quantity: 1 }],
        paymentMethod,
      } as unknown as Parameters<typeof createSaleAction>[0]);
      expect(viaAction).toMatchObject({
        ok: false,
        fieldErrors: { paymentMethod: "Choose Cash or MoMo" },
      });
      // A caller that skips the form schema is refused too.
      const data = { ...input([{ productId: p.id, quantity: 1 }]), paymentMethod } as Parameters<
        typeof createSaleAs
      >[2];
      expect(
        await rejection(createSaleAs(prisma, actor("OWNER"), data, { timeZone: TZ })),
      ).toMatchObject({ code: "PAYMENT_METHOD", message: "Choose Cash or MoMo" });
      expect(await stockOf(p.id)).toBe(5);
      expect(await prisma.sale.count({ where: { items: { some: { productId: p.id } } } })).toBe(0);
    },
  );
});

describe("discount by role", () => {
  it("Owner and Manager can discount up to the subtotal", async () => {
    for (const role of ["OWNER", "MANAGER"] as const) {
      const p = await product({ price: 5_000, stock: 5 });
      const { sale } = await createSaleAs(
        prisma,
        actor(role),
        input([{ productId: p.id, quantity: 2 }], { discount: 1_500 }),
        { timeZone: TZ },
      );
      expect(sale).toMatchObject({ subtotal: 10_000, discount: 1_500, total: 8_500 });

      const tooMuch = await rejection(
        createSaleAs(
          prisma,
          actor(role),
          input([{ productId: p.id, quantity: 1 }], { discount: 5_001 }),
          { timeZone: TZ },
        ),
      );
      expect(tooMuch).toBeInstanceOf(ActionError);
      expect(tooMuch).toMatchObject({ code: "DISCOUNT_TOO_LARGE", field: "discount" });
      expect(await stockOf(p.id)).toBe(3);
    }
  });

  it("Sales Staff cannot discount; nothing is written", async () => {
    const p = await product({ stock: 5 });
    const error = await rejection(
      createSaleAs(
        prisma,
        actor("SALES"),
        input([{ productId: p.id, quantity: 1 }], { discount: 100 }),
        {
          timeZone: TZ,
        },
      ),
    );
    expect(error).toBeInstanceOf(ForbiddenError);
    expect(await stockOf(p.id)).toBe(5);

    actAs("SALES");
    const result = await createSaleAction({
      lines: [{ productId: p.id, quantity: 1 }],
      paymentMethod: "CASH",
      discount: 100,
    });
    expect(result).toMatchObject({
      ok: false,
      error: "Only an owner or manager can give a discount",
    });
    expect(await stockOf(p.id)).toBe(5);
  });
});

describe("back-dating by role", () => {
  const now = new Date("2026-11-30T15:00:20Z");

  it("Owner and Manager can back-date; the sale and its movements get that time", async () => {
    for (const role of ["OWNER", "MANAGER"] as const) {
      const p = await product({ stock: 5 });
      const { sale, backdated } = await createSaleAs(
        prisma,
        actor(role),
        input([{ productId: p.id, quantity: 1 }], { soldAt: "2026-03-14T10:30" }),
        { now, timeZone: ACCRA },
      );
      expect(backdated).toBe(true);
      expect(sale.soldAt).toEqual(new Date("2026-03-14T10:30:00Z"));
      expect(sale.receiptNumber).toMatch(/^R-2026-/);
      const movement = await prisma.stockMovement.findFirstOrThrow({
        where: { referenceId: sale.id },
      });
      expect(movement.occurredAt).toEqual(sale.soldAt);
    }
  });

  it("Sales Staff cannot back-date, but may send the current minute", async () => {
    const p = await product({ stock: 5 });
    const error = await rejection(
      createSaleAs(
        prisma,
        actor("SALES"),
        input([{ productId: p.id, quantity: 1 }], { soldAt: "2026-11-29T15:00" }),
        { now, timeZone: ACCRA },
      ),
    );
    expect(error).toBeInstanceOf(ForbiddenError);
    expect(await stockOf(p.id)).toBe(5);

    const { sale } = await createSaleAs(
      prisma,
      actor("SALES"),
      input([{ productId: p.id, quantity: 1 }], { soldAt: businessDateTimeLocal(now, ACCRA) }),
      { now, timeZone: ACCRA },
    );
    expect(sale.soldAt).toEqual(now);
  });

  it("nobody can use a future date", async () => {
    const p = await product({ stock: 5 });
    for (const role of ["OWNER", "SALES"] as const) {
      const error = await rejection(
        createSaleAs(
          prisma,
          actor(role),
          input([{ productId: p.id, quantity: 1 }], { soldAt: "2026-11-30T15:01" }),
          { now, timeZone: ACCRA },
        ),
      );
      expect(error).toMatchObject({ code: "FUTURE_DATE", field: "soldAt" });
    }
    expect(await stockOf(p.id)).toBe(5);
  });
});

describe("stock problems", () => {
  it("refuses to oversell, naming each product and how many are available", async () => {
    const ok = await product({ stock: 5 });
    const short = await product({ stock: 2 });
    const empty = await product({ stock: 0 });
    const error = await rejection(
      createSaleAs(
        prisma,
        actor("SALES"),
        input([
          { productId: ok.id, quantity: 1 },
          { productId: short.id, quantity: 3 },
          { productId: empty.id, quantity: 1 },
        ]),
        { timeZone: TZ },
      ),
    );
    expect(error).toBeInstanceOf(ActionError);
    expect(error).toMatchObject({
      code: "INSUFFICIENT_STOCK",
      lineErrors: [
        { productId: short.id, message: `Only 2 of "${short.name}" left now`, available: 2 },
        { productId: empty.id, message: `"${empty.name}" is out of stock now`, available: 0 },
      ],
    });
    // Nothing was written.
    expect(await stockOf(ok.id)).toBe(5);
    expect(await stockOf(short.id)).toBe(2);
    expect(await prisma.saleItem.count({ where: { productId: ok.id } })).toBe(0);
  });

  it("merged lines are checked together", async () => {
    const p = await product({ stock: 3 });
    const error = await rejection(
      createSaleAs(
        prisma,
        actor("SALES"),
        input([
          { productId: p.id, quantity: 2 },
          { productId: p.id, quantity: 2 },
        ]),
        { timeZone: TZ },
      ),
    );
    expect(error).toMatchObject({ lineErrors: [{ productId: p.id, available: 3 }] });
  });

  it("refuses archived and unknown products", async () => {
    const archived = await product({ stock: 5, archived: true });
    expect(
      await rejection(
        createSaleAs(prisma, actor("OWNER"), input([{ productId: archived.id, quantity: 1 }]), {
          timeZone: TZ,
        }),
      ),
    ).toMatchObject({
      code: "PRODUCT_ARCHIVED",
      lineErrors: [{ productId: archived.id, available: 0 }],
    });
    expect(
      await rejection(
        createSaleAs(prisma, actor("OWNER"), input([{ productId: `nope-${run}`, quantity: 1 }]), {
          timeZone: TZ,
        }),
      ),
    ).toMatchObject({ code: "PRODUCT_NOT_FOUND", lineErrors: [{ productId: `nope-${run}` }] });
  });

  it("the action returns the line errors to the screen", async () => {
    const p = await product({ stock: 1 });
    actAs("SALES");
    const result = await createSaleAction({
      lines: [{ productId: p.id, quantity: 2 }],
      paymentMethod: "CASH",
    });
    expect(result).toMatchObject({
      ok: false,
      lineErrors: [{ productId: p.id, available: 1 }],
    });
  });
});

describe("permissions on the action", () => {
  it("Viewer and signed-out users cannot sell", async () => {
    const p = await product({ stock: 5 });
    const values = { lines: [{ productId: p.id, quantity: 1 }], paymentMethod: "CASH" as const };
    actAs("VIEWER");
    expect(await createSaleAction(values)).toMatchObject({ ok: false });
    mocks.session = null;
    expect(await createSaleAction(values)).toMatchObject({ ok: false });
    expect(await stockOf(p.id)).toBe(5);
  });

  it("invalid input comes back as field errors", async () => {
    actAs("SALES");
    expect(await createSaleAction({ lines: [], paymentMethod: "CASH" })).toMatchObject({
      ok: false,
      fieldErrors: { lines: "Add at least one product" },
    });
  });
});

describe("concurrency", () => {
  it("two sales of the last unit at the same time: exactly one succeeds", async () => {
    const p = await product({ stock: 1 });
    const sell = (role: Role) =>
      createSaleAs(prisma, actor(role), input([{ productId: p.id, quantity: 1 }]), {
        timeZone: TZ,
      });
    const results = await Promise.allSettled([sell("SALES"), sell("MANAGER")]);

    const fulfilled = results.filter((r) => r.status === "fulfilled");
    const rejected = results.filter((r) => r.status === "rejected");
    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(1);
    expect((rejected[0] as PromiseRejectedResult).reason).toMatchObject({
      code: "INSUFFICIENT_STOCK",
      lineErrors: [{ productId: p.id, available: 0 }],
    });
    expect(await stockOf(p.id)).toBe(0);
    expect(await prisma.saleItem.count({ where: { productId: p.id } })).toBe(1);
    expect(await findStockMismatches(prisma)).toEqual([]);
  });
});
