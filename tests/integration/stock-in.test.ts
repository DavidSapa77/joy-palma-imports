import { randomUUID } from "node:crypto";

import { PrismaClient, type Role } from "@prisma/client";
import type { Session } from "next-auth";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { TEST_TIME_ZONE, pinTestTimeZone } from "./business-zone";
import { getTestDatabaseUrl } from "./test-env";
import { roleAccess } from "@/lib/permissions";

/**
 * Stock-in (Task 5.1, DATABASE_MODEL §6.3) against the test database:
 * stock and ledger rows, the optional cost update with PriceHistory, audit
 * rows, duplicate lines, back-dating, roles on the server action, and costs
 * hidden from roles without product.cost.view.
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
const { businessToday } = await import("@/lib/stock-in-rules");
const { stockInFormSchema } = await import("@/lib/validators/stock-in");
const { receiveStockAs } = await import("@/server/stock/receive-stock");
const { receiveStockAction } = await import("@/server/actions/stock-in");
const { getStockIn, listStockIns, listStockInProductOptions } =
  await import("@/server/queries/stock-in");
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
async function product(cost = 3_000, archived = false) {
  counter += 1;
  return prisma.product.create({
    data: {
      name: `SI ${run} item ${counter}`,
      sku: `SI-${run}-${counter}`,
      sellingPrice: 5_000,
      costPrice: cost,
      isArchived: archived,
      createdById: users.OWNER,
    },
  });
}

type LineText = { productId: string; quantity: string; unitCost: string };
/** Form values as the browser sends them, parsed by the real schema. */
function formValues(lines: LineText[], overrides: Partial<Record<string, unknown>> = {}) {
  return {
    date: businessToday(new Date(), TZ),
    supplier: `Supplier ${run}`,
    note: "",
    updateCostPrice: false,
    lines,
    ...overrides,
  };
}
const parse = (values: ReturnType<typeof formValues>) => stockInFormSchema.parse(values);

const stockOf = async (id: string) =>
  (await prisma.product.findUniqueOrThrow({ where: { id } })).quantityInStock;

beforeAll(async () => {
  prisma = new PrismaClient({ datasourceUrl: testUrl });
  for (const role of ["OWNER", "MANAGER", "SALES", "VIEWER"] as const) {
    users[role] = (
      await prisma.user.create({
        data: {
          name: `${role} ${run}`,
          email: `si-${role.toLowerCase()}-${run}@test.local`,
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

describe("receive stock", () => {
  it("adds stock with STOCK_IN movements, totals and an audit row", async () => {
    const a = await product();
    const b = await product();
    const { stockIn, costChanges } = await receiveStockAs(
      prisma,
      actor("OWNER"),
      parse(
        formValues(
          [
            { productId: a.id, quantity: "10", unitCost: "28" },
            { productId: b.id, quantity: "3", unitCost: "1,250.50" },
          ],
          { note: "  Container 14 " },
        ),
      ),
      { timeZone: TZ },
    );
    expect(stockIn).toMatchObject({
      totalCost: 10 * 2_800 + 3 * 125_050,
      supplier: `Supplier ${run}`,
      note: "Container 14",
      receivedById: users.OWNER,
    });
    expect(stockIn.reference).toMatch(/^SI-\d{4}-\d{4,}$/);
    expect(costChanges).toEqual([]);
    expect(await stockOf(a.id)).toBe(10);
    expect(await stockOf(b.id)).toBe(3);

    const movements = await prisma.stockMovement.findMany({ where: { referenceId: stockIn.id } });
    expect(
      movements.map((m) => [m.productId, m.type, m.quantityChange, m.balanceAfter]).sort(),
    ).toEqual(
      [
        [a.id, "STOCK_IN", 10, 10],
        [b.id, "STOCK_IN", 3, 3],
      ].sort(),
    );
    const audit = await prisma.auditLog.findFirstOrThrow({
      where: { entityType: "StockIn", entityId: stockIn.id },
    });
    expect(audit).toMatchObject({
      action: "CREATE",
      userId: users.OWNER,
      ipAddress: "203.0.113.9",
    });
    expect(audit.after).toMatchObject({
      reference: stockIn.reference,
      totalCost: stockIn.totalCost,
    });
    expect(await findStockMismatches(prisma)).toEqual([]);
  });

  it("cost update off: cost price unchanged, no PriceHistory", async () => {
    const p = await product(3_000);
    await receiveStockAs(
      prisma,
      actor("OWNER"),
      parse(formValues([{ productId: p.id, quantity: "5", unitCost: "35" }])),
      { timeZone: TZ },
    );
    expect((await prisma.product.findUniqueOrThrow({ where: { id: p.id } })).costPrice).toBe(3_000);
    expect(await prisma.priceHistory.count({ where: { productId: p.id } })).toBe(0);
  });

  it("cost update on: new cost price, PriceHistory and a Product audit row", async () => {
    const p = await product(3_000);
    const same = await product(4_000);
    const { stockIn, costChanges } = await receiveStockAs(
      prisma,
      actor("MANAGER"),
      parse(
        formValues(
          [
            { productId: p.id, quantity: "5", unitCost: "35" },
            { productId: same.id, quantity: "2", unitCost: "40" },
          ],
          { updateCostPrice: true },
        ),
      ),
      { timeZone: TZ },
    );
    expect(costChanges).toEqual([{ productId: p.id, from: 3_000, to: 3_500 }]);
    expect((await prisma.product.findUniqueOrThrow({ where: { id: p.id } })).costPrice).toBe(3_500);
    const history = await prisma.priceHistory.findMany({ where: { productId: p.id } });
    expect(history).toEqual([
      expect.objectContaining({
        oldCostPrice: 3_000,
        newCostPrice: 3_500,
        oldSellingPrice: 5_000,
        newSellingPrice: 5_000,
        changedById: users.MANAGER,
        note: `Cost updated from stock-in ${stockIn.reference}`,
      }),
    ]);
    // Unchanged cost → nothing to record.
    expect(await prisma.priceHistory.count({ where: { productId: same.id } })).toBe(0);
    const productAudit = await prisma.auditLog.findFirstOrThrow({
      where: { entityType: "Product", entityId: p.id, action: "UPDATE" },
    });
    expect(productAudit.before).toEqual({ costPrice: 3_000 });
    expect(productAudit.after).toMatchObject({ costPrice: 3_500, stockInId: stockIn.id });
  });

  it("merges the same product on two lines with the same cost", async () => {
    const p = await product();
    const { stockIn } = await receiveStockAs(
      prisma,
      actor("OWNER"),
      parse(
        formValues([
          { productId: p.id, quantity: "4", unitCost: "30" },
          { productId: p.id, quantity: "6", unitCost: "30.00" },
        ]),
      ),
      { timeZone: TZ },
    );
    const items = await prisma.stockInItem.findMany({ where: { stockInId: stockIn.id } });
    expect(items).toEqual([
      expect.objectContaining({ quantity: 10, unitCost: 3_000, lineCost: 30_000 }),
    ]);
    expect(await stockOf(p.id)).toBe(10);
    expect(await prisma.stockMovement.count({ where: { referenceId: stockIn.id } })).toBe(1);
  });

  it("rejects the same product on two lines with different costs, writing nothing", async () => {
    const p = await product();
    const before = await prisma.stockIn.count();
    await expect(
      receiveStockAs(
        prisma,
        actor("OWNER"),
        parse(
          formValues([
            { productId: p.id, quantity: "4", unitCost: "30" },
            { productId: p.id, quantity: "6", unitCost: "31" },
          ]),
        ),
        { timeZone: TZ },
      ),
    ).rejects.toMatchObject({ code: "DUPLICATE_PRODUCT", field: "lines" });
    expect(await prisma.stockIn.count()).toBe(before);
    expect(await stockOf(p.id)).toBe(0);
  });

  it("refuses archived and unknown products", async () => {
    const archived = await product(1_000, true);
    await expect(
      receiveStockAs(
        prisma,
        actor("OWNER"),
        parse(formValues([{ productId: archived.id, quantity: "1", unitCost: "1" }])),
        { timeZone: TZ },
      ),
    ).rejects.toMatchObject({ code: "PRODUCT_ARCHIVED" });
    await expect(
      receiveStockAs(
        prisma,
        actor("OWNER"),
        parse(formValues([{ productId: `missing-${run}`, quantity: "1", unitCost: "1" }])),
        { timeZone: TZ },
      ),
    ).rejects.toMatchObject({ code: "PRODUCT_NOT_FOUND" });
    expect(await stockOf(archived.id)).toBe(0);
  });
});

describe("back-dating", () => {
  const now = new Date("2026-11-30T15:00:00Z");

  it.each(["OWNER", "MANAGER"] as const)(
    "%s may back-date: midday that day, SI year of that date",
    async (role) => {
      const p = await product();
      const { stockIn } = await receiveStockAs(
        prisma,
        actor(role),
        parse(
          formValues([{ productId: p.id, quantity: "2", unitCost: "1" }], { date: "2025-06-10" }),
        ),
        { now, timeZone: ACCRA },
      );
      expect(stockIn.receivedAt).toEqual(new Date("2025-06-10T12:00:00Z"));
      expect(stockIn.reference).toMatch(/^SI-2025-/);
      const movement = await prisma.stockMovement.findFirstOrThrow({
        where: { referenceId: stockIn.id },
      });
      expect(movement.occurredAt).toEqual(stockIn.receivedAt);
    },
  );

  it("nobody may use a future date", async () => {
    const p = await product();
    await expect(
      receiveStockAs(
        prisma,
        actor("OWNER"),
        parse(
          formValues([{ productId: p.id, quantity: "2", unitCost: "1" }], { date: "2026-12-01" }),
        ),
        { now, timeZone: ACCRA },
      ),
    ).rejects.toMatchObject({ code: "FUTURE_DATE", field: "date" });
    expect(await stockOf(p.id)).toBe(0);
  });
});

describe("server action and roles", () => {
  it("Manager records a stock-in through the action", async () => {
    const p = await product();
    actAs("MANAGER");
    const result = await receiveStockAction(
      formValues([{ productId: p.id, quantity: "7", unitCost: "12.5" }], { updateCostPrice: true }),
    );
    expect(result).toMatchObject({ ok: true, reference: expect.stringMatching(/^SI-/) });
    expect(await stockOf(p.id)).toBe(7);
    expect((await prisma.product.findUniqueOrThrow({ where: { id: p.id } })).costPrice).toBe(1_250);
  });

  it.each(["SALES", "VIEWER"] as const)(
    "%s is refused (403) and nothing is written",
    async (role) => {
      const p = await product();
      await expect(
        receiveStockAs(
          prisma,
          actor(role),
          parse(formValues([{ productId: p.id, quantity: "1", unitCost: "1" }])),
          {
            timeZone: TZ,
          },
        ),
      ).rejects.toBeInstanceOf(ForbiddenError);
      actAs(role);
      const result = await receiveStockAction(
        formValues([{ productId: p.id, quantity: "1", unitCost: "1" }]),
      );
      expect(result).toEqual({ ok: false, error: "You don't have permission to do that" });
      expect(await stockOf(p.id)).toBe(0);
      expect(await prisma.stockMovement.count({ where: { productId: p.id } })).toBe(0);
    },
  );

  it("signed-out users are refused", async () => {
    const result = await receiveStockAction(
      formValues([{ productId: "x", quantity: "1", unitCost: "1" }]),
    );
    expect(result).toMatchObject({ ok: false, error: "You need to sign in" });
  });

  it("the action validates the lines", async () => {
    actAs("OWNER");
    const result = await receiveStockAction(
      formValues([{ productId: "x", quantity: "0", unitCost: "" }]),
    );
    expect(result).toMatchObject({ ok: false, error: "Check the highlighted fields" });
  });
});

describe("queries", () => {
  it("history and detail show costs only to roles with product.cost.view", async () => {
    const p = await product();
    const supplier = `Filter ${run}`;
    const { stockIn } = await receiveStockAs(
      prisma,
      actor("OWNER"),
      parse(formValues([{ productId: p.id, quantity: "3", unitCost: "20" }], { supplier })),
      { timeZone: TZ },
    );
    const today = businessToday(new Date(), TZ);
    const params = { from: today, to: today, supplier: supplier.toLowerCase(), page: 1 };

    const forViewer = await listStockIns(params, { ...roleAccess("VIEWER"), timeZone: TZ, today });
    expect(forViewer.rows).toEqual([
      expect.objectContaining({
        id: stockIn.id,
        lineCount: 1,
        totalUnits: 3,
        totalCost: 6_000,
        receivedByName: `OWNER ${run}`,
      }),
    ]);
    const forSales = await listStockIns(params, { ...roleAccess("SALES"), timeZone: TZ, today });
    expect(forSales.showCost).toBe(false);
    expect(forSales.rows[0]).not.toHaveProperty("totalCost");

    const detail = await getStockIn(stockIn.id, roleAccess("SALES"));
    expect(detail).not.toHaveProperty("totalCost");
    expect(detail?.lines[0]).not.toHaveProperty("unitCost");
    expect(detail?.lines[0]).not.toHaveProperty("lineCost");
    expect((await getStockIn(stockIn.id, roleAccess("MANAGER")))?.lines[0]).toMatchObject({
      quantity: 3,
      unitCost: 2_000,
      lineCost: 6_000,
    });

    // A date range before this stock-in excludes it.
    const old = await listStockIns(
      { ...params, from: "2001-01-01", to: "2001-12-31" },
      { ...roleAccess("OWNER"), timeZone: TZ, today },
    );
    expect(old.total).toBe(0);
  });

  it("product options: active only, cost only with product.cost.view", async () => {
    const active = await product(2_500);
    const archived = await product(2_500, true);
    const owner = await listStockInProductOptions(roleAccess("OWNER"));
    expect(owner.find((o) => o.id === active.id)).toMatchObject({ costPrice: 2_500 });
    expect(owner.some((o) => o.id === archived.id)).toBe(false);
    const sales = await listStockInProductOptions(roleAccess("SALES"));
    expect(sales.find((o) => o.id === active.id)).not.toHaveProperty("costPrice");
  });
});
