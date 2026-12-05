import { randomUUID } from "node:crypto";

import { PrismaClient, type Role } from "@prisma/client";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import { getTestDatabaseUrl } from "./test-env";
import { roleAccess } from "@/lib/permissions";

/**
 * Report queries (server/queries/reports.ts, Task 8.1) against a small,
 * deterministic fixture with known sales, a voided sale, discounts, two
 * stock-ins and customer requests across the Dec 2022 → Feb 2023 month
 * boundaries (Africa/Accra, UTC+0). No other test writes data in 2022–2023,
 * so period totals are exact. Queries that list every product (slow movers,
 * sell-through, restock, categories, staff) are checked on this fixture's
 * rows only.
 *
 * Expected figures (pesewas). Products: selling / cost
 *   Blender 10000/6000 · Kettle 5000/3000 · Iron 8000/4000 (Kitchen)
 *   Lotion 2000/1500 · Fan 20000/12000 · Umbrella 2500/1000 (Beauty)
 * Umbrella (seasonal): 30 received 1 Mar 2022; sold 8 + 6 in Apr, 8 in May,
 *   1 in Aug 2022 → 7 left. On 1 Mar 2023 last year's coming 90 days
 *   (1 Mar–30 May 2022) sold 22, about 3.9× its normal pace.
 * Heater (seasonal, peak outside the look-ahead): 12 received 1 Jun 2022;
 *   sold 5 + 3 in Jul, 1 in Oct 2022 → 3 left. Its July peak is outside the
 *   default 90-day look-ahead, inside a 150-day one.
 * Stock-ins: 15 Dec 2022 Blender 50, Kettle 40, Lotion 100, Fan 10, Iron 5;
 *            10 Feb 2023 Blender 20.
 * Sales:
 *   D1 20 Dec 2022  S1  Blender 2, Kettle 1                     total  25000 cost 15000
 *   J1  5 Jan 2023  S1  Blender 3, Kettle 2                     total  40000 cost 24000
 *   J2 31 Jan 23:59:59 S2  Lotion 10, discount 1000             total  19000 cost 15000
 *   J3 20 Jan 2023  S1  Blender 5 — VOIDED by the manager on 21 Jan
 *   J4 25 Jan 2023  S1  Iron 5 (sells out)                      total  40000 cost 20000
 *   F1  1 Feb 00:00:00 S2  Blender 1, Lotion 5, discount 2000   total  18000 cost 13500
 *   F2 14 Feb 2023  Manager  Blender 10                         total 100000 cost 60000
 *   F3 27 Feb 2023  S1  Kettle 1                                total   5000 cost  3000
 */

const testUrl = getTestDatabaseUrl();
process.env.DATABASE_URL = testUrl;
vi.mock("server-only", () => ({}));

// Every role that can open reports can also see profit today, so to prove
// that profit is stripped on the server this file can take report.profit and
// product.cost.view away from the Viewer.
const perms = vi.hoisted(() => ({ hideProfitFromViewer: false }));
vi.mock("@/lib/permissions", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/permissions")>();
  return {
    ...actual,
    can: (...[access, permission]: Parameters<typeof actual.can>) =>
      perms.hideProfitFromViewer &&
      access?.role === "VIEWER" &&
      (permission === "report.profit" || permission === "product.cost.view")
        ? false
        : actual.can(access, permission),
  };
});

const reports = await import("@/server/queries/reports");
const { ForbiddenError } = await import("@/lib/permissions");
const { getPeriodRange } = await import("@/lib/dates");
const { createProduct } = await import("@/server/services/products");
const { receiveStock } = await import("@/server/services/stock-in");
const { recordSale, voidSale } = await import("@/server/services/sales");

const TZ = "Africa/Accra";
const run = randomUUID().slice(0, 8);
const NOW = new Date("2023-03-01T00:00:00Z");
const at = (iso: string) => new Date(iso);
const period = (from: string, to: string) => getPeriodRange("custom", TZ, { from, to });
const ctx = (role: Role) => ({ ...roleAccess(role), timeZone: TZ, now: NOW });

const JAN = period("2023-01-01", "2023-01-31");
const FEB = period("2023-02-01", "2023-02-28");
const JAN_FEB = period("2023-01-01", "2023-02-28");

let prisma: PrismaClient;
const users: Record<"owner" | "manager" | "s1" | "s2" | "viewer", string> = {
  owner: "",
  manager: "",
  s1: "",
  s2: "",
  viewer: "",
};
const ids: Record<
  "blender" | "kettle" | "iron" | "lotion" | "fan" | "umbrella" | "heater",
  string
> = {
  blender: "",
  kettle: "",
  iron: "",
  lotion: "",
  fan: "",
  umbrella: "",
  heater: "",
};
let kitchenId = "";
let beautyId = "";
const name = (product: keyof typeof ids) =>
  `RPT ${run} ${product[0]!.toUpperCase()}${product.slice(1)}`;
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
          name: `RPT ${run} ${key}`,
          email: `rpt-${key}-${run}@test.local`,
          passwordHash: "x",
          role,
          mustChangePassword: false,
        },
      })
    ).id;
  };
  await user("owner", "OWNER");
  await user("manager", "MANAGER");
  await user("s1", "SALES");
  await user("s2", "SALES");
  await user("viewer", "VIEWER");

  await prisma.$transaction(
    async (tx) => {
      kitchenId = (await tx.category.create({ data: { name: `RPT ${run} Kitchen` } })).id;
      beautyId = (await tx.category.create({ data: { name: `RPT ${run} Beauty` } })).id;
      const product = async (
        key: keyof typeof ids,
        sellingPrice: number,
        costPrice: number,
        categoryId: string,
      ) => {
        ids[key] = (
          await createProduct(tx, {
            name: name(key),
            sellingPrice,
            costPrice,
            categoryId,
            createdById: users.owner,
          })
        ).id;
      };
      await product("blender", 10000, 6000, kitchenId);
      await product("kettle", 5000, 3000, kitchenId);
      await product("iron", 8000, 4000, kitchenId);
      await product("lotion", 2000, 1500, beautyId);
      await product("fan", 20000, 12000, beautyId);
      await product("umbrella", 2500, 1000, beautyId);
      await product("heater", 30000, 20000, beautyId);

      await receiveStock(tx, {
        items: [
          { productId: ids.blender, quantity: 50, unitCost: 6000 },
          { productId: ids.kettle, quantity: 40, unitCost: 3000 },
          { productId: ids.lotion, quantity: 100, unitCost: 1500 },
          { productId: ids.fan, quantity: 10, unitCost: 12000 },
          { productId: ids.iron, quantity: 5, unitCost: 4000 },
        ],
        updateCostPrice: false,
        receivedById: users.manager,
        receivedAt: at("2022-12-15T10:00:00Z"),
      });

      const sell = (
        soldById: string,
        soldAt: string,
        items: [keyof typeof ids, number][],
        discount = 0,
      ) =>
        recordSale(tx, {
          items: items.map(([key, quantity]) => ({ productId: ids[key], quantity })),
          soldById,
          soldAt: at(soldAt),
          discount,
          timeZone: TZ,
        });

      // Umbrella's season, a year before the fixture's "now".
      await receiveStock(tx, {
        items: [{ productId: ids.umbrella, quantity: 30, unitCost: 1000 }],
        updateCostPrice: false,
        receivedById: users.manager,
        receivedAt: at("2022-03-01T09:00:00Z"),
      });
      await sell(users.s2, "2022-04-10T10:00:00Z", [["umbrella", 8]]);
      await sell(users.s2, "2022-04-20T10:00:00Z", [["umbrella", 6]]);
      await sell(users.s2, "2022-05-05T10:00:00Z", [["umbrella", 8]]);
      await sell(users.s2, "2022-08-10T10:00:00Z", [["umbrella", 1]]);
      // The heater's July peak, outside the 90-day look-ahead from 1 Mar 2023.
      await receiveStock(tx, {
        items: [{ productId: ids.heater, quantity: 12, unitCost: 20000 }],
        updateCostPrice: false,
        receivedById: users.manager,
        receivedAt: at("2022-06-01T09:00:00Z"),
      });
      await sell(users.s2, "2022-07-10T10:00:00Z", [["heater", 5]]);
      await sell(users.s2, "2022-07-20T10:00:00Z", [["heater", 3]]);
      await sell(users.s2, "2022-10-05T10:00:00Z", [["heater", 1]]);

      await sell(users.s1, "2022-12-20T10:00:00Z", [
        ["blender", 2],
        ["kettle", 1],
      ]);
      await sell(users.s1, "2023-01-05T09:00:00Z", [
        ["blender", 3],
        ["kettle", 2],
      ]);
      await sell(users.s2, "2023-01-31T23:59:59Z", [["lotion", 10]], 1000);
      const voided = await sell(users.s1, "2023-01-20T12:00:00Z", [["blender", 5]]);
      await voidSale(tx, {
        saleId: voided.id,
        reason: "Customer changed mind",
        voidedById: users.manager,
        voidedAt: at("2023-01-21T09:00:00Z"),
      });
      await sell(users.s1, "2023-01-25T11:00:00Z", [["iron", 5]]);
      await sell(
        users.s2,
        "2023-02-01T00:00:00Z",
        [
          ["blender", 1],
          ["lotion", 5],
        ],
        2000,
      );
      await receiveStock(tx, {
        items: [{ productId: ids.blender, quantity: 20, unitCost: 6000 }],
        updateCostPrice: false,
        receivedById: users.manager,
        receivedAt: at("2023-02-10T10:00:00Z"),
      });
      await sell(users.manager, "2023-02-14T15:00:00Z", [["blender", 10]]);
      await sell(users.s1, "2023-02-27T16:00:00Z", [["kettle", 1]]);

      const request = (
        requestedAt: string,
        item: { productId: string } | { itemName: string },
        quantityWanted: number | null,
        status: "PENDING" | "COMING_SOON" | "IN_STOCK" | "NOT_AVAILABLE" = "PENDING",
      ) =>
        tx.customerRequest.create({
          data: {
            productId: "productId" in item ? item.productId : null,
            itemName:
              "productId" in item
                ? name(nameOf(item.productId) as keyof typeof ids)
                : item.itemName,
            quantityWanted,
            status,
            requestedAt: at(requestedAt),
            loggedById: users.s1,
          },
        });
      await request("2023-01-10T10:00:00Z", { productId: ids.iron }, 2);
      // Coming soon still counts as open.
      await request("2023-02-05T10:00:00Z", { productId: ids.iron }, 1, "COMING_SOON");
      await request("2023-02-20T10:00:00Z", { productId: ids.iron }, null);
      await request("2023-02-10T10:00:00Z", { itemName: `Rice cooker ${run}` }, 3);
      await request("2023-02-12T10:00:00Z", { itemName: `rice  COOKER ${run}` }, 1);
      await request("2023-02-15T10:00:00Z", { itemName: `Rice cooker ${run}` }, null, "IN_STOCK");
      await request("2023-01-15T10:00:00Z", { itemName: `Air fryer ${run}` }, null);
      await request("2023-02-25T10:00:00Z", { productId: ids.blender }, 1, "NOT_AVAILABLE");
      // Outside every period below except the December ones.
      await request("2022-12-01T10:00:00Z", { itemName: `Air fryer ${run}` }, 4);
    },
    { timeout: 30_000 },
  );
});

afterAll(async () => {
  await prisma.$disconnect();
});

// ---------------------------------------------------------------------------

describe("getKpis", () => {
  it("compares February with January (after discounts, voided sale excluded)", async () => {
    const kpis = await reports.getKpis(FEB, ctx("OWNER"));
    expect(kpis.previousRange).toEqual(JAN);
    expect(kpis.revenue).toEqual({ value: 123000, previous: 99000, changePct: 24.2 });
    expect(kpis.salesCount).toEqual({ value: 3, previous: 3, changePct: 0 });
    expect(kpis.itemsSold).toEqual({ value: 17, previous: 20, changePct: -15 });
    expect(kpis.grossProfit).toEqual({ value: 46500, previous: 40000, changePct: 16.3 });
    expect(kpis.grossMarginPct).toBe(37.8);
  });

  it("puts a sale at 23:59:59 on 31 Jan in January and one at 00:00 on 1 Feb in February", async () => {
    const lastDay = await reports.getKpis(period("2023-01-31", "2023-01-31"), ctx("OWNER"));
    expect(lastDay.revenue.value).toBe(19000);
    expect(lastDay.previousRange).toEqual(period("2023-01-30", "2023-01-30"));
    const firstDay = await reports.getKpis(period("2023-02-01", "2023-02-01"), ctx("OWNER"));
    expect(firstDay.revenue).toEqual({ value: 18000, previous: 19000, changePct: -5.3 });
  });

  it("shows no change percentage when the previous period had nothing", async () => {
    const dec = await reports.getKpis(period("2022-12-01", "2022-12-31"), ctx("VIEWER"));
    expect(dec.revenue).toEqual({ value: 25000, previous: 0, changePct: null });
    expect(dec.grossProfit).toEqual({ value: 10000, previous: 0, changePct: null });
  });
});

describe("getRevenueTrend", () => {
  it("fills empty months with zero", async () => {
    const trend = await reports.getRevenueTrend(
      period("2022-11-01", "2023-03-31"),
      "month",
      ctx("OWNER"),
    );
    expect(trend).toEqual([
      { key: "2022-11", revenue: 0, salesCount: 0 },
      { key: "2022-12", revenue: 25000, salesCount: 1 },
      { key: "2023-01", revenue: 99000, salesCount: 3 },
      { key: "2023-02", revenue: 123000, salesCount: 3 },
      { key: "2023-03", revenue: 0, salesCount: 0 },
    ]);
  });

  it("fills empty days with zero, by business day", async () => {
    const trend = await reports.getRevenueTrend(FEB, "day", ctx("OWNER"));
    expect(trend).toHaveLength(28);
    expect(trend.filter((p) => p.revenue > 0)).toEqual([
      { key: "2023-02-01", revenue: 18000, salesCount: 1 },
      { key: "2023-02-14", revenue: 100000, salesCount: 1 },
      { key: "2023-02-27", revenue: 5000, salesCount: 1 },
    ]);
    const edge = await reports.getRevenueTrend(
      period("2023-01-30", "2023-02-01"),
      "day",
      ctx("OWNER"),
    );
    expect(edge.map((p) => p.revenue)).toEqual([0, 19000, 18000]);
  });
});

describe("getBestSellers", () => {
  it("ranks by quantity with revenue, profit (before discounts), margin and share", async () => {
    const rows = await reports.getBestSellers(JAN_FEB, { sortBy: "quantity" }, ctx("OWNER"));
    expect(rows.map((r) => [r.rank, nameOf(r.productId)])).toEqual([
      [1, "lotion"],
      [2, "blender"],
      [3, "iron"],
      [4, "kettle"],
    ]);
    expect(rows[0]).toEqual({
      rank: 1,
      productId: ids.lotion,
      name: name("lotion"),
      sku: expect.any(String),
      categoryName: `RPT ${run} Beauty`,
      units: 15,
      revenue: 30000,
      sharePct: 13.3,
      profit: 7500,
      marginPct: 25,
    });
    expect(rows[1]).toMatchObject({
      units: 14,
      revenue: 140000,
      profit: 56000,
      marginPct: 40,
      sharePct: 62.2,
    });
    expect(rows[2]).toMatchObject({
      units: 5,
      revenue: 40000,
      profit: 20000,
      marginPct: 50,
      sharePct: 17.8,
    });
    expect(rows[3]).toMatchObject({
      units: 3,
      revenue: 15000,
      profit: 6000,
      marginPct: 40,
      sharePct: 6.7,
    });
    // Line totals are before discounts: 225000 − 222000 (sale totals) = the 3000 of discounts.
    expect(rows.reduce((sum, r) => sum + r.revenue, 0)).toBe(225000);
  });

  it("ranks by revenue and by profit, and honours the limit", async () => {
    const byRevenue = await reports.getBestSellers(JAN_FEB, { sortBy: "revenue" }, ctx("OWNER"));
    expect(byRevenue.map((r) => nameOf(r.productId))).toEqual([
      "blender",
      "iron",
      "lotion",
      "kettle",
    ]);
    const byProfit = await reports.getBestSellers(
      JAN_FEB,
      { sortBy: "profit", limit: 2 },
      ctx("MANAGER"),
    );
    expect(byProfit.map((r) => [nameOf(r.productId), r.profit])).toEqual([
      ["blender", 56000],
      ["iron", 20000],
    ]);
  });

  it("filters by category; shares are of that category's revenue", async () => {
    const rows = await reports.getBestSellers(
      JAN_FEB,
      { sortBy: "revenue", categoryId: kitchenId },
      ctx("OWNER"),
    );
    expect(rows.map((r) => [nameOf(r.productId), r.sharePct])).toEqual([
      ["blender", 71.8],
      ["iron", 20.5],
      ["kettle", 7.7],
    ]);
  });

  it("doesn't count the voided sale", async () => {
    const jan = await reports.getBestSellers(JAN, { sortBy: "quantity" }, ctx("OWNER"));
    expect(jan.find((r) => r.productId === ids.blender)?.units).toBe(3);
  });
});

describe("getSlowMovers", () => {
  it("lists in-stock products that sold ≤ maxUnits, longest idle first", async () => {
    const rows = mine(await reports.getSlowMovers(FEB, { maxUnits: 1 }, ctx("OWNER")));
    expect(rows).toEqual([
      {
        productId: ids.umbrella,
        name: name("umbrella"),
        sku: expect.any(String),
        categoryName: `RPT ${run} Beauty`,
        inStock: 7,
        unitsSold: 0,
        lastSoldAt: at("2022-08-10T10:00:00Z"),
        daysSince: 203,
        stockValueAtCost: 7000,
      },
      {
        productId: ids.heater,
        name: name("heater"),
        sku: expect.any(String),
        categoryName: `RPT ${run} Beauty`,
        inStock: 3,
        unitsSold: 0,
        lastSoldAt: at("2022-10-05T10:00:00Z"),
        daysSince: 147,
        stockValueAtCost: 60000,
      },
      {
        productId: ids.fan,
        name: name("fan"),
        sku: expect.any(String),
        categoryName: `RPT ${run} Beauty`,
        inStock: 10,
        unitsSold: 0,
        lastSoldAt: null,
        daysSince: 76, // never sold: since it arrived on 15 Dec
        stockValueAtCost: 120000,
      },
      {
        productId: ids.kettle,
        name: name("kettle"),
        sku: expect.any(String),
        categoryName: `RPT ${run} Kitchen`,
        inStock: 36,
        unitsSold: 1,
        lastSoldAt: at("2023-02-27T16:00:00Z"),
        daysSince: 2,
        stockValueAtCost: 108000,
      },
    ]);
  });

  it("leaves out sold-out products and respects the category filter", async () => {
    const rows = mine(
      await reports.getSlowMovers(JAN_FEB, { maxUnits: 100, categoryId: kitchenId }, ctx("OWNER")),
    );
    // Iron sold out; the Fan is in Beauty. Blender last sold 14 Feb, Kettle 27 Feb.
    expect(rows.map((r) => [nameOf(r.productId), r.daysSince])).toEqual([
      ["blender", 15],
      ["kettle", 2],
    ]);
  });
});

describe("getSellThrough", () => {
  it("is units sold ÷ (opening stock + units received) per product", async () => {
    const rows = mine(await reports.getSellThrough(JAN_FEB, {}, ctx("VIEWER")));
    expect(
      rows.map((r) => [
        nameOf(r.productId),
        r.openingStock,
        r.unitsReceived,
        r.unitsSold,
        r.sellThroughPct,
      ]),
    ).toEqual([
      ["iron", 5, 0, 5, 100],
      ["blender", 48, 20, 14, 20.6],
      ["lotion", 100, 0, 15, 15],
      ["kettle", 39, 0, 3, 7.7],
      ["fan", 10, 0, 0, 0],
      ["heater", 3, 0, 0, 0],
      ["umbrella", 7, 0, 0, 0],
    ]);
  });

  it("counts stock received during the period", async () => {
    const dec = mine(
      await reports.getSellThrough(period("2022-12-01", "2022-12-31"), {}, ctx("OWNER")),
    );
    expect(dec.find((r) => r.productId === ids.blender)).toMatchObject({
      openingStock: 0,
      unitsReceived: 50,
      unitsSold: 2,
      sellThroughPct: 4,
    });
  });
});

describe("getMonthlySummary", () => {
  it("summarises each month after discounts, with empty months as zero", async () => {
    const summary = await reports.getMonthlySummary(
      period("2022-12-01", "2023-03-31"),
      ctx("OWNER"),
    );
    expect(summary.months).toEqual([
      {
        month: "2022-12",
        salesCount: 1,
        units: 3,
        revenue: 25000,
        discounts: 0,
        cogs: 15000,
        grossProfit: 10000,
        marginPct: 40,
      },
      {
        month: "2023-01",
        salesCount: 3,
        units: 20,
        revenue: 99000,
        discounts: 1000,
        cogs: 59000,
        grossProfit: 40000,
        marginPct: 40.4,
      },
      {
        month: "2023-02",
        salesCount: 3,
        units: 17,
        revenue: 123000,
        discounts: 2000,
        cogs: 76500,
        grossProfit: 46500,
        marginPct: 37.8,
      },
      {
        month: "2023-03",
        salesCount: 0,
        units: 0,
        revenue: 0,
        discounts: 0,
        cogs: 0,
        grossProfit: 0,
        marginPct: null,
      },
    ]);
    expect(summary.totals).toEqual({
      salesCount: 7,
      units: 40,
      revenue: 247000,
      discounts: 3000,
      cogs: 150500,
      grossProfit: 96500,
      marginPct: 39.1,
    });
  });
});

describe("getSeasonality", () => {
  it("gives units per product per month for a year", async () => {
    const { months, rows } = await reports.getSeasonality({ year: 2023 }, {}, ctx("OWNER"));
    expect(months).toHaveLength(12);
    expect(months[0]).toBe("2023-01");
    expect(months[11]).toBe("2023-12");
    const zeros = (n: number) => Array.from({ length: n }, () => 0);
    expect(mine(rows).map((r) => [nameOf(r.productId), r.units, r.total])).toEqual([
      ["lotion", [10, 5, ...zeros(10)], 15],
      ["blender", [3, 11, ...zeros(10)], 14],
      ["iron", [5, 0, ...zeros(10)], 5],
      ["kettle", [2, 1, ...zeros(10)], 3],
    ]);

    const y2022 = await reports.getSeasonality(
      { year: 2022 },
      { categoryId: kitchenId },
      ctx("OWNER"),
    );
    expect(mine(y2022.rows).map((r) => [nameOf(r.productId), r.units[11], r.total])).toEqual([
      ["blender", 2, 2],
      ["kettle", 1, 1],
    ]);
  });

  it("covers the last 12 months up to now", async () => {
    const { months, rows } = await reports.getSeasonality("last12Months", {}, ctx("OWNER"));
    expect(months[0]).toBe("2022-04");
    expect(months[11]).toBe("2023-03");
    expect(
      mine(rows)
        .find((r) => r.productId === ids.blender)
        ?.units.slice(8, 11),
    ).toEqual([2, 3, 11]);
  });
});

describe("getCategoryPerformance", () => {
  it("adds up products per category (before discounts)", async () => {
    const rows = (await reports.getCategoryPerformance(JAN_FEB, ctx("OWNER"))).filter(
      (r) => r.categoryId === kitchenId || r.categoryId === beautyId,
    );
    expect(rows).toEqual([
      {
        categoryId: kitchenId,
        name: `RPT ${run} Kitchen`,
        productsSold: 3,
        units: 22,
        revenue: 195000,
        sharePct: 86.7,
        profit: 82000,
        marginPct: 42.1,
      },
      {
        categoryId: beautyId,
        name: `RPT ${run} Beauty`,
        productsSold: 1,
        units: 15,
        revenue: 30000,
        sharePct: 13.3,
        profit: 7500,
        marginPct: 25,
      },
    ]);
  });

  it("lists active categories without sales as zero", async () => {
    const rows = await reports.getCategoryPerformance(
      period("2023-03-01", "2023-03-31"),
      ctx("OWNER"),
    );
    expect(rows.find((r) => r.categoryId === kitchenId)).toMatchObject({
      units: 0,
      revenue: 0,
      sharePct: null,
      profit: 0,
      marginPct: null,
    });
  });
});

describe("getMostRequested", () => {
  it("groups open requests by item (same grouping as the requests list)", async () => {
    const rows = await reports.getMostRequested(JAN_FEB, {}, ctx("VIEWER"));
    expect(
      rows.map((r) => [r.itemName, r.requests, r.quantityWanted, r.inCatalogue, r.inStock]),
    ).toEqual([
      [name("iron"), 3, 3, true, 0],
      [`Rice cooker ${run}`, 2, 4, false, null],
      [`Air fryer ${run}`, 1, 0, false, null],
    ]);
    expect(rows[0]).toMatchObject({
      key: `product:${ids.iron}`,
      productId: ids.iron,
      lastRequestedAt: at("2023-02-20T10:00:00Z"),
      statusCounts: { PENDING: 2, REVIEWING: 0, COMING_SOON: 1, IN_STOCK: 0, NOT_AVAILABLE: 0 },
    });
  });

  it("can include every status and filter by one", async () => {
    const all = await reports.getMostRequested(JAN_FEB, { status: "ALL" }, ctx("OWNER"));
    expect(all.map((r) => [r.key, r.requests])).toEqual([
      [`product:${ids.iron}`, 3], // tie on 3: the most recent first
      [`text:rice cooker ${run}`, 3],
      [`product:${ids.blender}`, 1], // tie on 1: 25 Feb before 15 Jan
      [`text:air fryer ${run}`, 1],
    ]);
    expect(all[1]!.statusCounts).toEqual({
      PENDING: 2,
      REVIEWING: 0,
      COMING_SOON: 0,
      IN_STOCK: 1,
      NOT_AVAILABLE: 0,
    });
    const dismissed = await reports.getMostRequested(
      JAN_FEB,
      { status: "NOT_AVAILABLE" },
      ctx("OWNER"),
    );
    expect(dismissed.map((r) => r.key)).toEqual([`product:${ids.blender}`]);
  });

  it("Sales Staff can't read it", async () => {
    expect(await rejection(reports.getMostRequested(JAN_FEB, {}, ctx("SALES")))).toBeInstanceOf(
      ForbiddenError,
    );
  });
});

describe("getRestockSuggestions", () => {
  const fixtureRows = async () =>
    (await reports.getRestockSuggestions(ctx("OWNER"))).filter(
      (r) => (r.productId && Object.values(ids).includes(r.productId)) || r.key.endsWith(` ${run}`),
    );

  it("scores the last 60 days, looks ahead to last year's season and suggests an action", async () => {
    const fixture = await fixtureRows();
    expect(
      fixture.map((r) => [
        r.name,
        r.score,
        r.unitsSold,
        r.stockLeft,
        r.daysLeft,
        r.openRequests,
        r.action,
      ]),
    ).toEqual([
      [name("iron"), 67, 5, 0, 0, 3, "IMPORT_MORE"], // sold out and still asked for
      [name("umbrella"), 66, 0, 7, 28, 0, "SEASONAL"], // quiet now, but last year's Apr–May peak
      [name("lotion"), 50, 15, 85, 340, 0, "HOLD"],
      [name("blender"), 47, 14, 54, 231, 0, "HOLD"], // sells well, but restocked on 10 Feb
      [`Rice cooker ${run}`, 43, 0, 0, 0, 2, "HOLD"], // not carried; 2 open requests
      [`Air fryer ${run}`, 37, 0, 0, 0, 1, "HOLD"], // the December request is outside 60 days
      [name("kettle"), 10, 3, 36, 720, 0, "CONSIDER_STOPPING"],
      [name("heater"), 0, 0, 3, null, 0, "HOLD"], // would be "Stop", but July was a peak
      [name("fan"), 0, 0, 10, null, 0, "CONSIDER_STOPPING"], // never sold
    ]);
    expect(fixture[0]).toMatchObject({
      inCatalogue: true,
      sku: expect.any(String),
      scarcity: 1,
      demand: 1,
      season: null,
    });
    expect(fixture[4]).toMatchObject({ productId: null, inCatalogue: false, sku: null });
  });

  it("explains each suggestion and labels the seasonal one", async () => {
    const fixture = await fixtureRows();
    expect(fixture.map((r) => [r.actionLabel, r.reason])).toEqual([
      ["Import more", "Sold 5 in the last 60 days, out of stock, 3 open requests"],
      [
        "Seasonal — import before April",
        "Sold 22 in Apr–May last year (about 3.9× its normal pace); 7 in stock",
      ],
      // With only Dec–Feb history, January and February count as peaks too.
      [
        "Seasonal — next peak January",
        "Sold 15 in Jan–Feb 2023; next peak in Jan — 15 sold in the last 60 days, 85 in stock (~340 days)",
      ],
      [
        "Seasonal — next peak February",
        "Sold 11 in Feb 2023; next peak in Feb — 14 sold in the last 60 days, 54 in stock (~231 days)",
      ],
      [
        "Hold",
        "No sales in the last 60 days, not carried, 2 open requests; too few requests to import yet",
      ],
      [
        "Hold",
        "No sales in the last 60 days, not carried, 1 open request; too few requests to import yet",
      ],
      ["Consider stopping", "Sold 3 in the last 60 days, 36 in stock (~720 days), nobody asking"],
      [
        "Seasonal — next peak July",
        "Sold 8 in Jul 2022; next peak in Jul — none sold in 60 days, 3 in stock",
      ],
      ["Consider stopping", "No sales in the last 60 days, 10 in stock, nobody asking"],
    ]);
    expect(fixture.find((r) => r.productId === ids.heater)).toMatchObject({
      season: null,
      yearlyPeak: {
        peakFrom: "2022-07",
        peakTo: "2022-07", // October's 1 isn't a peak month
        peakUnits: 8,
        normalMonthly: 0.8,
        nextPeak: "2023-07",
      },
    });
    expect(fixture[1]).toMatchObject({
      expectedUnits: 15, // 22 in 90 days ≈ 15 per 60 days
      season: {
        upcomingUnits: 22,
        normalUnits: 5.7,
        ratio: 3.9,
        peakFrom: "2022-04",
        peakTo: "2022-05",
        peakUnits: 22,
      },
    });
  });

  it("looks ahead by the import lead time: a 150-day lead time reaches the heater's July", async () => {
    const rows = await reports.getRestockSuggestions(ctx("OWNER"), { leadTimeDays: 150 });
    expect(rows.find((r) => r.productId === ids.heater)).toMatchObject({
      action: "SEASONAL",
      actionLabel: "Seasonal — import before July",
      reason: "Sold 8 in Jul last year (about 2.2× its normal pace); 3 in stock",
      expectedUnits: 3, // 8 in 150 days ≈ 3 per 60 days
      season: { lookaheadDays: 150, upcomingUnits: 8, peakFrom: "2022-07", peakTo: "2022-07" },
    });
    expect(reports.seasonWindows(NOW, TZ, 150).upcoming).toEqual({
      start: at("2022-03-01T00:00:00Z"),
      end: at("2022-07-29T00:00:00Z"),
    });
  });

  it("uses the 90 days from today's date last year, and the 12 complete months before this one", () => {
    const { upcoming, year, months } = reports.seasonWindows(NOW, TZ);
    expect(months).toEqual({
      start: at("2022-03-01T00:00:00Z"),
      end: at("2023-03-01T00:00:00Z"),
    });
    expect(upcoming).toEqual({
      start: at("2022-03-01T00:00:00Z"),
      end: at("2022-05-30T00:00:00Z"),
    });
    expect(reports.seasonWindows(at("2026-12-01T10:00:00Z"), TZ).upcoming).toEqual({
      start: at("2025-12-01T00:00:00Z"),
      end: at("2026-03-01T00:00:00Z"),
    });
    expect(year).toEqual({ start: at("2022-03-01T00:00:00Z"), end: NOW });
  });
});

describe("getStaffActivity", () => {
  it("counts each person's sales, revenue and voids (report.staff)", async () => {
    const rows = (await reports.getStaffActivity(JAN_FEB, ctx("MANAGER"))).filter((r) =>
      Object.values(users).includes(r.userId),
    );
    const by = (id: string) => rows.find((r) => r.userId === id);
    expect(rows.map((r) => r.userId)).toEqual([
      users.manager,
      users.s1,
      users.s2,
      users.owner, // no sales, but can sell; the Viewer is left out
    ]);
    expect(by(users.manager)).toMatchObject({
      role: "MANAGER",
      salesCount: 1,
      itemsSold: 10,
      revenue: 100000,
      voidedSales: 0,
      voidsPerformed: 1,
    });
    expect(by(users.s1)).toMatchObject({
      salesCount: 3,
      itemsSold: 11,
      revenue: 85000,
      voidedSales: 1,
      voidedAmount: 50000,
      voidsPerformed: 0,
    });
    expect(by(users.s2)).toMatchObject({
      salesCount: 2,
      itemsSold: 16,
      revenue: 37000,
      voidedSales: 0,
    });
    expect(by(users.owner)).toMatchObject({ salesCount: 0, revenue: 0, voidsPerformed: 0 });
  });

  it("needs report.staff: the Viewer and Sales Staff are refused", async () => {
    for (const role of ["VIEWER", "SALES"] as const) {
      expect(await rejection(reports.getStaffActivity(JAN_FEB, ctx(role)))).toBeInstanceOf(
        ForbiddenError,
      );
    }
  });
});

describe("permissions", () => {
  it("Sales Staff can't run any report", async () => {
    const calls = [
      reports.getKpis(FEB, ctx("SALES")),
      reports.getRevenueTrend(FEB, "day", ctx("SALES")),
      reports.getBestSellers(FEB, {}, ctx("SALES")),
      reports.getSlowMovers(FEB, {}, ctx("SALES")),
      reports.getSellThrough(FEB, {}, ctx("SALES")),
      reports.getMonthlySummary(FEB, ctx("SALES")),
      reports.getSeasonality({ year: 2023 }, {}, ctx("SALES")),
      reports.getCategoryPerformance(FEB, ctx("SALES")),
      reports.getRestockSuggestions(ctx("SALES")),
    ];
    for (const call of calls) expect(await rejection(call)).toBeInstanceOf(ForbiddenError);
  });

  describe("a role with revenue reports but no profit/cost access", () => {
    const viewer = ctx("VIEWER");
    const withoutProfit = async <T>(fn: () => Promise<T>): Promise<T> => {
      perms.hideProfitFromViewer = true;
      try {
        return await fn();
      } finally {
        perms.hideProfitFromViewer = false;
      }
    };
    const PROFIT_KEYS = [
      "profit",
      "marginPct",
      "grossProfit",
      "grossMarginPct",
      "cogs",
      "stockValueAtCost",
    ];
    const expectNoProfit = (value: object) => {
      for (const key of PROFIT_KEYS) expect(value).not.toHaveProperty(key);
    };

    it("gets the same revenue and units, with profit and cost removed", async () => {
      const kpis = await withoutProfit(() => reports.getKpis(FEB, viewer));
      expect(kpis.revenue.value).toBe(123000);
      expectNoProfit(kpis);

      const best = await withoutProfit(() => reports.getBestSellers(JAN_FEB, {}, viewer));
      expect(best[0]).toMatchObject({ units: 15, revenue: 30000, sharePct: 13.3 });
      best.forEach(expectNoProfit);

      const slow = mine(
        await withoutProfit(() => reports.getSlowMovers(FEB, { maxUnits: 1 }, viewer)),
      );
      expect(slow).toHaveLength(4);
      slow.forEach(expectNoProfit);

      const monthly = await withoutProfit(() => reports.getMonthlySummary(JAN_FEB, viewer));
      expect(monthly.months[1]).toEqual({
        month: "2023-02",
        salesCount: 3,
        units: 17,
        revenue: 123000,
        discounts: 2000,
      });
      expectNoProfit(monthly.totals);

      const categories = await withoutProfit(() => reports.getCategoryPerformance(JAN_FEB, viewer));
      categories.forEach(expectNoProfit);
      // The real matrix still gives the Viewer profit.
      expect((await reports.getBestSellers(JAN_FEB, {}, viewer))[0]).toHaveProperty("profit", 7500);
    });

    it("can't sort best sellers by profit", async () => {
      expect(
        await withoutProfit(() =>
          rejection(reports.getBestSellers(JAN_FEB, { sortBy: "profit" }, viewer)),
        ),
      ).toBeInstanceOf(ForbiddenError);
    });
  });
});
