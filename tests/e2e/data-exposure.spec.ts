import { PrismaClient } from "@prisma/client";
import { expect, test, type Page } from "@playwright/test";

import { createProduct } from "@/server/services/products";
import { recordSale } from "@/server/services/sales";
import { receiveStock } from "@/server/services/stock-in";

import { getTestDatabaseUrl } from "../integration/test-env";
import { e2eUsers, E2E_PASSWORD } from "./fixtures";
import { signIn } from "./helpers";

/**
 * Task 10.2: what the server actually sends — the HTML and the React Server
 * Components payload of every page — never carries data the role may not
 * see. Nobody, in any role: cost, profit, margin or stock value (client
 * decision, Dec 2026: selling price only), in pages or CSVs. Viewer: no staff
 * activity. Nobody: password hashes. Values are matched as JSON keys with a
 * number, so flags like `profit: false` don't count.
 *
 * The fixture product carries old cost data written straight to the database
 * (cost ₵777.77 on the product, its stock-in, its sale, a price-history row
 * and an audit entry), as records from before the change would: none of it
 * may show up anywhere.
 */

const COST_KEYS = [
  "costPrice",
  "unitCost",
  "lineCost",
  "totalCost",
  "cost",
  "cogs",
  "profit",
  "grossProfit",
  // Not plain "margin": Next's built-in pages carry CSS styles like {"margin":0}.
  "marginPct",
  "grossMarginPct",
  "stockValue",
  "valueAtCost",
];
const STAFF_KEYS = ["voidsPerformed", "voidedAmount", "voidedSales"];

/** The planted old cost, as any page or CSV would print it. */
const OLD_COST = 77_777;
const OLD_COST_TEXT = "777.77";
const COST_WORDS = /\b(costs?|profits?|margins?|COGS)\b/i;

const numericKey = (keys: string[]) => new RegExp(`\\\\?"(${keys.join("|")})\\\\?":\\s*-?\\d`);

let prisma: PrismaClient;
const ids = { product: "", salesSale: "", salesUser: "" };

test.beforeAll(async () => {
  prisma = new PrismaClient({ datasourceUrl: getTestDatabaseUrl() });
  const owner = await prisma.user.findUniqueOrThrow({ where: { email: e2eUsers.role("OWNER") } });
  const sales = await prisma.user.findUniqueOrThrow({ where: { email: e2eUsers.role("SALES") } });
  // Its own product (shared fixtures like the toaster have exact numbers other specs check),
  // received and sold today by the Sales user, so there are costs behind every page.
  const tag = Date.now().toString(36);
  await prisma.$transaction(async (tx) => {
    const product = await createProduct(tx, {
      name: `E2E Exposure lamp ${tag}`,
      sku: `EXP-${tag}`,
      sellingPrice: 9_900,
      createdById: owner.id,
    });
    ids.product = product.id;
    await receiveStock(tx, {
      items: [{ productId: product.id, quantity: 4 }],
      receivedById: owner.id,
    });
    const sale = await recordSale(tx, {
      items: [{ productId: product.id, quantity: 1 }],
      soldById: sales.id,
      paymentMethod: "CASH",
    });
    ids.salesSale = sale.id;
    ids.salesUser = sales.id;

    // Old cost data, as records from before the change carry it.
    await tx.product.update({ where: { id: product.id }, data: { costPrice: OLD_COST } });
    await tx.saleItem.updateMany({
      where: { saleId: sale.id },
      data: { unitCost: OLD_COST, lineCost: OLD_COST },
    });
    await tx.sale.update({ where: { id: sale.id }, data: { totalCost: OLD_COST } });
    await tx.stockInItem.updateMany({
      where: { productId: product.id },
      data: { unitCost: OLD_COST, lineCost: OLD_COST * 4 },
    });
    await tx.priceHistory.create({
      data: {
        productId: product.id,
        oldSellingPrice: 9_900,
        newSellingPrice: 9_900,
        oldCostPrice: 0,
        newCostPrice: OLD_COST,
        changedById: owner.id,
        note: "Old cost-only change",
      },
    });
    await tx.auditLog.create({
      data: {
        userId: owner.id,
        action: "UPDATE",
        entityType: "Product",
        entityId: product.id,
        before: { costPrice: 0 },
        after: { costPrice: OLD_COST },
      },
    });
  });
});
test.afterAll(async () => {
  // products.spec.ts counts active products.
  if (ids.product) {
    await prisma.product.update({ where: { id: ids.product }, data: { isArchived: true } });
  }
  await prisma.$disconnect();
});

/** The text around the first match (null if none), so a failure shows what leaked. */
function leak(body: string, re: RegExp): string | null {
  const m = re.exec(body);
  return m ? body.slice(Math.max(0, m.index - 160), m.index + 80) : null;
}

async function bodies(page: Page, path: string) {
  const html = await page.request.get(path);
  const rsc = await page.request.get(path, { headers: { RSC: "1" } });
  expect(html.status(), path).toBe(200);
  return [await html.text(), await rsc.text()];
}

test.beforeEach(({}, testInfo) => {
  test.skip(testInfo.project.name !== "desktop-1280", "server payloads don't depend on the width");
  test.setTimeout(120_000);
});

test("Sales Staff: no cost, profit or staff figures in any page's HTML or RSC payload", async ({
  page,
}) => {
  await signIn(page, e2eUsers.role("SALES"), E2E_PASSWORD);
  await expect(page).toHaveURL("/dashboard");
  const pages = [
    "/dashboard",
    "/sales/new",
    "/sales",
    `/sales/${ids.salesSale}`,
    "/products",
    `/products/${ids.product}`,
    "/requests",
    "/account",
  ];
  for (const path of pages) {
    for (const body of await bodies(page, path)) {
      expect(leak(body, numericKey([...COST_KEYS, ...STAFF_KEYS])), path).toBeNull();
      expect(body, path).not.toMatch(/passwordHash|\$2[aby]\$\d\d\$/);
    }
  }
  // Pages and exports they can't use are refused on the server, not just hidden.
  for (const path of ["/reports", "/reports/best-sellers", "/stock", "/admin/audit"]) {
    expect((await page.request.get(path)).status(), path).toBe(403);
  }
  for (const path of ["/reports/best-sellers/export", "/products/export"]) {
    expect((await page.request.get(path)).status(), path).toBe(403);
  }
});

test("Viewer: no cost or profit, staff activity never sent", async ({ page }) => {
  await signIn(page, e2eUsers.role("VIEWER"), E2E_PASSWORD);
  await expect(page).toHaveURL("/dashboard");
  const reports = [
    "best-sellers",
    "slow-movers",
    "monthly-summary",
    "seasonality",
    "categories",
    "most-requested",
    "restock-suggestions",
  ];
  const pages = [
    "/dashboard",
    "/sales",
    `/sales/${ids.salesSale}`,
    "/products",
    `/products/${ids.product}`,
    "/requests",
    "/reports",
    ...reports.map((r) => `/reports/${r}`),
    "/account",
  ];
  for (const path of pages) {
    for (const body of await bodies(page, path)) {
      expect(leak(body, numericKey([...COST_KEYS, ...STAFF_KEYS])), path).toBeNull();
      expect(body, path).not.toMatch(/passwordHash|\$2[aby]\$\d\d\$/);
    }
  }
  for (const slug of ["staff-activity", "daily"]) {
    expect((await page.request.get(`/reports/${slug}`)).status(), slug).toBe(403);
    expect((await page.request.get(`/reports/${slug}/export`)).status(), slug).toBe(403);
  }
  expect((await page.request.get("/admin/users")).status()).toBe(403);
});

/** The words a person reads: the HTML without scripts, styles and tags. */
function visibleText(html: string): string {
  return html
    .replace(/<(script|style)[^>]*>[\s\S]*?<\/\1>/g, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&[a-z#0-9]+;/gi, " ");
}

test("No cost anywhere: every role, every page and CSV", async ({ page }) => {
  test.setTimeout(300_000);
  const reports = [
    "daily",
    "best-sellers",
    "slow-movers",
    "monthly-summary",
    "seasonality",
    "categories",
    "most-requested",
    "restock-suggestions",
    "staff-activity",
  ];
  const product = `/products/${ids.product}`;
  const pages = [
    "/dashboard",
    "/dashboard?period=thisWeek",
    "/dashboard?period=thisMonth",
    "/dashboard?period=thisYear&trend=12m",
    "/sales/new",
    "/sales",
    `/sales/${ids.salesSale}`,
    "/products",
    product,
    `${product}?tab=movements`,
    `${product}?tab=prices`,
    `${product}/edit`,
    "/products/new",
    "/stock",
    "/requests",
    "/reports",
    ...reports.map((r) => `/reports/${r}`),
    "/staff",
    `/staff/${ids.salesUser}`,
    "/admin",
    "/admin/audit",
    "/admin/users",
    `/admin/users/${ids.salesUser}/permissions`,
    "/admin/categories",
    "/admin/settings",
    "/account",
  ];
  const csvs = ["/products/export", ...reports.map((r) => `/reports/${r}/export`)];

  for (const role of ["OWNER", "MANAGER", "SALES", "VIEWER"] as const) {
    await page.context().clearCookies();
    await signIn(page, e2eUsers.role(role), E2E_PASSWORD);
    await expect(page).toHaveURL("/dashboard");
    let opened = 0;
    for (const path of pages) {
      const html = await page.request.get(path);
      const where = `${role} ${path}`;
      // Pages a role can't use are refused on the server; the rest are checked.
      expect([200, 403], where).toContain(html.status());
      if (html.status() !== 200) continue;
      opened += 1;
      const rsc = await (await page.request.get(path, { headers: { RSC: "1" } })).text();
      const text = await html.text();
      for (const body of [text, rsc]) {
        expect(leak(body, numericKey(COST_KEYS)), where).toBeNull();
        expect(body, where).not.toContain("costPrice");
        expect(body, where).not.toContain(OLD_COST_TEXT);
      }
      expect(leak(visibleText(text), COST_WORDS), where).toBeNull();
    }
    // The Owner opens every page; the others at least their everyday ones.
    expect(opened, role).toBeGreaterThanOrEqual(role === "OWNER" ? pages.length : 8);

    for (const path of csvs) {
      const res = await page.request.get(path);
      const where = `${role} ${path}`;
      expect([200, 403], where).toContain(res.status());
      if (res.status() !== 200) continue;
      const csv = await res.text();
      expect(leak(csv, COST_WORDS), where).toBeNull();
      expect(csv, where).not.toContain(OLD_COST_TEXT);
    }
  }
});
