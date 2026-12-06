import { randomUUID } from "node:crypto";

import { PrismaClient, type Role } from "@prisma/client";
import type { Session } from "next-auth";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { TEST_TIME_ZONE, pinTestTimeZone } from "./business-zone";
import { getTestDatabaseUrl } from "./test-env";
import { roleAccess } from "@/lib/permissions";

/**
 * Sales history, sale detail and void (Task 6.3, UI spec §4.5,
 * DATABASE_MODEL §6.2) against the test database: Sales Staff only see their
 * own sales from today (enforced on the server), never any cost or
 * profit, footer totals leave voided sales out, voiding returns
 * stock with SALE_VOID movements and an audit row, a sale can't be voided
 * twice, and only Owner/Manager can void.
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
const { businessToday } = await import("@/lib/dates");
const { parseSaleListParams: parseParams } = await import("@/lib/validators/sale-history");
const { ActionError } = await import("@/server/action-runner");
const { voidSaleAction } = await import("@/server/actions/sales");
const { getSaleDetail, listSales } = await import("@/server/queries/sales");
const { voidSaleAs } = await import("@/server/sales/void-sale");
const { recordSale } = await import("@/server/services/sales");
const { findStockMismatches } = await import("@/server/services/stock");

let prisma: PrismaClient;
const run = randomUUID().slice(0, 8);
// A zone where it's midday now, so "today" can't change during the run.
const TZ = TEST_TIME_ZONE;
pinTestTimeZone(testUrl);
const users = {} as Record<Role | "SALES2", string>;

const actor = (role: Role) => ({ id: users[role], ...roleAccess(role), ipAddress: "203.0.113.9" });
const viewer = (role: Role, id: string = users[role]) => ({ id, ...roleAccess(role) });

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
async function product(stock = 10, price = 5_000) {
  counter += 1;
  const p = await prisma.product.create({
    data: {
      name: `SH ${run} item ${counter}`,
      sku: `SH-${run}-${counter}`,
      sellingPrice: price,
      quantityInStock: stock,
      createdById: users.OWNER,
    },
  });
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
  return p;
}

/** Records a sale through the real service; `customerName` tags it for searching. */
function sell(
  soldById: string,
  items: { productId: string; quantity: number }[],
  options: { soldAt?: Date; customerName?: string; discount?: number } = {},
) {
  return prisma.$transaction((tx) =>
    recordSale(tx, { items, soldById, timeZone: TZ, paymentMethod: "CASH", ...options }),
  );
}

const stockOf = async (id: string) =>
  (await prisma.product.findUniqueOrThrow({ where: { id } })).quantityInStock;

const context = () => {
  const now = new Date();
  return { timeZone: TZ, now, today: businessToday(now, TZ) };
};

async function rejection(promise: Promise<unknown>) {
  try {
    await promise;
  } catch (error) {
    return error;
  }
  throw new Error("Expected a rejection");
}

const DAY = 24 * 60 * 60 * 1000;

const listParams = (raw: Record<string, string>) =>
  parseParams(raw, { today: businessToday(new Date(), TZ) });

beforeAll(async () => {
  prisma = new PrismaClient({ datasourceUrl: testUrl });
  for (const role of ["OWNER", "MANAGER", "SALES", "VIEWER", "SALES2"] as const) {
    users[role] = (
      await prisma.user.create({
        data: {
          name: `${role} ${run}`,
          email: `sh-${role.toLowerCase()}-${run}@test.local`,
          passwordHash: "x",
          role: role === "SALES2" ? "SALES" : role,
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

describe("who sees which sales (server-enforced)", () => {
  it("Sales Staff see only their own sales from today — in the list and on the receipt", async () => {
    const p = await product(20);
    const tag = `Vis ${run}`;
    const mine = await sell(users.SALES, [{ productId: p.id, quantity: 1 }], { customerName: tag });
    const colleagues = await sell(users.SALES2, [{ productId: p.id, quantity: 1 }], {
      customerName: tag,
    });
    const myOld = await sell(users.SALES, [{ productId: p.id, quantity: 1 }], {
      customerName: tag,
      soldAt: new Date(Date.now() - 2 * DAY),
    });

    // Whatever the URL asks for (other staff, old dates), only today's own sales come back.
    const asked = listParams({ from: "2000-01-01", staff: users.SALES2, q: tag });
    const list = await listSales(asked, viewer("SALES"), context());
    expect(list.rows.map((r) => r.id)).toEqual([mine.id]);
    expect(list.ownTodayOnly).toBe(true);
    expect(list.footer).toEqual({ count: 1, total: mine.total });

    const sales = viewer("SALES");
    expect(await getSaleDetail(mine.id, sales, { timeZone: TZ })).not.toBeNull();
    expect(await getSaleDetail(colleagues.id, sales, { timeZone: TZ })).toBeNull();
    expect(await getSaleDetail(myOld.id, sales, { timeZone: TZ })).toBeNull();

    // Owner, Manager and Viewer see all three.
    for (const role of ["OWNER", "MANAGER", "VIEWER"] as const) {
      const all = await listSales(listParams({ q: tag }), viewer(role), context());
      expect(new Set(all.rows.map((r) => r.id))).toEqual(
        new Set([mine.id, colleagues.id, myOld.id]),
      );
      expect(await getSaleDetail(myOld.id, viewer(role), { timeZone: TZ })).not.toBeNull();
    }
  });

  it("no role gets cost or profit for a sale", async () => {
    const p = await product(5, 5_000);
    const sale = await sell(users.SALES, [{ productId: p.id, quantity: 2 }]);
    for (const role of ["OWNER", "MANAGER", "SALES", "VIEWER"] as const) {
      const detail = await getSaleDetail(sale.id, viewer(role), { timeZone: TZ });
      expect(detail).not.toBeNull();
      expect(detail!.lines[0]).toMatchObject({ quantity: 2, lineTotal: 10_000 });
      expect(JSON.stringify(detail)).not.toMatch(/cost|profit|margin/i);
    }
  });
});

describe("list filters and footer", () => {
  it("footer count and total leave voided sales out", async () => {
    const p = await product(20);
    const tag = `Foot ${run}`;
    const a = await sell(users.MANAGER, [{ productId: p.id, quantity: 2 }], { customerName: tag });
    const b = await sell(users.MANAGER, [{ productId: p.id, quantity: 3 }], {
      customerName: tag,
      discount: 500,
    });
    const c = await sell(users.OWNER, [{ productId: p.id, quantity: 1 }], { customerName: tag });
    await voidSaleAs(prisma, actor("MANAGER"), { saleId: c.id, reason: "Test" });

    const list = await listSales(listParams({ q: tag }), viewer("OWNER"), context());
    expect(list.total).toBe(3); // voided sales stay in the list…
    expect(list.rows.find((r) => r.id === c.id)?.status).toBe("VOIDED");
    expect(list.footer).toEqual({ count: 2, total: a.total + b.total }); // …but not in the totals
    expect(a.total + b.total).toBe(10_000 + 15_000 - 500);
    expect(list.rows.find((r) => r.id === b.id)?.itemCount).toBe(3);

    const voided = await listSales(
      listParams({ q: tag, status: "VOIDED" }),
      viewer("OWNER"),
      context(),
    );
    expect(voided.rows.map((r) => r.id)).toEqual([c.id]);
    expect(voided.footer).toEqual({ count: 0, total: 0 });

    const byOwner = await listSales(
      listParams({ q: tag, staff: users.OWNER }),
      viewer("VIEWER"),
      context(),
    );
    expect(byOwner.rows.map((r) => r.id)).toEqual([c.id]);
  });

  it("searches by receipt number and filters by date and payment method", async () => {
    const p = await product(20);
    const old = await sell(users.OWNER, [{ productId: p.id, quantity: 1 }], {
      soldAt: new Date(Date.now() - 10 * DAY),
    });
    const byReceipt = await listSales(
      listParams({ q: old.receiptNumber.toLowerCase() }),
      viewer("OWNER"),
      context(),
    );
    expect(byReceipt.rows.map((r) => r.id)).toEqual([old.id]);

    const lastThreeDays = await listSales(
      listParams({
        q: old.receiptNumber,
        from: businessToday(new Date(Date.now() - 3 * DAY), TZ),
      }),
      viewer("OWNER"),
      context(),
    );
    expect(lastThreeDays.rows).toEqual([]);

    const card = await listSales(
      listParams({ q: old.receiptNumber, payment: "CARD" }),
      viewer("OWNER"),
      context(),
    );
    expect(card.rows).toEqual([]);
  });
});

describe("old payment methods (before Cash and MoMo only)", () => {
  it("old sales keep their method, still list, count in the footer, and only add a filter choice in their period", async () => {
    const p = await product(20);
    const tag = `OldPay ${run}`;
    const feb = (day: number) => new Date(`2017-02-${String(day).padStart(2, "0")}T10:00:00Z`);
    const card = await prisma.$transaction((tx) =>
      recordSale(tx, {
        items: [{ productId: p.id, quantity: 1 }],
        soldById: users.OWNER,
        timeZone: TZ,
        paymentMethod: "CARD",
        soldAt: feb(3),
        customerName: tag,
      }),
    );
    const cash = await sell(users.OWNER, [{ productId: p.id, quantity: 2 }], {
      soldAt: feb(20),
      customerName: tag,
    });

    const february = await listSales(
      listParams({ from: "2017-02-01", to: "2017-02-28", q: tag }),
      viewer("OWNER"),
      context(),
    );
    expect(february.rows.find((r) => r.id === card.id)?.paymentMethod).toBe("CARD");
    expect(february.footer).toEqual({ count: 2, total: card.total + cash.total });
    expect(february.paymentOptions).toEqual(["CASH", "MOBILE_MONEY", "CARD"]);

    // A period without old methods offers Cash and MoMo only.
    const lateFeb = await listSales(
      listParams({ from: "2017-02-15", to: "2017-02-28" }),
      viewer("OWNER"),
      context(),
    );
    expect(lateFeb.paymentOptions).toEqual(["CASH", "MOBILE_MONEY"]);

    // An old method from a link stays selectable, and still filters.
    const byCard = await listSales(
      listParams({ from: "2017-02-15", to: "2017-02-28", payment: "CARD" }),
      viewer("OWNER"),
      context(),
    );
    expect(byCard.paymentOptions).toEqual(["CASH", "MOBILE_MONEY", "CARD"]);
    expect(byCard.rows).toEqual([]);

    // The receipt shows it as it was recorded.
    const detail = await getSaleDetail(card.id, viewer("OWNER"), { timeZone: TZ });
    expect(detail?.paymentMethod).toBe("CARD");
  });
});

describe("void", () => {
  it("returns stock with SALE_VOID movements, marks the sale and writes an audit row", async () => {
    const p1 = await product(10);
    const p2 = await product(4);
    const sale = await sell(users.SALES, [
      { productId: p1.id, quantity: 3 },
      { productId: p2.id, quantity: 4 },
    ]);
    expect(await stockOf(p1.id)).toBe(7);
    expect(await stockOf(p2.id)).toBe(0);

    actAs("MANAGER");
    const result = await voidSaleAction({ saleId: sale.id, reason: "  Customer returned it " });
    expect(result).toMatchObject({ ok: true, saleId: sale.id, receiptNumber: sale.receiptNumber });

    expect(await stockOf(p1.id)).toBe(10);
    expect(await stockOf(p2.id)).toBe(4);
    const stored = await prisma.sale.findUniqueOrThrow({ where: { id: sale.id } });
    expect(stored).toMatchObject({
      status: "VOIDED",
      voidedById: users.MANAGER,
      voidReason: "Customer returned it",
    });
    expect(stored.voidedAt).toBeInstanceOf(Date);

    const movements = await prisma.stockMovement.findMany({
      where: { referenceId: sale.id, type: "SALE_VOID" },
      orderBy: { productId: "asc" },
    });
    expect(
      movements.map((m) => [m.productId, m.quantityChange, m.balanceAfter, m.userId]).sort(),
    ).toEqual(
      [
        [p1.id, 3, 10, users.MANAGER],
        [p2.id, 4, 4, users.MANAGER],
      ].sort(),
    );
    expect(await findStockMismatches(prisma)).toEqual([]);

    const audit = await prisma.auditLog.findFirstOrThrow({
      where: { entityType: "Sale", entityId: sale.id, action: "VOID" },
    });
    expect(audit).toMatchObject({ userId: users.MANAGER, ipAddress: "203.0.113.9" });
    expect(audit.after).toMatchObject({ status: "VOIDED", voidReason: "Customer returned it" });

    // The receipt shows who voided, when and why.
    const detail = await getSaleDetail(sale.id, viewer("OWNER"), { timeZone: TZ });
    expect(detail?.void).toMatchObject({
      byName: `MANAGER ${run}`,
      reason: "Customer returned it",
    });
  });

  it("refuses to void a sale twice; stock is returned only once", async () => {
    const p = await product(5);
    const sale = await sell(users.OWNER, [{ productId: p.id, quantity: 2 }]);
    await voidSaleAs(prisma, actor("OWNER"), { saleId: sale.id, reason: "First" });
    expect(await stockOf(p.id)).toBe(5);

    const error = await rejection(
      voidSaleAs(prisma, actor("MANAGER"), { saleId: sale.id, reason: "Second" }),
    );
    expect(error).toBeInstanceOf(ActionError);
    expect(error).toMatchObject({ code: "SALE_ALREADY_VOIDED" });

    actAs("OWNER");
    expect(await voidSaleAction({ saleId: sale.id, reason: "Again" })).toMatchObject({
      ok: false,
      error: "This sale has already been voided",
    });
    expect(await stockOf(p.id)).toBe(5);
    expect(
      await prisma.stockMovement.count({ where: { referenceId: sale.id, type: "SALE_VOID" } }),
    ).toBe(1);
    expect(await prisma.auditLog.count({ where: { entityId: sale.id, action: "VOID" } })).toBe(1);
    expect((await prisma.sale.findUniqueOrThrow({ where: { id: sale.id } })).voidReason).toBe(
      "First",
    );
  });

  it("two voids of the same sale at the same time: exactly one succeeds", async () => {
    const p = await product(5);
    const sale = await sell(users.OWNER, [{ productId: p.id, quantity: 2 }]);
    const results = await Promise.allSettled([
      voidSaleAs(prisma, actor("OWNER"), { saleId: sale.id, reason: "A" }),
      voidSaleAs(prisma, actor("MANAGER"), { saleId: sale.id, reason: "B" }),
    ]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(await stockOf(p.id)).toBe(5);
  });

  it("Sales Staff and Viewers can't void (action and service); nothing changes", async () => {
    const p = await product(5);
    const sale = await sell(users.SALES, [{ productId: p.id, quantity: 1 }]);

    for (const role of ["SALES", "VIEWER"] as const) {
      actAs(role);
      expect(await voidSaleAction({ saleId: sale.id, reason: "Not allowed" })).toMatchObject({
        ok: false,
        error: "You don't have permission to do that",
      });
      expect(
        await rejection(voidSaleAs(prisma, actor(role), { saleId: sale.id, reason: "x" })),
      ).toBeInstanceOf(ForbiddenError);
    }
    mocks.session = null;
    expect(await voidSaleAction({ saleId: sale.id, reason: "x" })).toMatchObject({ ok: false });

    expect((await prisma.sale.findUniqueOrThrow({ where: { id: sale.id } })).status).toBe(
      "COMPLETED",
    );
    expect(await stockOf(p.id)).toBe(4);
    expect(await prisma.auditLog.count({ where: { entityId: sale.id, action: "VOID" } })).toBe(0);
  });

  it("a reason is required; unknown sales are refused", async () => {
    const p = await product(5);
    const sale = await sell(users.OWNER, [{ productId: p.id, quantity: 1 }]);
    actAs("OWNER");
    expect(await voidSaleAction({ saleId: sale.id, reason: "   " })).toMatchObject({
      ok: false,
      fieldErrors: { reason: "Enter a reason for voiding this sale" },
    });
    expect(await voidSaleAction({ saleId: `missing-${run}`, reason: "x" })).toMatchObject({
      ok: false,
      error: "This sale doesn't exist",
    });
    expect((await prisma.sale.findUniqueOrThrow({ where: { id: sale.id } })).status).toBe(
      "COMPLETED",
    );
  });
});
