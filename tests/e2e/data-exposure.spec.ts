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
 * see. Sales Staff: no cost, profit, margin or stock value. Viewer: no staff
 * activity. Nobody: password hashes. Values are matched as JSON keys with a
 * number, so flags like `profit: false` don't count.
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

const numericKey = (keys: string[]) => new RegExp(`\\\\?"(${keys.join("|")})\\\\?":\\s*-?\\d`);

let prisma: PrismaClient;
const ids = { product: "", salesSale: "", stockIn: "" };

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
      costPrice: 6_100,
      createdById: owner.id,
    });
    ids.product = product.id;
    const stockIn = await receiveStock(tx, {
      items: [{ productId: product.id, quantity: 4, unitCost: 6_100 }],
      updateCostPrice: false,
      receivedById: owner.id,
    });
    ids.stockIn = stockIn.id;
    const sale = await recordSale(tx, {
      items: [{ productId: product.id, quantity: 1 }],
      soldById: sales.id,
      paymentMethod: "CASH",
    });
    ids.salesSale = sale.id;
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
  for (const path of ["/reports", "/reports/best-sellers", "/stock/in", "/admin/audit"]) {
    expect((await page.request.get(path)).status(), path).toBe(403);
  }
  for (const path of ["/reports/best-sellers/export", "/products/export"]) {
    expect((await page.request.get(path)).status(), path).toBe(403);
  }
});

test("Viewer: cost and profit allowed, staff activity never sent", async ({ page }) => {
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
    "/stock/in",
    `/stock/in/${ids.stockIn}`,
    "/stock/adjustments",
    "/stock/movements",
    "/requests",
    "/reports",
    ...reports.map((r) => `/reports/${r}`),
    "/account",
  ];
  let sawCost = false;
  for (const path of pages) {
    for (const body of await bodies(page, path)) {
      expect(leak(body, numericKey(STAFF_KEYS)), path).toBeNull();
      expect(body, path).not.toMatch(/passwordHash|\$2[aby]\$\d\d\$/);
      sawCost ||= numericKey(COST_KEYS).test(body);
    }
  }
  expect(sawCost).toBe(true); // the check itself works: Viewers do get cost figures
  expect((await page.request.get("/reports/staff-activity")).status()).toBe(403);
  expect((await page.request.get("/reports/staff-activity/export")).status()).toBe(403);
  expect((await page.request.get("/admin/users")).status()).toBe(403);
});
