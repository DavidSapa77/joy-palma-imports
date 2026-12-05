import { randomUUID } from "node:crypto";

import { PrismaClient, type Role } from "@prisma/client";
import { formatInTimeZone } from "date-fns-tz";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import { TEST_TIME_ZONE, pinTestTimeZone } from "./business-zone";
import { getTestDatabaseUrl } from "./test-env";
import { roleAccess } from "@/lib/permissions";

/**
 * Product page data (server/queries/product-detail.ts, Task 4.3) against the
 * test database: stats, monthly units without voided sales, the ledger with
 * references and paging — and that cost, profit and other people's sales
 * never leave the server for Sales Staff.
 */

const testUrl = getTestDatabaseUrl();
process.env.DATABASE_URL = testUrl;
vi.mock("server-only", () => ({}));

const { getProductPage, MOVEMENTS_PAGE_SIZE } = await import("@/server/queries/product-detail");
const { createProduct, changePrices } = await import("@/server/services/products");
const { receiveStock } = await import("@/server/services/stock-in");
const { recordSale, voidSale } = await import("@/server/services/sales");
const { adjustStock } = await import("@/server/services/stock");

// A zone where it's midday now, so "today" can't change during the run.
const TZ = TEST_TIME_ZONE;
pinTestTimeZone(testUrl);
const DAY = 24 * 60 * 60 * 1000;
const run = randomUUID().slice(0, 8);
let prisma: PrismaClient;
let ownerId: string;
let salesId: string;
let productId: string;
let quietProductId: string;
const now = new Date();
const daysAgo = (n: number) => new Date(now.getTime() - n * DAY);
const monthOf = (d: Date) => formatInTimeZone(d, TZ, "yyyy-MM");

const page = (role: Role, id = productId, movementsPage = 1) =>
  getProductPage(id, {
    ...roleAccess(role),
    defaultLowStockThreshold: 5,
    timeZone: TZ,
    movementsPage,
    now,
  });

beforeAll(async () => {
  prisma = new PrismaClient({ datasourceUrl: testUrl });
  const user = (role: Role) =>
    prisma.user.create({
      data: {
        name: `${role} ${run}`,
        email: `pd-${role.toLowerCase()}-${run}@test.local`,
        passwordHash: "x",
        role,
        mustChangePassword: false,
      },
    });
  ownerId = (await user("OWNER")).id;
  salesId = (await user("SALES")).id;

  await prisma.$transaction(async (tx) => {
    const p = await createProduct(tx, {
      name: `PD ${run} Toaster`,
      sellingPrice: 25000,
      costPrice: 16000,
      createdById: ownerId,
    });
    productId = p.id;
    quietProductId = (
      await createProduct(tx, {
        name: `PD ${run} Quiet`,
        sellingPrice: 1000,
        costPrice: 600,
        createdById: ownerId,
      })
    ).id;
    await receiveStock(tx, {
      items: [{ productId, quantity: 60, unitCost: 16000 }],
      updateCostPrice: false,
      receivedById: ownerId,
      receivedAt: daysAgo(200),
    });
    const sell = (quantity: number, soldAt: Date, soldById = salesId) =>
      recordSale(tx, { items: [{ productId, quantity }], soldById, soldAt });
    await sell(6, daysAgo(150));
    await sell(4, daysAgo(60));
    await sell(2, daysAgo(10), ownerId);
    await sell(1, daysAgo(2));
    await adjustStock(tx, {
      productId,
      quantityChange: -1,
      reason: "DAMAGED",
      adjustedById: ownerId,
      adjustedAt: daysAgo(1.5),
    });
    const voided = await sell(5, daysAgo(1));
    await voidSale(tx, { saleId: voided.id, reason: "Wrong product", voidedById: ownerId });
    await changePrices(tx, {
      productId,
      newSellingPrice: 27500,
      newCostPrice: 17000,
      changedById: ownerId,
      note: "New shipment",
      changedAt: daysAgo(3),
    });
    await tx.customerRequest.create({
      data: { productId, itemName: "Toaster", quantityWanted: 2, loggedById: salesId },
    });
  });
});

afterAll(async () => {
  await prisma.$disconnect();
});

describe("getProductPage as the Owner", () => {
  it("computes the stat cards", async () => {
    const data = (await page("OWNER"))!;
    // 60 in − (6 + 4 + 2 + 1) sold − 1 damaged = 46; the voided sale's 5 came back.
    expect(data.product.quantityInStock).toBe(46);
    expect(data.product.costPrice).toBe(17000);
    expect(data.stats.unitsSold30d).toBe(3); // 2 + 1; the voided 5 doesn't count
    expect(data.stats.daysOfStockLeft).toBe(460); // 46 ÷ (3/30)
    expect(data.stats.lastSoldAt).toEqual(daysAgo(2)); // not the voided sale a day ago
  });

  it("counts units per business month for 12 months, without voided sales", async () => {
    const { monthly } = (await page("OWNER"))!;
    expect(monthly).toHaveLength(12);
    expect(monthly.at(-1)?.month).toBe(monthOf(now));
    const expected = new Map<string, number>();
    for (const [qty, d] of [
      [6, 150],
      [4, 60],
      [2, 10],
      [1, 2],
    ] as const) {
      expected.set(monthOf(daysAgo(d)), (expected.get(monthOf(daysAgo(d))) ?? 0) + qty);
    }
    for (const { month, units } of monthly) expect(units).toBe(expected.get(month) ?? 0);
    expect(monthly.reduce((s, m) => s + m.units, 0)).toBe(13);
  });

  it("lists recent sale lines with amounts, profit and who sold them", async () => {
    const { sales } = (await page("OWNER"))!;
    expect(sales.map((s) => s.quantity)).toEqual([1, 2, 4, 6]); // newest first, no voided line
    expect(sales[0]).toMatchObject({
      quantity: 1,
      unitPrice: 25000,
      lineTotal: 25000,
      lineProfit: 9000,
      soldByName: `SALES ${run}`,
    });
    expect(sales[0]?.receiptNumber).toMatch(/^R-\d{4}-\d{6}$/);
  });

  it("shows the ledger with references, newest first", async () => {
    const { movements } = (await page("OWNER"))!;
    expect(movements?.total).toBe(8); // stock-in, 5 sales, 1 void, 1 adjustment
    const rows = movements!.rows;
    expect(rows[0]).toMatchObject({ type: "SALE_VOID", quantityChange: 5, balanceAfter: 46 });
    expect(rows[0]?.reference).toMatch(/^R-/);
    expect(rows.find((r) => r.type === "ADJUSTMENT")).toMatchObject({
      quantityChange: -1,
      reference: "Damaged",
      userName: `OWNER ${run}`,
    });
    expect(rows.at(-1)).toMatchObject({ type: "STOCK_IN", quantityChange: 60, balanceAfter: 60 });
    expect(rows.at(-1)?.reference).toMatch(/^SI-\d{4}-\d{4}$/);
  });

  it("pages the ledger and clamps an out-of-range page", async () => {
    const id = quietProductId;
    await prisma.$transaction(async (tx) => {
      for (let i = 0; i < MOVEMENTS_PAGE_SIZE + 2; i++) {
        await receiveStock(tx, {
          items: [{ productId: id, quantity: 1, unitCost: 600 }],
          updateCostPrice: false,
          receivedById: ownerId,
        });
      }
    });
    const first = (await page("OWNER", id, 1))!.movements!;
    expect(first).toMatchObject({ total: MOVEMENTS_PAGE_SIZE + 2, page: 1, pageCount: 2 });
    expect(first.rows).toHaveLength(MOVEMENTS_PAGE_SIZE);
    const last = (await page("OWNER", id, 99))!.movements!;
    expect(last.page).toBe(2);
    expect(last.rows).toHaveLength(2);
    expect(last.rows.at(-1)?.balanceAfter).toBe(1);
  });

  it("shows price history with cost and the requests", async () => {
    const data = (await page("OWNER"))!;
    expect(data.priceHistory).toEqual([
      expect.objectContaining({
        oldSellingPrice: 25000,
        newSellingPrice: 27500,
        oldCostPrice: 16000,
        newCostPrice: 17000,
        note: "New shipment",
        changedByName: `OWNER ${run}`,
      }),
    ]);
    expect(data.requests).toEqual([
      expect.objectContaining({ quantityWanted: 2, status: "PENDING", loggedByName: `SALES ${run}` }),
    ]);
  });

  it("has no days-of-stock-left without sales in 30 days", async () => {
    const data = (await page("OWNER", quietProductId))!;
    expect(data.stats).toMatchObject({ unitsSold30d: 0, daysOfStockLeft: null, lastSoldAt: null });
  });
});

describe("what other roles get from the server", () => {
  it("Sales Staff: units only — no cost, margin, profit, amounts, receipts, ledger or requests", async () => {
    const data = (await page("SALES"))!;
    expect(data.access).toEqual({
      cost: false,
      profit: false,
      saleAmounts: false,
      saleDetails: false,
      movements: false,
      requests: false,
    });
    expect(data.product).not.toHaveProperty("costPrice");
    expect(data.movements).toBeNull();
    expect(data.requests).toBeNull();
    expect(data.sales.map((s) => Object.keys(s).sort())).toEqual(
      Array(4).fill(["id", "quantity", "soldAt"]),
    );
    expect(data.priceHistory[0]).not.toHaveProperty("oldCostPrice");
    expect(data.priceHistory[0]).not.toHaveProperty("newCostPrice");
    // Units are still there.
    expect(data.stats.unitsSold30d).toBe(3);
    expect(data.monthly.reduce((s, m) => s + m.units, 0)).toBe(13);

    // Nothing cost-like anywhere in what the page would serialise.
    const json = JSON.stringify(data);
    for (const secret of [
      "costPrice",
      "lineCost",
      "lineProfit",
      "unitPrice",
      "lineTotal",
      "17000",
      "16000",
    ]) {
      expect(json).not.toContain(secret);
    }
  });

  it("Viewer: cost, profit, amounts, ledger and requests (read-only roles may see reports)", async () => {
    const data = (await page("VIEWER"))!;
    expect(data.access).toEqual({
      cost: true,
      profit: true,
      saleAmounts: true,
      saleDetails: true,
      movements: true,
      requests: true,
    });
    expect(data.product.costPrice).toBe(17000);
    expect(data.sales[0]?.lineProfit).toBe(9000);
  });

  it("returns null for a missing product", async () => {
    expect(await page("OWNER", "no-such-product")).toBeNull();
  });
});
