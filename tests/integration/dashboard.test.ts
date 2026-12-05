import { randomUUID } from "node:crypto";

import { PrismaClient, type Role } from "@prisma/client";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import { getTestDatabaseUrl } from "./test-env";
import { roleAccess } from "@/lib/permissions";

/**
 * Dashboard data (server/queries/dashboard.ts, Task 8.2) per role, against a
 * fixture in June 2021 (no other test writes data in 2021), "now" being
 * Tuesday 15 June 2021, 15:00 Africa/Accra (UTC+0).
 *
 *   Sales (total, items):
 *     A1 15 Jun 09:00  Sales A  Lamp 2           20000, 2
 *     A2 15 Jun 11:00  Sales A  Lamp 1, Mug 3    16000, 4   discount 0
 *     A3 15 Jun 12:00  Sales A  Lamp 1           VOIDED
 *     B1 15 Jun 10:00  Sales B  Mug 1             2000, 1
 *     Y1 14 Jun 16:00  Sales A  Lamp 1           10000, 1   (yesterday, same week)
 *     M1  2 Jun 10:00  Owner    Mug 5            10000, 5   (this month, two weeks ago)
 *     L1 20 May 10:00  Owner    Lamp 3           30000, 3   (last month)
 *     I1  6 May 10:00  Owner    Idle 1            1000, 1   (last month)
 *   No cost prices: the dashboard shows money from sales only.
 */

const testUrl = getTestDatabaseUrl();
process.env.DATABASE_URL = testUrl;
vi.mock("server-only", () => ({}));

const dashboard = await import("@/server/queries/dashboard");
const { getKpis, getBestSellers, getRestockSuggestions } = await import("@/server/queries/reports");
const { ForbiddenError } = await import("@/lib/permissions");
const { getPeriodRange } = await import("@/lib/dates");
const { createProduct } = await import("@/server/services/products");
const { receiveStock } = await import("@/server/services/stock-in");
const { recordSale, voidSale } = await import("@/server/services/sales");

const TZ = "Africa/Accra";
const NOW = new Date("2021-06-15T15:00:00Z");
const run = randomUUID().slice(0, 8);
const at = (iso: string) => new Date(iso);
const ctx = (role: Role) => ({
  ...roleAccess(role),
  timeZone: TZ,
  now: NOW,
  defaultLowStockThreshold: 5,
});

let prisma: PrismaClient;
const users = { owner: "", salesA: "", salesB: "", viewer: "" };
const ids = {
  lamp: "",
  mug: "",
  lowOwn: "",
  out: "",
  outNoWarn: "",
  enough: "",
  archived: "",
  idle: "",
  fresh: "",
};
const mine = <T extends { productId: string | null }>(rows: readonly T[]) =>
  rows.filter((r) => r.productId !== null && Object.values(ids).includes(r.productId));
const nameOf = (productId: string | null) =>
  Object.entries(ids).find(([, id]) => id === productId)?.[0];

async function rejection(promise: Promise<unknown>): Promise<unknown> {
  try {
    await promise;
  } catch (error) {
    return error;
  }
  throw new Error("Expected the promise to reject");
}

beforeAll(async () => {
  prisma = new PrismaClient({ datasourceUrl: testUrl });
  const user = async (key: keyof typeof users, role: Role) => {
    users[key] = (
      await prisma.user.create({
        data: {
          name: `DB ${run} ${key}`,
          email: `db-${key}-${run}@test.local`,
          passwordHash: "x",
          role,
          mustChangePassword: false,
        },
      })
    ).id;
  };
  await user("owner", "OWNER");
  await user("salesA", "SALES");
  await user("salesB", "SALES");
  await user("viewer", "VIEWER");

  await prisma.$transaction(
    async (tx) => {
      const product = async (
        key: keyof typeof ids,
        price: number,
        lowStockThreshold: number | null = null,
      ) => {
        ids[key] = (
          await createProduct(tx, {
            name: `DB ${run} ${key}`,
            sellingPrice: price,
            lowStockThreshold,
            createdById: users.owner,
          })
        ).id;
      };
      await product("lamp", 10000);
      await product("mug", 2000);
      await product("lowOwn", 1000, 3);
      await product("out", 1000);
      await product("outNoWarn", 1000, 0);
      await product("enough", 1000);
      await product("archived", 1000);
      await product("idle", 1000);
      await product("fresh", 1000);

      const receive = (items: [keyof typeof ids, number][], receivedAt: string) =>
        receiveStock(tx, {
          items: items.map(([key, quantity]) => ({ productId: ids[key], quantity })),
          receivedById: users.owner,
          receivedAt: at(receivedAt),
        });
      await receive(
        [
          ["lamp", 50],
          ["mug", 50],
          ["lowOwn", 3],
          ["enough", 6],
          ["archived", 1],
          ["idle", 8],
        ],
        "2021-04-01T09:00:00Z",
      );
      await receive([["fresh", 4]], "2021-06-05T09:00:00Z");
      await tx.product.update({ where: { id: ids.archived }, data: { isArchived: true } });

      const sell = (soldById: string, soldAt: string, items: [keyof typeof ids, number][]) =>
        recordSale(tx, {
          items: items.map(([key, quantity]) => ({ productId: ids[key], quantity })),
          soldById,
          soldAt: at(soldAt),
          timeZone: TZ,
        });
      await sell(users.owner, "2021-05-20T10:00:00Z", [["lamp", 3]]);
      await sell(users.owner, "2021-06-02T10:00:00Z", [["mug", 5]]);
      await sell(users.salesA, "2021-06-14T16:00:00Z", [["lamp", 1]]);
      await sell(users.salesA, "2021-06-15T09:00:00Z", [["lamp", 2]]);
      await sell(users.salesB, "2021-06-15T10:00:00Z", [["mug", 1]]);
      await sell(users.salesA, "2021-06-15T11:00:00Z", [
        ["lamp", 1],
        ["mug", 3],
      ]);
      const voided = await sell(users.salesA, "2021-06-15T12:00:00Z", [["lamp", 1]]);
      await voidSale(tx, {
        saleId: voided.id,
        reason: "Wrong item",
        voidedById: users.owner,
        voidedAt: at("2021-06-15T12:05:00Z"),
      });
      // "idle" last sold 40 days before now.
      await sell(users.owner, "2021-05-06T10:00:00Z", [["idle", 1]]);

      const request = (
        data: { productId?: string; itemName: string; status?: "PENDING" | "NOT_AVAILABLE" },
        requestedAt: string,
      ) =>
        tx.customerRequest.create({
          data: {
            productId: data.productId ?? null,
            itemName: data.itemName,
            status: data.status ?? "PENDING",
            requestedAt: at(requestedAt),
            loggedById: users.salesA,
          },
        });
      await request({ productId: ids.out, itemName: `DB ${run} out` }, "2021-06-10T10:00:00Z");
      await request({ productId: ids.out, itemName: `DB ${run} out` }, "2021-06-12T10:00:00Z");
      await request({ itemName: `Hair dryer ${run}` }, "2021-06-11T10:00:00Z");
      await request({ productId: ids.lamp, itemName: `DB ${run} lamp` }, "2021-06-13T10:00:00Z"); // in stock
      await request({ itemName: `Fan ${run}`, status: "NOT_AVAILABLE" }, "2021-06-13T10:00:00Z");
      await request({ itemName: `Radio ${run}` }, "2021-04-01T10:00:00Z"); // older than 30 days
    },
    { timeout: 30_000 },
  );
});

afterAll(async () => {
  await prisma.$disconnect();
});

describe("dashboardAccess", () => {
  it("gives Owner and Manager everything", () => {
    for (const role of ["OWNER", "MANAGER"] as const) {
      expect(dashboard.dashboardAccess(roleAccess(role))).toEqual({
        business: true,
        requests: true,
        recentSales: true,
        newSale: true,
        restock: true,
        logRequest: true,
      });
    }
  });

  it("gives the Viewer the full dashboard without any action buttons", () => {
    expect(dashboard.dashboardAccess(roleAccess("VIEWER"))).toEqual({
      business: true,
      requests: true,
      recentSales: true,
      newSale: false,
      restock: false,
      logRequest: false,
    });
  });

  it("gives Sales Staff the simplified dashboard: no business figures", () => {
    expect(dashboard.dashboardAccess(roleAccess("SALES"))).toEqual({
      business: false,
      requests: false,
      recentSales: false,
      newSale: true,
      restock: false,
      logRequest: true,
    });
  });
});

describe("Sales Staff never receive business revenue or profit (server)", () => {
  it("refuses every business card's query", async () => {
    const sales = ctx("SALES");
    const month = getPeriodRange("thisMonth", TZ, { now: NOW });
    const calls = [
      getKpis(month, sales),
      dashboard.getDashboardTrend("30d", sales),
      dashboard.getDashboardTrend("12m", sales),
      getBestSellers(month, { limit: 5 }, sales),
      dashboard.getRequestedNotInStock(sales),
      dashboard.getNotSelling(sales),
      getRestockSuggestions(sales),
      dashboard.getRecentSales(sales),
    ];
    for (const call of calls) expect(await rejection(call)).toBeInstanceOf(ForbiddenError);
  });

  it("returns only their own completed sales today", async () => {
    expect(
      await dashboard.getMySalesToday(
        { id: users.salesA, ...roleAccess("SALES") },
        { timeZone: TZ, now: NOW },
      ),
    ).toEqual({ count: 2, total: 36000, items: 6 }); // A1 + A2; the voided A3 and yesterday's Y1 don't count
    expect(
      await dashboard.getMySalesToday(
        { id: users.salesB, ...roleAccess("SALES") },
        { timeZone: TZ, now: NOW },
      ),
    ).toEqual({ count: 1, total: 2000, items: 1 });
  });

  it("the Viewer doesn't sell, so has no 'My sales today'", async () => {
    expect(
      await rejection(
        dashboard.getMySalesToday(
          { id: users.viewer, ...roleAccess("VIEWER") },
          { timeZone: TZ, now: NOW },
        ),
      ),
    ).toBeInstanceOf(ForbiddenError);
  });
});

describe("period switching (KPI cards)", () => {
  const kpisFor = async (period: "today" | "thisWeek" | "thisMonth" | "lastMonth" | "thisYear") =>
    getKpis(getPeriodRange(period, TZ, { now: NOW }), ctx("OWNER"));

  it("today vs yesterday", async () => {
    const k = await kpisFor("today");
    expect(k.revenue).toEqual({ value: 38000, previous: 10000, changePct: 280 });
    expect(k.salesCount).toEqual({ value: 3, previous: 1, changePct: 200 });
    expect(k.itemsSold).toEqual({ value: 7, previous: 1, changePct: 600 });
    // Mug 3 + 1 beats Lamp 2 + 1 (A3 is voided); no mugs sold yesterday, so no %.
    expect(k.bestSeller).toEqual({
      productId: ids.mug,
      name: `DB ${run} mug`,
      value: 4,
      previous: 0,
      changePct: null,
    });
  });

  it("this week (Mon 14 Jun) vs last week", async () => {
    const k = await kpisFor("thisWeek");
    expect(k.revenue).toEqual({ value: 48000, previous: 0, changePct: null });
    expect(k.salesCount.value).toBe(4);
  });

  it("this month vs last month", async () => {
    const k = await kpisFor("thisMonth");
    expect(k.revenue).toEqual({ value: 58000, previous: 31000, changePct: 87.1 });
    expect(k.salesCount).toEqual({ value: 5, previous: 2, changePct: 150 });
    expect(k.itemsSold).toEqual({ value: 13, previous: 4, changePct: 225 });
    expect(k.bestSeller).toMatchObject({ productId: ids.mug, value: 9, previous: 0 });
    expect(k).not.toHaveProperty("grossProfit");
    expect(k).not.toHaveProperty("grossMarginPct");
  });

  it("last month vs the month before", async () => {
    const k = await kpisFor("lastMonth");
    expect(k.revenue).toEqual({ value: 31000, previous: 0, changePct: null });
    expect(k.salesCount.value).toBe(2);
  });

  it("this year", async () => {
    const k = await kpisFor("thisYear");
    expect(k.revenue.value).toBe(89000);
    expect(k.itemsSold.value).toBe(17);
  });

  it("best-selling product: ties go to the most money; compared with its own units before", async () => {
    // 3–16 Jun: Lamp 4 (₵400) ties Mug 4 (₵80) → Lamp. Previous 14 days (20 May–2 Jun): Lamp 3.
    const range = { start: at("2021-06-03T00:00:00Z"), end: at("2021-06-17T00:00:00Z") };
    const k = await getKpis(range, ctx("OWNER"));
    expect(k.bestSeller).toEqual({
      productId: ids.lamp,
      name: `DB ${run} lamp`,
      value: 4,
      previous: 3,
      changePct: 33.3,
    });
  });

  it("no sales in the period: no best seller", async () => {
    const range = { start: at("2021-06-16T00:00:00Z"), end: at("2021-06-17T00:00:00Z") };
    expect((await getKpis(range, ctx("OWNER"))).bestSeller).toBeNull();
  });

  it("the Viewer sees the same four boxes", async () => {
    const range = getPeriodRange("today", TZ, { now: NOW });
    expect(await getKpis(range, ctx("VIEWER"))).toEqual(await getKpis(range, ctx("OWNER")));
  });

  it("top sellers follow the period", async () => {
    const top = (period: "today" | "lastMonth") =>
      getBestSellers(getPeriodRange(period, TZ, { now: NOW }), { limit: 5 }, ctx("VIEWER"));
    expect(mine(await top("today")).map((r) => [nameOf(r.productId), r.units])).toEqual([
      ["mug", 4],
      ["lamp", 3],
    ]);
    expect(mine(await top("lastMonth")).map((r) => [nameOf(r.productId), r.units])).toEqual([
      ["lamp", 3],
      ["idle", 1],
    ]);
  });
});

describe("revenue trend", () => {
  it("30 days: the last 30 business days, by day, ending today", async () => {
    const { granularity, points } = await dashboard.getDashboardTrend("30d", ctx("OWNER"));
    expect(granularity).toBe("day");
    expect(points).toHaveLength(30);
    expect(points[0]!.key).toBe("2021-05-17");
    expect(points.at(-1)).toEqual({ key: "2021-06-15", revenue: 38000, salesCount: 3 });
    expect(points.find((p) => p.key === "2021-05-20")).toEqual({
      key: "2021-05-20",
      revenue: 30000,
      salesCount: 1,
    });
  });

  it("12 months: by month, Jul 2020 to Jun 2021", async () => {
    const { granularity, points } = await dashboard.getDashboardTrend("12m", ctx("VIEWER"));
    expect(granularity).toBe("month");
    expect(points.map((p) => p.key)).toEqual([
      "2020-07",
      "2020-08",
      "2020-09",
      "2020-10",
      "2020-11",
      "2020-12",
      "2021-01",
      "2021-02",
      "2021-03",
      "2021-04",
      "2021-05",
      "2021-06",
    ]);
    expect(points.slice(-2).map((p) => p.revenue)).toEqual([31000, 58000]);
  });
});

describe("cards", () => {
  it("low stock: at or below the threshold, out of stock first, archived left out", async () => {
    const { rows, total } = await dashboard.getLowStock(ctx("SALES"), 500);
    expect(mine(rows).map((r) => [nameOf(r.productId), r.quantityInStock, r.threshold])).toEqual([
      ["out", 0, 5],
      ["outNoWarn", 0, 0],
      ["lowOwn", 3, 3],
      ["fresh", 4, 5],
    ]);
    expect(total).toBeGreaterThanOrEqual(4);
    // The first n rows, with the total count of all of them.
    const firstTwo = await dashboard.getLowStock(ctx("SALES"), 2);
    expect(firstTwo.rows).toHaveLength(2);
    expect(firstTwo.total).toBe(total);
  });

  it("most requested not in stock: open requests, last 30 days, out of stock or not carried", async () => {
    const rows = await dashboard.getRequestedNotInStock(ctx("VIEWER"), 50);
    const fixture = rows.filter((r) => r.itemName.includes(run));
    expect(fixture.map((r) => [r.itemName, r.requests, r.inCatalogue])).toEqual([
      [`DB ${run} out`, 2, true],
      [`Hair dryer ${run}`, 1, false],
    ]);
  });

  it("not selling: in stock with no sale for 30+ days", async () => {
    const rows = mine(await dashboard.getNotSelling(ctx("OWNER"), 50));
    // idle: last sold 6 May (40 days); enough: never sold, in since 1 Apr (75 days);
    // fresh arrived 10 days ago — too soon to call it not selling.
    expect(rows.map((r) => [nameOf(r.productId), r.daysSince, r.lastSoldAt])).toEqual([
      ["enough", 75, null],
      ["lowOwn", 75, null],
      ["idle", 40, at("2021-05-06T10:00:00Z")],
    ]);
  });

  it("recent sales: newest first, voided sales marked, sale.viewAll only", async () => {
    const rows = await dashboard.getRecentSales(ctx("VIEWER"), 5);
    expect(rows).toHaveLength(5);
    for (let i = 1; i < rows.length; i++) {
      expect(rows[i - 1]!.soldAt.getTime()).toBeGreaterThanOrEqual(rows[i]!.soldAt.getTime());
    }
    expect(Object.keys(rows[0]!).sort()).toEqual(
      ["id", "itemCount", "receiptNumber", "soldAt", "soldByName", "status", "total"].sort(),
    );
  });
});
