import { randomUUID } from "node:crypto";

import { PrismaClient, type Role } from "@prisma/client";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import { getTestDatabaseUrl } from "./test-env";
import { roleAccess } from "@/lib/permissions";

/**
 * The Daily report (end-of-day closing sheet) against its own fixture on
 * 15 Jun 2018 (Africa/Accra, UTC+0). No other test writes data in 2018.
 *
 *   A 10:00     S1  Cash          Blender 2                     total 20000
 *   B 12:00     S2  MoMo          Kettle 3, discount 1000       total 14000
 *   C 14:00     S1  MoMo          Blender 1, Kettle 1           total 15000
 *   V 15:00     S2  Cash          Blender 4 — VOIDED            total 40000
 *   14 Jun 23:59:59 and 16 Jun 00:00:00: one Kettle each (other days, Cash)
 *   17 Jun 09:00  S2  Card (an old method, from before Cash/MoMo only)  Kettle 2  total 10000
 *   17 Jun 10:00  S1  Cash  Blender 1  total 10000
 */

const testUrl = getTestDatabaseUrl();
process.env.DATABASE_URL = testUrl;
vi.mock("server-only", () => ({}));

const reports = await import("@/server/queries/reports");
const { ForbiddenError } = await import("@/lib/permissions");
const { getPeriodRange } = await import("@/lib/dates");
const { reportBySlug, parseReportParams } = await import("@/lib/reports");
const { loadReport } = await import("@/server/reports/load-report");
const { createProduct } = await import("@/server/services/products");
const { receiveStock } = await import("@/server/services/stock-in");
const { recordSale, voidSale } = await import("@/server/services/sales");

const TZ = "Africa/Accra";
const run = randomUUID().slice(0, 8);
const DAY = getPeriodRange("custom", TZ, { from: "2018-06-15", to: "2018-06-15" });
const ctx = (role: Role) => ({
  ...roleAccess(role),
  timeZone: TZ,
  now: new Date("2018-07-01T10:00:00Z"),
});

let prisma: PrismaClient;
const users = { owner: "", s1: "", s2: "" };
const ids = { blender: "", kettle: "" };
const voidedReceipt = { value: "" };

beforeAll(async () => {
  prisma = new PrismaClient({ datasourceUrl: testUrl });
  for (const [key, role] of [
    ["owner", "OWNER"],
    ["s1", "SALES"],
    ["s2", "SALES"],
  ] as const) {
    users[key] = (
      await prisma.user.create({
        data: {
          name: `DAY ${run} ${key}`,
          email: `day-${key}-${run}@test.local`,
          passwordHash: "x",
          role,
          mustChangePassword: false,
        },
      })
    ).id;
  }
  await prisma.$transaction(
    async (tx) => {
      ids.blender = (
        await createProduct(tx, {
          name: `DAY ${run} Blender`,
          sellingPrice: 10000,
          createdById: users.owner,
        })
      ).id;
      ids.kettle = (
        await createProduct(tx, {
          name: `DAY ${run} Kettle`,
          sellingPrice: 5000,
          createdById: users.owner,
        })
      ).id;
      await receiveStock(tx, {
        items: [
          { productId: ids.blender, quantity: 20 },
          { productId: ids.kettle, quantity: 20 },
        ],
        receivedById: users.owner,
        receivedAt: new Date("2018-06-01T09:00:00Z"),
      });
      const sell = (
        soldById: string,
        soldAt: string,
        // Old methods too: the service records history as given (only createSale limits new sales).
        paymentMethod: "CASH" | "MOBILE_MONEY" | "CARD",
        items: [keyof typeof ids, number][],
        discount = 0,
      ) =>
        recordSale(tx, {
          items: items.map(([key, quantity]) => ({ productId: ids[key], quantity })),
          soldById,
          soldAt: new Date(soldAt),
          paymentMethod,
          discount,
          timeZone: TZ,
        });
      await sell(users.s1, "2018-06-14T23:59:59Z", "CASH", [["kettle", 1]]);
      await sell(users.s1, "2018-06-15T10:00:00Z", "CASH", [["blender", 2]]);
      await sell(users.s2, "2018-06-15T12:00:00Z", "MOBILE_MONEY", [["kettle", 3]], 1000);
      await sell(users.s1, "2018-06-15T14:00:00Z", "MOBILE_MONEY", [
        ["blender", 1],
        ["kettle", 1],
      ]);
      const voided = await sell(users.s2, "2018-06-15T15:00:00Z", "CASH", [["blender", 4]]);
      voidedReceipt.value = voided.receiptNumber;
      await voidSale(tx, {
        saleId: voided.id,
        reason: "Rang up twice",
        voidedById: users.owner,
        voidedAt: new Date("2018-06-15T15:05:00Z"),
      });
      await sell(users.s1, "2018-06-16T00:00:00Z", "CASH", [["kettle", 1]]);
      await sell(users.s2, "2018-06-17T09:00:00Z", "CARD", [["kettle", 2]]);
      await sell(users.s1, "2018-06-17T10:00:00Z", "CASH", [["blender", 1]]);
    },
    { timeout: 30_000 },
  );
});

afterAll(async () => {
  await prisma.$disconnect();
});

describe("getDailyReport", () => {
  it("totals the day's completed sales; the voided sale is listed but not counted", async () => {
    const daily = await reports.getDailyReport(DAY, ctx("OWNER"));
    expect(daily.totals).toEqual({ money: 49000, salesCount: 3, items: 7, discounts: 1000 });
    expect(daily.voided).toEqual([
      {
        id: expect.any(String),
        receiptNumber: voidedReceipt.value,
        soldAt: new Date("2018-06-15T15:00:00Z"),
        soldByName: `DAY ${run} s2`,
        total: 40000,
        voidReason: "Rang up twice",
      },
    ]);
  });

  it("splits by Cash and MoMo, and by staff member (most money first)", async () => {
    const daily = await reports.getDailyReport(DAY, ctx("MANAGER"));
    expect(daily.payments).toEqual([
      { method: "CASH", salesCount: 1, money: 20000 },
      { method: "MOBILE_MONEY", salesCount: 2, money: 29000 },
    ]);
    expect(daily.staff).toEqual([
      { userId: users.s1, name: `DAY ${run} s1`, salesCount: 2, items: 4, money: 35000 },
      { userId: users.s2, name: `DAY ${run} s2`, salesCount: 1, items: 3, money: 14000 },
    ]);
  });

  it("always shows Cash and MoMo, even at ₵0.00", async () => {
    const day16 = getPeriodRange("custom", TZ, { from: "2018-06-16", to: "2018-06-16" });
    expect((await reports.getDailyReport(day16, ctx("OWNER"))).payments).toEqual([
      { method: "CASH", salesCount: 1, money: 5000 },
      { method: "MOBILE_MONEY", salesCount: 0, money: 0 },
    ]);
  });

  it("an old method (Card) still shows on a day that has it, and counts in the totals", async () => {
    const day17 = getPeriodRange("custom", TZ, { from: "2018-06-17", to: "2018-06-17" });
    const daily = await reports.getDailyReport(day17, ctx("OWNER"));
    expect(daily.totals).toMatchObject({ money: 20000, salesCount: 2 });
    expect(daily.payments).toEqual([
      { method: "CASH", salesCount: 1, money: 10000 },
      { method: "MOBILE_MONEY", salesCount: 0, money: 0 },
      { method: "CARD", salesCount: 1, money: 10000 },
    ]);
    // …but not on a day without it.
    expect((await reports.getDailyReport(DAY, ctx("OWNER"))).payments.map((p) => p.method)).toEqual(
      ["CASH", "MOBILE_MONEY"],
    );
  });

  it("lists products sold with quantity and money (line totals, before discounts)", async () => {
    const daily = await reports.getDailyReport(DAY, ctx("OWNER"));
    expect(daily.products).toEqual([
      { productId: ids.blender, name: `DAY ${run} Blender`, quantity: 3, money: 30000 },
      { productId: ids.kettle, name: `DAY ${run} Kettle`, quantity: 4, money: 20000 },
    ]);
  });

  it("is for the Owner and Manager only", async () => {
    for (const role of ["VIEWER", "SALES"] as const) {
      await expect(reports.getDailyReport(DAY, ctx(role))).rejects.toBeInstanceOf(ForbiddenError);
    }
  });

  it("loads from ?period=daily&date=… for that business day", async () => {
    const report = reportBySlug("daily")!;
    const params = parseReportParams(
      report,
      { period: "daily", date: "2018-06-15" },
      { today: "2018-07-01" },
    );
    const loaded = await loadReport(
      report,
      params,
      { ...ctx("OWNER"), today: "2018-07-01", leadTimeDays: 90 },
      { withAdvice: false },
    );
    expect(loaded.range).toEqual(DAY);
    expect(loaded.data.slug === "daily" && loaded.data.daily.totals.money).toBe(49000);
  });
});
