import { randomUUID } from "node:crypto";

import { PrismaClient, type Role } from "@prisma/client";
import type { Session } from "next-auth";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { TEST_TIME_ZONE, pinTestTimeZone } from "./business-zone";
import { getTestDatabaseUrl } from "./test-env";
import { roleAccess } from "@/lib/permissions";

/**
 * Top-bar search (Activity 9, UI spec §4.2) against the test database:
 * name/SKU matching and ordering, the 8-result cap, archived products hidden
 * from Sales Staff, and receipts by role (Sales Staff: own sales from today).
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

const { searchEverything, searchProducts } = await import("@/server/queries/search");
const { recordSale } = await import("@/server/services/sales");
const { GET } = await import("@/app/api/search/route");

let prisma: PrismaClient;
const run = randomUUID().slice(0, 8);
/** A word no other test uses, so results only contain this file's products. */
const tag = `qz${run}`;
const TZ = TEST_TIME_ZONE;
pinTestTimeZone(testUrl);
const users = {} as Record<Role | "SALES2", string>;
const viewer = (role: Role | "SALES2") => ({
  id: users[role],
  ...roleAccess(role === "SALES2" ? "SALES" : role),
});
const context = { defaultLowStockThreshold: 5, timeZone: TZ };
const DAY = 24 * 60 * 60 * 1000;

let counter = 0;
async function product(
  name: string,
  { sku, stock = 10, archived = false }: { sku?: string; stock?: number; archived?: boolean } = {},
) {
  counter += 1;
  return prisma.product.create({
    data: {
      name,
      sku: sku ?? `SR-${run}-${counter}`,
      sellingPrice: 2_500,
      quantityInStock: stock,
      isArchived: archived,
      createdById: users.OWNER,
    },
  });
}

function sell(soldById: string, productId: string, soldAt?: Date) {
  return prisma.$transaction((tx) =>
    recordSale(tx, {
      items: [{ productId, quantity: 1 }],
      soldById,
      timeZone: TZ,
      paymentMethod: "CASH",
      soldAt,
    }),
  );
}

const names = (rows: { name: string }[]) => rows.map((r) => r.name);

beforeAll(async () => {
  prisma = new PrismaClient({ datasourceUrl: testUrl });
  for (const role of ["OWNER", "MANAGER", "SALES", "VIEWER", "SALES2"] as const) {
    users[role] = (
      await prisma.user.create({
        data: {
          name: `${role} ${run}`,
          email: `sr-${role.toLowerCase()}-${run}@test.local`,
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

describe("product matching and ordering", () => {
  it("matches name or SKU, any case, partial; best matches first", async () => {
    // Created in scrambled order so the ordering comes from the query.
    await product(`Mega${tag}fan`); // contains
    await product(`Big ${tag}lamp`); // a word starts with it
    await product(`${tag} blender`); // starts with it
    await product(`${tag} archived`, { archived: true }); // starts with it, but archived
    await product(tag); // exact name
    await product(`Alpha ${tag} beta`); // a word starts with it (ties sort by name)

    const asOwner = await searchProducts(tag.toUpperCase(), {
      includeArchived: true,
      defaultLowStockThreshold: 5,
    });
    expect(names(asOwner)).toEqual([
      tag,
      `${tag} blender`,
      `${tag} archived`, // same rank as "blender", but archived comes after active
      `Alpha ${tag} beta`,
      `Big ${tag}lamp`,
      `Mega${tag}fan`,
    ]);
    expect(asOwner.find((p) => p.name === `${tag} archived`)?.isArchived).toBe(true);
  });

  it("an exact SKU comes first, and SKU search is partial and case-insensitive", async () => {
    const sku = `SKU-${run}-X`;
    await product(`Torch ${run} one`, { sku: `${sku}9` });
    await product(`Torch ${run} two`, { sku });
    const exact = await searchProducts(sku.toLowerCase(), {
      includeArchived: false,
      defaultLowStockThreshold: 5,
    });
    expect(names(exact)).toEqual([`Torch ${run} two`, `Torch ${run} one`]);
    const partial = await searchProducts(`${run}-x`, {
      includeArchived: false,
      defaultLowStockThreshold: 5,
    });
    expect(names(partial)).toEqual(
      expect.arrayContaining([`Torch ${run} one`, `Torch ${run} two`]),
    );
  });

  it("every word must match, in any order", async () => {
    const word = `wd${run}`;
    await product(`Red ${word} kettle`);
    await product(`Blue ${word} kettle`);
    await product(`Red ${word} iron`);
    expect(
      names(
        await searchProducts(`kettle ${word} red`, {
          includeArchived: false,
          defaultLowStockThreshold: 5,
        }),
      ),
    ).toEqual([`Red ${word} kettle`]);
  });

  it("returns at most 8, and typed % or _ are matched literally", async () => {
    const word = `cap${run}`;
    for (let i = 0; i < 10; i += 1) await product(`${word} item ${i}`);
    const hits = await searchProducts(word, {
      includeArchived: false,
      defaultLowStockThreshold: 5,
    });
    expect(hits).toHaveLength(8);
    expect(
      await searchProducts(`${word}%`, { includeArchived: false, defaultLowStockThreshold: 5 }),
    ).toEqual([]);
    expect(
      await searchProducts(`${word.slice(0, 3)}_`, {
        includeArchived: false,
        defaultLowStockThreshold: 5,
      }),
    ).toEqual([]);
  });

  it("shows price and a stock badge status (in stock / low / out)", async () => {
    const word = `st${run}`;
    await product(`${word} plenty`, { stock: 40 });
    await product(`${word} few`, { stock: 2 });
    await product(`${word} none`, { stock: 0 });
    const hits = await searchProducts(word, {
      includeArchived: false,
      defaultLowStockThreshold: 5,
    });
    expect(Object.fromEntries(hits.map((h) => [h.name, [h.stockStatus, h.sellingPrice]]))).toEqual({
      [`${word} plenty`]: ["IN_STOCK", 2_500],
      [`${word} few`]: ["LOW", 2_500],
      [`${word} none`]: ["OUT", 2_500],
    });
    // No cost data in a result.
    expect(Object.keys(hits[0]!).sort()).toEqual(
      ["id", "isArchived", "name", "quantityInStock", "sellingPrice", "sku", "stockStatus"].sort(),
    );
  });

  it("empty or blank text finds nothing", async () => {
    expect(
      await searchProducts("   ", { includeArchived: true, defaultLowStockThreshold: 5 }),
    ).toEqual([]);
  });
});

describe("who sees what", () => {
  it("archived products: Owner, Manager and Viewer see them; Sales Staff never do", async () => {
    const word = `ar${run}`;
    await product(`${word} active`);
    await product(`${word} old`, { archived: true });
    for (const role of ["OWNER", "MANAGER", "VIEWER"] as const) {
      const { products } = await searchEverything(word, viewer(role), context);
      expect(names(products), role).toEqual([`${word} active`, `${word} old`]);
    }
    const { products } = await searchEverything(word, viewer("SALES"), context);
    expect(names(products)).toEqual([`${word} active`]);
  });

  it("receipts: Owner/Manager/Viewer find any sale; Sales Staff only their own from today", async () => {
    const p = await product(`rc${run} item`, { stock: 20 });
    const mineToday = await sell(users.SALES, p.id);
    const colleagues = await sell(users.SALES2, p.id);
    const mineOld = await sell(users.SALES, p.id, new Date(Date.now() - 3 * DAY));

    for (const role of ["OWNER", "MANAGER", "VIEWER"] as const) {
      for (const sale of [mineToday, colleagues, mineOld]) {
        const { receipts } = await searchEverything(sale.receiptNumber, viewer(role), context);
        expect(receipts?.[0]?.id, role).toBe(sale.id);
      }
    }

    const sales = async (text: string) =>
      (await searchEverything(text, viewer("SALES"), context)).receipts?.map((r) => r.id);
    expect(await sales(mineToday.receiptNumber)).toEqual([mineToday.id]);
    expect(await sales(colleagues.receiptNumber)).toEqual([]);
    expect(await sales(mineOld.receiptNumber)).toEqual([]);
  });

  it("a short receipt form finds the six-digit number; words without digits skip receipts", async () => {
    const p = await product(`rs${run} item`, { stock: 5 });
    const sale = await sell(users.OWNER, p.id);
    const [, year, digits] = sale.receiptNumber.split("-") as [string, string, string];
    const short = `r-${year}-${Number(digits)}`;
    const { receipts } = await searchEverything(short, viewer("OWNER"), context);
    expect(receipts?.[0]).toMatchObject({
      id: sale.id,
      receiptNumber: sale.receiptNumber,
      status: "COMPLETED",
    });
    expect((await searchEverything("r", viewer("OWNER"), context)).receipts).toEqual([]);
  });
});

describe("GET /api/search", () => {
  const get = (q: string) =>
    GET(new Request(`http://localhost/api/search?q=${encodeURIComponent(q)}`));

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

  it("refuses signed-out requests", async () => {
    expect((await get("kettle")).status).toBe(401);
  });

  it("works for every role, with the role's rules applied on the server", async () => {
    const word = `api${run}`;
    await product(`${word} on sale`);
    await product(`${word} retired`, { archived: true });
    for (const role of ["OWNER", "MANAGER", "SALES", "VIEWER"] as const) {
      actAs(role);
      const res = await get(` ${word} `);
      expect(res.status, role).toBe(200);
      expect(res.headers.get("Cache-Control")).toBe("no-store");
      const body = (await res.json()) as {
        query: string;
        products: { name: string }[];
        receipts: unknown;
      };
      expect(body.query).toBe(word);
      expect(names(body.products), role).toEqual(
        role === "SALES" ? [`${word} on sale`] : [`${word} on sale`, `${word} retired`],
      );
      expect(Array.isArray(body.receipts), role).toBe(true);
    }
  });
});
