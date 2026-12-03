import { randomUUID } from "node:crypto";

import { PrismaClient, type Role } from "@prisma/client";
import type { Session } from "next-auth";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { getTestDatabaseUrl } from "./test-env";
import { roleAccess } from "@/lib/permissions";

/**
 * Products list query (server/queries/products.ts) and the CSV export route
 * against the test database: filters, stock status, "Sold (30 days)",
 * paging — and that cost never leaves the server for Sales Staff.
 */

const testUrl = getTestDatabaseUrl();
process.env.DATABASE_URL = testUrl;

const mocks = vi.hoisted(() => ({ session: null as Session | null }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/auth", () => ({
  auth: vi.fn(async () => mocks.session),
  clientIp: () => "203.0.113.9",
}));
vi.mock("next/cache", () => ({
  unstable_cache:
    <A extends unknown[], R>(fn: (...args: A) => Promise<R>) =>
    (...args: A) =>
      fn(...args),
  revalidateTag: vi.fn(),
  revalidatePath: vi.fn(),
}));

const { listProducts, listAllProducts } = await import("@/server/queries/products");
const { GET: exportCsv } = await import("@/app/(app)/products/export/route");
const { loadSettings } = await import("@/server/queries/settings");
const { DEFAULT_PRODUCT_LIST_PARAMS } = await import("@/lib/validators/products");
const { stockStatus } = await import("@/lib/stock-status");
const { createProduct } = await import("@/server/services/products");
const { receiveStock } = await import("@/server/services/stock-in");
const { recordSale, voidSale } = await import("@/server/services/sales");

type Params = typeof DEFAULT_PRODUCT_LIST_PARAMS;

let prisma: PrismaClient;
let ownerId: string;
const run = randomUUID().slice(0, 8);
const DEFAULT_THRESHOLD = 5;
const DAY = 24 * 60 * 60 * 1000;

/** Every query is narrowed to this run's products with the search box. */
const params = (overrides: Partial<Params> = {}): Params => ({
  ...DEFAULT_PRODUCT_LIST_PARAMS,
  q: run,
  ...overrides,
});
const ctx = (role: Role) => ({ ...roleAccess(role), defaultLowStockThreshold: DEFAULT_THRESHOLD });
const names = (rows: { name: string }[]) => rows.map((r) => r.name.split(" ").at(-1));

const ids: Record<string, string> = {};
const skus: Record<string, string> = {};
let categoryA: string;

async function product(
  name: string,
  opts: {
    price: number;
    cost: number;
    stock: number;
    categoryId?: string;
    threshold?: number | null;
  },
) {
  const created = await prisma.$transaction(async (tx) => {
    const p = await createProduct(tx, {
      name: `P ${run} ${name}`,
      sellingPrice: opts.price,
      costPrice: opts.cost,
      categoryId: opts.categoryId ?? null,
      lowStockThreshold: opts.threshold ?? null,
      createdById: ownerId,
    });
    if (opts.stock > 0) {
      await receiveStock(tx, {
        items: [{ productId: p.id, quantity: opts.stock, unitCost: opts.cost }],
        updateCostPrice: false,
        receivedById: ownerId,
        receivedAt: new Date(Date.now() - 90 * DAY),
      });
    }
    return p;
  });
  ids[name] = created.id;
  skus[name] = created.sku;
  return created;
}

const sell = (productId: string, quantity: number, soldAt?: Date) =>
  prisma.$transaction((tx) =>
    recordSale(tx, { items: [{ productId, quantity }], soldById: ownerId, soldAt }),
  );

function actAs(role: Role) {
  mocks.session = {
    expires: new Date(Date.now() + 3_600_000).toISOString(),
    user: {
      id: ownerId,
      name: role,
      email: `${role}@test.local`,
      ...roleAccess(role),
      mustChangePassword: false,
    },
  };
}

beforeAll(async () => {
  prisma = new PrismaClient({ datasourceUrl: testUrl });
  ownerId = (
    await prisma.user.create({
      data: {
        name: `Owner ${run}`,
        email: `products-${run}@test.local`,
        passwordHash: "x",
        role: "OWNER",
        mustChangePassword: false,
      },
    })
  ).id;
  categoryA = (await prisma.category.create({ data: { name: `Kitchen ${run}` } })).id;
  const categoryB = (await prisma.category.create({ data: { name: `Electronics ${run}` } })).id;

  // Alpha: 30 received; 3 sold now, 2 sold now then voided, 4 sold 40 days ago → 23 left, 3 sold in 30 days.
  await product("Alpha", { price: 4500, cost: 2800, stock: 30, categoryId: categoryA });
  await sell(ids.Alpha!, 3);
  const voided = await sell(ids.Alpha!, 2);
  await prisma.$transaction((tx) =>
    voidSale(tx, { saleId: voided.id, reason: "Entered twice", voidedById: ownerId }),
  );
  await sell(ids.Alpha!, 4, new Date(Date.now() - 40 * DAY));
  // Bravo: 4 left, no own threshold → low (default 5).
  await product("Bravo", { price: 1200, cost: 700, stock: 4, categoryId: categoryA });
  // Charlie: 8 left, own threshold 10 → low.
  await product("Charlie", {
    price: 9900,
    cost: 6100,
    stock: 8,
    categoryId: categoryB,
    threshold: 10,
  });
  // Delta: 3 left, own threshold 2 → in stock (below the default, but its own rule wins).
  await product("Delta", { price: 300, cost: 120, stock: 3, threshold: 2 });
  // Echo: never received → out of stock.
  await product("Echo", { price: 5000, cost: 3500, stock: 0, categoryId: categoryB });
  // Foxtrot: archived.
  await product("Foxtrot", { price: 2000, cost: 1000, stock: 6, categoryId: categoryA });
  await prisma.product.update({ where: { id: ids.Foxtrot }, data: { isArchived: true } });
});

afterAll(async () => {
  await prisma.$disconnect();
});

beforeEach(() => {
  mocks.session = null;
});

describe("listProducts", () => {
  it("lists products that aren't archived, by name, with stock status and units sold in 30 days", async () => {
    const result = await listProducts(params(), ctx("OWNER"));
    expect(names(result.rows)).toEqual(["Alpha", "Bravo", "Charlie", "Delta", "Echo"]);
    expect(result.total).toBe(5);

    const byName = Object.fromEntries(result.rows.map((r) => [r.name.split(" ").at(-1), r]));
    expect(byName.Alpha).toMatchObject({
      quantityInStock: 23,
      stockStatus: "IN_STOCK",
      soldLast30Days: 3, // voided and 40-day-old sales don't count
      categoryName: `Kitchen ${run}`,
      sellingPrice: 4500,
      lowStockThreshold: DEFAULT_THRESHOLD,
    });
    expect(byName.Bravo).toMatchObject({ stockStatus: "LOW", lowStockThreshold: 5 });
    expect(byName.Charlie).toMatchObject({ stockStatus: "LOW", lowStockThreshold: 10 });
    expect(byName.Delta).toMatchObject({ stockStatus: "IN_STOCK", categoryName: null });
    expect(byName.Echo).toMatchObject({ stockStatus: "OUT", soldLast30Days: 0 });
  });

  it("stock filters in the database agree with lib/stock-status.ts", async () => {
    const filtered = async (stock: Params["stock"]) =>
      names((await listProducts(params({ stock }), ctx("OWNER"))).rows);
    expect(await filtered("in")).toEqual(["Alpha", "Delta"]);
    expect(await filtered("low")).toEqual(["Bravo", "Charlie"]);
    expect(await filtered("out")).toEqual(["Echo"]);
    expect(await filtered("archived")).toEqual(["Foxtrot"]);

    const all = await listProducts(params(), ctx("OWNER"));
    for (const row of all.rows) {
      const own = row.name.endsWith("Charlie") ? 10 : row.name.endsWith("Delta") ? 2 : null;
      expect(row.stockStatus).toBe(stockStatus(row.quantityInStock, own, DEFAULT_THRESHOLD));
    }
  });

  it("uses the business default threshold from the caller (Settings)", async () => {
    const result = await listProducts(params({ stock: "low" }), {
      ...roleAccess("OWNER"),
      defaultLowStockThreshold: 25,
    });
    // Alpha (23) and Bravo (4) are now low; Charlie keeps its own 10; Delta its own 2.
    expect(names(result.rows)).toEqual(["Alpha", "Bravo", "Charlie"]);
  });

  it("searches name and SKU, ignoring case", async () => {
    const byName = await listProducts(params({ q: `p ${run} CHAR` }), ctx("SALES"));
    expect(names(byName.rows)).toEqual(["Charlie"]);
    const bySku = await listProducts(params({ q: skus.Delta!.toLowerCase() }), ctx("SALES"));
    expect(names(bySku.rows)).toEqual(["Delta"]);
  });

  it("filters by category, or products without one", async () => {
    expect(names((await listProducts(params({ category: categoryA }), ctx("OWNER"))).rows)).toEqual(
      ["Alpha", "Bravo"],
    );
    expect(names((await listProducts(params({ category: "none" }), ctx("OWNER"))).rows)).toEqual([
      "Delta",
    ]);
  });

  it("sorts on the server", async () => {
    const byPrice = await listProducts(params({ sort: "price", dir: "desc" }), ctx("OWNER"));
    expect(names(byPrice.rows)).toEqual(["Charlie", "Echo", "Alpha", "Bravo", "Delta"]);
    const byStock = await listProducts(params({ sort: "stock", dir: "asc" }), ctx("OWNER"));
    expect(names(byStock.rows)).toEqual(["Echo", "Delta", "Bravo", "Charlie", "Alpha"]);
  });

  it("pages on the server and clamps a page past the end", async () => {
    const page2 = await listProducts(params({ page: 2 }), ctx("OWNER"), 2);
    expect(page2).toMatchObject({ total: 5, page: 2, pageSize: 2, pageCount: 3 });
    expect(names(page2.rows)).toEqual(["Charlie", "Delta"]);

    const past = await listProducts(params({ page: 99 }), ctx("OWNER"), 2);
    expect(past.page).toBe(3);
    expect(names(past.rows)).toEqual(["Echo"]);

    const none = await listProducts(params({ q: `${run}-nothing` }), ctx("OWNER"), 2);
    expect(none).toMatchObject({ rows: [], total: 0, page: 1, pageCount: 1 });
  });
});

describe("cost price is decided on the server", () => {
  it("never returns cost to Sales Staff", async () => {
    for (const result of [
      await listProducts(params(), ctx("SALES")),
      await listAllProducts(params(), ctx("SALES")),
    ]) {
      expect(result.showCost).toBe(false);
      expect(result.rows).toHaveLength(5);
      for (const row of result.rows) expect(row).not.toHaveProperty("costPrice");
      expect(JSON.stringify(result.rows)).not.toContain("2800");
    }
  });

  it.each(["OWNER", "MANAGER", "VIEWER"] as const)("returns cost to %s", async (role) => {
    const result = await listProducts(params(), ctx(role));
    expect(result.showCost).toBe(true);
    expect(result.rows.find((r) => r.name.endsWith("Alpha"))?.costPrice).toBe(2800);
  });
});

describe("GET /products/export", () => {
  const request = (query = `?q=${run}`) => new Request(`http://localhost/products/export${query}`);

  it("refuses signed-out users and roles without report.export (Sales Staff)", async () => {
    expect((await exportCsv(request())).status).toBe(401);
    actAs("SALES");
    const response = await exportCsv(request());
    expect(response.status).toBe(403);
    expect(await response.text()).not.toContain(run);
  });

  it("exports every matching product (not one page) with cost for roles that may see it", async () => {
    actAs("VIEWER");
    const { currencyCode } = await loadSettings();
    const response = await exportCsv(request(`?q=${run}&sort=price&dir=desc`));
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("text/csv; charset=utf-8");
    expect(response.headers.get("content-disposition")).toMatch(
      /^attachment; filename="products-\d{4}-\d{2}-\d{2}\.csv"$/,
    );

    const lines = (await response.text()).replace("﻿", "").trimEnd().split("\r\n");
    expect(lines[0]).toBe(
      `SKU,Name,Category,Unit,Selling price (${currencyCode}),Cost price (${currencyCode}),In stock,Low-stock threshold,Stock status,Sold (30 days),Archived`,
    );
    expect(lines).toHaveLength(6); // header + 5 products, same order as the list
    expect(lines[1]).toBe(
      `${skus.Charlie},P ${run} Charlie,Electronics ${run},Piece,99.00,61.00,8,10,Low stock,0,No`,
    );
    expect(lines[3]).toMatch(
      new RegExp(`^${skus.Alpha},.*,45\\.00,28\\.00,23,\\d+,In stock,3,No$`),
    );
  });

  it("applies the list filters", async () => {
    actAs("MANAGER");
    const text = await (await exportCsv(request(`?q=${run}&stock=archived`))).text();
    const lines = text.trimEnd().split("\r\n");
    expect(lines).toHaveLength(2);
    expect(lines[1]).toContain(`P ${run} Foxtrot`);
    expect(lines[1]).toMatch(/,Yes$/);
  });
});
