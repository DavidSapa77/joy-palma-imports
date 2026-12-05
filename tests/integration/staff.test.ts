import { randomUUID } from "node:crypto";

import { PrismaClient, type Role } from "@prisma/client";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import { businessToday } from "@/lib/dates";
import { roleAccess } from "@/lib/permissions";

import { TEST_TIME_ZONE } from "./business-zone";
import { getTestDatabaseUrl } from "./test-env";

/**
 * Staff page (client decision, Dec 2026): today's sales per person, one
 * person's report (voided sales out of the totals), report.staff on the
 * server, and the Requests page's ?by=<userId> filter.
 */

const testUrl = getTestDatabaseUrl();
process.env.DATABASE_URL = testUrl;
vi.mock("server-only", () => ({}));

const { ForbiddenError } = await import("@/lib/permissions");
const { parseStaffPeriod, staffPeriodRange } = await import("@/lib/staff-period");
const { parseRequestListParams } = await import("@/lib/validators/request");
const { getStaffMemberReport, listStaffToday } = await import("@/server/queries/staff");
const { listRequestGroups } = await import("@/server/queries/requests");
const { createProduct } = await import("@/server/services/products");
const { receiveStock } = await import("@/server/services/stock-in");
const { recordSale, voidSale } = await import("@/server/services/sales");

let prisma: PrismaClient;
const run = randomUUID().slice(0, 8);
// A zone where it's midday now, so "today" can't change during the run.
const TZ = TEST_TIME_ZONE;
const users = {} as Record<Role | "SELLER" | "QUIET", string>;
const range = (period: Record<string, string> = {}) =>
  staffPeriodRange(
    parseStaffPeriod(period, { today: businessToday(new Date(), TZ) }),
    TZ,
    new Date(),
  );

beforeAll(async () => {
  prisma = new PrismaClient({ datasourceUrl: testUrl });
  for (const key of ["OWNER", "MANAGER", "SALES", "VIEWER", "SELLER", "QUIET"] as const) {
    const role: Role = key === "SELLER" || key === "QUIET" ? "SALES" : key;
    users[key] = (
      await prisma.user.create({
        data: {
          name: `ST ${key} ${run}`,
          email: `st-${key.toLowerCase()}-${run}@test.local`,
          passwordHash: "x",
          role,
          mustChangePassword: false,
        },
      })
    ).id;
  }

  // The seller: two completed sales today (₵20 × 2 + ₵20 × 3) and one voided (₵20 × 4).
  await prisma.$transaction(async (tx) => {
    const product = await createProduct(tx, {
      name: `ST ${run} kettle`,
      sku: `ST-${run}`,
      sellingPrice: 2_000,
      costPrice: 1_200,
      createdById: users.OWNER,
    });
    await receiveStock(tx, {
      items: [{ productId: product.id, quantity: 50, unitCost: 1_200 }],
      updateCostPrice: false,
      receivedById: users.OWNER,
    });
    for (const quantity of [2, 3]) {
      await recordSale(tx, {
        items: [{ productId: product.id, quantity }],
        soldById: users.SELLER,
        paymentMethod: quantity === 2 ? "CASH" : "MOBILE_MONEY",
      });
    }
    const voided = await recordSale(tx, {
      items: [{ productId: product.id, quantity: 4 }],
      soldById: users.SELLER,
    });
    await voidSale(tx, { saleId: voided.id, reason: "Wrong item", voidedById: users.MANAGER });

    for (const itemName of [`ST ${run} air fryer`, `ST ${run} blender`]) {
      await tx.customerRequest.create({ data: { itemName, loggedById: users.SELLER } });
    }
    await tx.customerRequest.create({
      data: { itemName: `ST ${run} toaster`, loggedById: users.QUIET },
    });
  });
});

afterAll(async () => {
  await prisma.$disconnect();
});

describe("staff list (today)", () => {
  it("lists every user with today's completed sales; voided sales don't count", async () => {
    const rows = await listStaffToday(range(), roleAccess("MANAGER"));
    const seller = rows.find((r) => r.id === users.SELLER);
    expect(seller).toMatchObject({
      role: "SALES",
      isActive: true,
      salesCount: 2,
      salesTotal: 10_000,
    });
    expect(rows.find((r) => r.id === users.QUIET)).toMatchObject({ salesCount: 0, salesTotal: 0 });
    expect(rows.find((r) => r.id === users.VIEWER)).toBeDefined();
  });
});

describe("one person's report", () => {
  it("totals exclude voided sales, which are listed separately", async () => {
    const report = (await getStaffMemberReport(users.SELLER, range(), roleAccess("OWNER")))!;
    expect(report.totals).toEqual({ salesCount: 2, itemsSold: 5, salesTotal: 10_000 });
    expect(report.sales.map((s) => [s.items, s.total, s.paymentMethod])).toEqual([
      [3, 6_000, "MOBILE_MONEY"],
      [2, 4_000, "CASH"],
    ]);
    expect(report.sales[0]!.receiptNumber).toMatch(/\S/);
    expect(report.voided).toMatchObject([{ items: 4, total: 8_000, voidReason: "Wrong item" }]);
    expect(report.requestCount).toBe(2);
  });

  it("follows the period: nothing in a custom range before the sales", async () => {
    const report = (await getStaffMemberReport(
      users.SELLER,
      range({ period: "custom", from: "2020-01-01", to: "2020-01-31" }),
      roleAccess("OWNER"),
    ))!;
    expect(report.totals).toEqual({ salesCount: 0, itemsSold: 0, salesTotal: 0 });
    expect(report.voided).toEqual([]);
    // This month so far includes today.
    const month = (await getStaffMemberReport(
      users.SELLER,
      range({ period: "monthToDate" }),
      roleAccess("OWNER"),
    ))!;
    expect(month.totals.salesCount).toBe(2);
  });

  it("unknown users give null", async () => {
    expect(await getStaffMemberReport(`missing-${run}`, range(), roleAccess("OWNER"))).toBeNull();
  });
});

describe("report.staff on the server", () => {
  it.each(["SALES", "VIEWER"] as const)("%s is refused, whatever the page does", async (role) => {
    await expect(listStaffToday(range(), roleAccess(role))).rejects.toBeInstanceOf(ForbiddenError);
    await expect(
      getStaffMemberReport(users.SELLER, range(), roleAccess(role)),
    ).rejects.toBeInstanceOf(ForbiddenError);
  });
});

describe("Requests page: ?by=<userId>", () => {
  it("shows only the requests that person logged", async () => {
    const today = businessToday(new Date(), TZ);
    const ctx = { ...roleAccess("OWNER"), timeZone: TZ, today };
    const items = async (by: string) =>
      (await listRequestGroups(parseRequestListParams({ by }, { today }), ctx)).groups
        .map((g) => g.itemName)
        .filter((l) => l.includes(run))
        .sort();
    expect(await items(users.SELLER)).toEqual([`ST ${run} air fryer`, `ST ${run} blender`]);
    expect(await items(users.QUIET)).toEqual([`ST ${run} toaster`]);
    expect(await items(users.OWNER)).toEqual([]);
  });
});
