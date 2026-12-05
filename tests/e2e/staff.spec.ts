import { PrismaClient } from "@prisma/client";
import { expect, test, type Page } from "@playwright/test";

import { createProduct } from "@/server/services/products";
import { receiveStock } from "@/server/services/stock-in";

import { getTestDatabaseUrl } from "../integration/test-env";
import { e2eUsers, E2E_PASSWORD, ROLE_USER_NAMES } from "./fixtures";
import {
  expectNoHorizontalScroll,
  SCREENSHOTS,
  SERVER_ACTION_TIMEOUT,
  SIGNED_IN_TIMEOUT,
  signIn,
} from "./helpers";

/**
 * Staff page (client decision, Dec 2026): a Sales user records a sale, the
 * Owner sees it on the Staff page without reloading, opens the person and
 * prints their report. At 360px (cards) and 1280px (tables).
 */

let prisma: PrismaClient;
let productId = "";
const isMobile = (project: string) => project === "mobile-360";

test.beforeAll(() => {
  prisma = new PrismaClient({ datasourceUrl: getTestDatabaseUrl() });
});
test.afterAll(async () => {
  // products.spec.ts counts active products.
  if (productId) {
    await prisma.product.update({ where: { id: productId }, data: { isArchived: true } });
  }
  await prisma.$disconnect();
});

const staffEntry = (page: Page, project: string, name: string) =>
  page.getByTestId(isMobile(project) ? "staff-card" : "staff-row").filter({ hasText: name });

test("a sale shows up on the Staff page; the person's report prints", async ({
  browser,
}, testInfo) => {
  test.setTimeout(120_000);
  const project = testInfo.project.name;
  const tag = Date.now().toString(36);
  const name = `E2E Staff lamp ${project} ${tag}`;
  const owner = await prisma.user.findUniqueOrThrow({ where: { email: e2eUsers.role("OWNER") } });
  await prisma.$transaction(async (tx) => {
    const product = await createProduct(tx, {
      name,
      sku: `STF-${tag}`,
      sellingPrice: 7_500,
      costPrice: 4_000,
      createdById: owner.id,
    });
    productId = product.id;
    await receiveStock(tx, {
      items: [{ productId, quantity: 10, unitCost: 4_000 }],
      updateCostPrice: false,
      receivedById: owner.id,
    });
  });
  const viewport = isMobile(project)
    ? { viewport: { width: 360, height: 740 }, isMobile: true, hasTouch: true }
    : { viewport: { width: 1280, height: 800 } };

  // The Owner has the Staff page open.
  const ownerPage = await (await browser.newContext(viewport)).newPage();
  await signIn(ownerPage, e2eUsers.role("OWNER"), E2E_PASSWORD);
  await expect(ownerPage).toHaveURL("/dashboard", { timeout: SIGNED_IN_TIMEOUT });
  await ownerPage.goto("/staff");
  const seller = staffEntry(ownerPage, project, ROLE_USER_NAMES.SALES);
  await expect(seller).toHaveCount(1);
  const countBefore = Number(await seller.getByTestId("staff-today-count").textContent());

  // The Sales user sells 2 lamps.
  const salesPage = await (await browser.newContext(viewport)).newPage();
  await signIn(salesPage, e2eUsers.role("SALES"), E2E_PASSWORD);
  await expect(salesPage).toHaveURL("/dashboard", { timeout: SIGNED_IN_TIMEOUT });
  await salesPage.goto("/sales/new");
  const search = salesPage.getByRole("combobox", { name: "Search products" });
  await search.fill(name);
  await expect(salesPage.getByTestId("product-option").first()).toBeVisible();
  await search.press("Enter");
  await salesPage
    .getByTestId("cart-line")
    .filter({ hasText: name })
    .getByRole("textbox", { name: `Quantity of ${name}`, exact: true })
    .fill("2");
  await salesPage.getByRole("button", { name: "Complete sale" }).click();
  const recorded = salesPage.getByRole("dialog", { name: "Sale recorded" });
  await expect(recorded).toBeVisible({ timeout: SERVER_ACTION_TIMEOUT });
  const receipt = /R-\d{4}-\d{6}/.exec(
    (await recorded.getByTestId("sale-recorded").textContent()) ?? "",
  )![0];

  // The Owner's page updates by itself (focus triggers the same refresh as the 30 s timer).
  await ownerPage.evaluate(() => window.dispatchEvent(new Event("focus")));
  await expect(seller.getByTestId("staff-today-count")).toHaveText(String(countBefore + 1), {
    timeout: 15_000,
  });
  await expectNoHorizontalScroll(ownerPage);
  await ownerPage.screenshot({ path: `${SCREENSHOTS}/staff-${project}.png`, fullPage: true });

  // Open the person: today's sales, the new receipt, totals.
  await seller.getByTestId("staff-name").click();
  await expect(ownerPage).toHaveURL(/\/staff\/[^/?]+$/);
  const title = `Sales report — ${ROLE_USER_NAMES.SALES} — Today`;
  await expect(ownerPage.getByTestId("staff-report-title")).toHaveText(title);
  const sale = ownerPage
    .getByTestId(isMobile(project) ? "staff-sale-card" : "staff-sale-row")
    .filter({ hasText: receipt });
  await expect(sale).toContainText("₵150.00");
  await expect(sale).toContainText("Cash");
  await expect(sale.getByRole("link", { name: receipt })).toHaveAttribute("href", /^\/sales\//);
  await expect(ownerPage.getByTestId("total-sales")).toHaveText(String(countBefore + 1));

  // Periods: This week still includes it.
  await ownerPage.getByRole("link", { name: "This week" }).click();
  await expect(ownerPage.getByTestId("staff-report-title")).toHaveText(
    `Sales report — ${ROLE_USER_NAMES.SALES} — This week`,
  );
  await expect(
    ownerPage.getByTestId(isMobile(project) ? "staff-sale-card" : "staff-sale-row"),
  ).not.toHaveCount(0);
  await expectNoHorizontalScroll(ownerPage);

  // Requests from this person: a link to the filtered Requests page, or "No requests".
  const requests = ownerPage.getByRole("link", { name: /^Requests from / });
  if ((await requests.count()) > 0) {
    await requests.click();
    await expect(ownerPage).toHaveURL(/\/requests\?by=/);
    await expect(ownerPage.getByTestId("request-by-filter")).toContainText(ROLE_USER_NAMES.SALES);
    await ownerPage.goBack();
  } else {
    await expect(ownerPage.getByRole("button", { name: "No requests" })).toBeDisabled();
  }

  // Print report: the browser's print dialog, with a clean one-page layout.
  await ownerPage.evaluate(() => {
    (window as unknown as { printed: number }).printed = 0;
    window.print = () => {
      (window as unknown as { printed: number }).printed += 1;
    };
  });
  await ownerPage.getByRole("button", { name: "Print report" }).click();
  expect(await ownerPage.evaluate(() => (window as unknown as { printed: number }).printed)).toBe(
    1,
  );
  await ownerPage.emulateMedia({ media: "print" });
  await expect(ownerPage.getByTestId("print-business")).toBeVisible();
  await expect(ownerPage.getByTestId("staff-report-title")).toBeVisible();
  await expect(ownerPage.getByRole("navigation", { name: "Period" })).toBeHidden();
  await expect(ownerPage.getByRole("button", { name: "Print report" })).toBeHidden();
  await expect(ownerPage.getByRole("banner")).toBeHidden();
  await ownerPage.screenshot({ path: `${SCREENSHOTS}/staff-print-${project}.png`, fullPage: true });

  await ownerPage.context().close();
  await salesPage.context().close();
});
