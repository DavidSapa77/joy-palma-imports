import { randomUUID } from "node:crypto";

import { PrismaClient } from "@prisma/client";
import { expect, test, type Page } from "@playwright/test";

import { createProduct } from "@/server/services/products";
import { recordSale } from "@/server/services/sales";
import { receiveStock } from "@/server/services/stock-in";

import { getTestDatabaseUrl } from "../integration/test-env";

import { e2eUsers, E2E_PASSWORD } from "./fixtures";
import {
  expectNoHorizontalScroll,
  SCREENSHOTS,
  SERVER_ACTION_TIMEOUT,
  SIGNED_IN_TIMEOUT,
  signIn,
  switchUser,
} from "./helpers";

/**
 * Sales history, receipt and void (Task 6.3, UI spec §4.5–4.6) at 360px and
 * 1280px. Products are created per test with unique names and archived at the
 * end, so the products list tests (exact counts) are unaffected.
 */

let prisma: PrismaClient;
const created: string[] = [];

test.beforeAll(() => {
  prisma = new PrismaClient({ datasourceUrl: getTestDatabaseUrl() });
});

test.afterAll(async () => {
  await prisma.product.updateMany({ where: { id: { in: created } }, data: { isArchived: true } });
  await prisma.$disconnect();
});

const userId = async (role: "OWNER" | "MANAGER" | "SALES" | "VIEWER") =>
  (await prisma.user.findUniqueOrThrow({ where: { email: e2eUsers.role(role) } })).id;

/** A product with stock, created through the real services (prices in pesewas). */
async function stockedProduct(name: string, price: number, stock: number) {
  const owner = await userId("OWNER");
  return prisma.$transaction(async (tx) => {
    const p = await createProduct(tx, {
      name,
      sellingPrice: price,
      createdById: owner,
    });
    await receiveStock(tx, {
      items: [{ productId: p.id, quantity: stock }],
      receivedById: owner,
    });
    created.push(p.id);
    return p;
  });
}

const stockOf = async (id: string) =>
  (await prisma.product.findUniqueOrThrow({ where: { id } })).quantityInStock;

/** Replaces window.print so the test can count calls instead of opening a dialog. */
async function stubPrint(page: Page) {
  await page.addInitScript(() => {
    const w = window as unknown as { __printed: number };
    w.__printed = 0;
    window.print = () => {
      w.__printed += 1;
    };
  });
}
const printCount = (page: Page) =>
  page.evaluate(() => (window as unknown as { __printed: number }).__printed);

test("Sales Staff sells and prints the receipt; Manager voids it and the stock comes back", async ({
  page,
}, testInfo) => {
  test.setTimeout(120_000);
  const project = testInfo.project.name;
  const tag = randomUUID().slice(0, 6);
  const product = await stockedProduct(`Cocoa butter ${tag}`, 3_500, 6);

  // ---- Sales Staff records a sale and prints the receipt ----
  await stubPrint(page);
  await signIn(page, e2eUsers.role("SALES"), E2E_PASSWORD);
  await page.goto("/sales/new");
  const search = page.getByRole("combobox", { name: "Search products" });
  await search.fill(`Cocoa butter ${tag}`);
  await expect(page.getByTestId("product-option").first()).toBeVisible();
  await search.press("Enter");
  await page.getByRole("button", { name: `Increase quantity of ${product.name}` }).click();
  await page.getByRole("button", { name: "Complete sale" }).click();
  const dialog = page.getByRole("dialog", { name: "Sale recorded" });
  await expect(dialog).toBeVisible({ timeout: SERVER_ACTION_TIMEOUT });
  const receiptNumber = /Receipt (R-\d{4}-\d{6})/.exec(
    (await dialog.getByTestId("sale-recorded").textContent()) ?? "",
  )![1]!;
  expect(await stockOf(product.id)).toBe(4);

  await dialog.getByRole("link", { name: "Print receipt" }).click();
  // The receipt page, with ?print=1 already dropped from the URL.
  await expect(page).toHaveURL(/\/sales\/(?!new$)[^/?]+$/, { timeout: SIGNED_IN_TIMEOUT });
  const saleUrl = new URL(page.url()).pathname;
  const receipt = page.getByTestId("receipt");
  await expect(receipt.getByTestId("receipt-number")).toHaveText(`Receipt ${receiptNumber}`);
  await expect(receipt.getByTestId("receipt-line")).toHaveCount(1);
  await expect(receipt.getByTestId("receipt-line")).toContainText(product.name);
  await expect(receipt.getByTestId("receipt-line")).toContainText("2 × ₵35.00");
  await expect(receipt.getByTestId("receipt-total")).toHaveText("₵70.00");
  await expect(receipt.getByTestId("receipt-payment")).toHaveText("Cash");
  await expect(receipt).toContainText("Served by: Sam Sales");
  await expect(page.getByTestId("sale-status")).toHaveText("Completed");
  // The print dialog opened by itself, once; the Print button opens it again.
  await expect.poll(() => printCount(page)).toBe(1);
  await page.getByRole("button", { name: "Print", exact: true }).click();
  await expect.poll(() => printCount(page)).toBe(2);
  // Sales Staff: no Void.
  await expect(page.getByRole("button", { name: "Void sale" })).toHaveCount(0);
  await expectNoHorizontalScroll(page);
  await page.screenshot({ path: `${SCREENSHOTS}/sale-receipt-${project}.png`, fullPage: true });

  // Printed: only the receipt, no app chrome or buttons.
  await page.emulateMedia({ media: "print" });
  await expect(receipt).toBeVisible();
  await expect(page.getByRole("button", { name: "Print", exact: true })).toBeHidden();
  await expect(page.getByRole("button", { name: "Account menu" })).toBeHidden();
  await expect(page.getByRole("navigation", { name: "Bottom navigation" })).toBeHidden();
  const printed = (await receipt.boundingBox())!;
  expect(printed.width).toBeLessThanOrEqual(page.viewportSize()!.width);
  await page.screenshot({ path: `${SCREENSHOTS}/sale-receipt-print-${project}.png` });
  await page.emulateMedia({ media: "screen" });

  // A4 fallback.
  await page.getByRole("link", { name: "A4" }).click();
  await expect(receipt).toHaveAttribute("data-paper", "a4");

  // My sales today lists it, with the footer total.
  await page.goto("/sales");
  await expect(page.getByRole("heading", { name: "My sales today" })).toBeVisible();
  await expect(page.getByLabel("From")).toHaveCount(0); // own sales from today only
  await page.getByLabel("Receipt # or customer").fill(receiptNumber);
  await page.getByRole("button", { name: "Filter" }).click();
  await expect(page).toHaveURL(new RegExp(`q=${receiptNumber}`));
  const footer =
    project === "mobile-360"
      ? page.getByTestId("sale-footer-text")
      : page.getByTestId("sale-footer").locator('[data-column="total"]');
  await expect(footer).toContainText("₵70.00");
  await expectNoHorizontalScroll(page);

  // ---- Manager voids it ----
  await switchUser(page, e2eUsers.role("MANAGER"), E2E_PASSWORD);
  await page.goto(`/sales?q=${receiptNumber}`);
  await expect(page.getByRole("heading", { name: "Sales history" })).toBeVisible();
  await page.getByRole("link", { name: receiptNumber }).filter({ visible: true }).click();
  await expect(page).toHaveURL(new RegExp(`${saleUrl}$`));
  // No cost or profit, for anyone.
  await expect(page.getByTestId("sale-profit")).toHaveCount(0);
  await expect(page.locator("main")).not.toContainText(/cost|profit|margin/i);

  await page.getByRole("button", { name: "Void sale" }).click();
  const confirm = page.getByRole("alertdialog", { name: `Void sale ${receiptNumber}?` });
  await expect(confirm).toBeVisible();
  await confirm.getByRole("button", { name: "Void sale" }).click();
  await expect(confirm).toContainText("Enter a reason for voiding this sale");
  await confirm.getByLabel("Reason").fill(`Customer returned it ${tag}`);
  await confirm.getByRole("button", { name: "Void sale" }).click();
  await expect(confirm).toBeHidden({ timeout: SERVER_ACTION_TIMEOUT });

  await expect(page.getByTestId("sale-status")).toHaveText("Void");
  await expect(page.getByTestId("void-stamp")).toBeVisible();
  await expect(page.getByTestId("void-notice")).toContainText(`Customer returned it ${tag}`);
  await expect(page.getByTestId("void-notice")).toContainText("by Mara Manager");
  await expect(page.getByRole("button", { name: "Void sale" })).toHaveCount(0);
  await expectNoHorizontalScroll(page);
  await page.screenshot({ path: `${SCREENSHOTS}/sale-void-${project}.png`, fullPage: true });

  // Stock is back, through a SALE_VOID movement linked to the receipt.
  expect(await stockOf(product.id)).toBe(6);
  await page.goto(`/products/${product.id}`);
  await expect(page.getByTestId("stat-stock-value")).toHaveText("6 in stock");
  await page.goto(`/products/${product.id}?tab=movements`);
  const voidLinks = page.getByRole("link", { name: receiptNumber }).filter({ visible: true });
  await expect(voidLinks).toHaveCount(2); // the sale and its void
  await expect(voidLinks.first()).toHaveAttribute("href", saleUrl);

  // The list shows it as void, and the footer leaves it out.
  await page.goto(`/sales?q=${receiptNumber}`);
  const statusCell =
    project === "mobile-360"
      ? page.getByTestId("sale-card").first()
      : page.getByTestId("sale-row").first();
  await expect(statusCell).toContainText("Void");
  await expect(footer).toContainText("₵0.00");
});

test("Sales Staff can't open other staff members' or older sales; Viewers can't void", async ({
  page,
}) => {
  const tag = randomUUID().slice(0, 6);
  const product = await stockedProduct(`Shea soap ${tag}`, 1_200, 10);
  const [owner, sales] = await Promise.all([userId("OWNER"), userId("SALES")]);
  const ownersSale = await prisma.$transaction((tx) =>
    recordSale(tx, { items: [{ productId: product.id, quantity: 1 }], soldById: owner }),
  );
  const myOldSale = await prisma.$transaction((tx) =>
    recordSale(tx, {
      items: [{ productId: product.id, quantity: 1 }],
      soldById: sales,
      soldAt: new Date(Date.now() - 3 * 24 * 60 * 60 * 1000),
    }),
  );

  await signIn(page, e2eUsers.role("SALES"), E2E_PASSWORD);
  for (const sale of [ownersSale, myOldSale]) {
    const response = await page.goto(`/sales/${sale.id}`);
    expect(response?.status()).toBe(404);
    await expect(page.getByTestId("receipt")).toHaveCount(0);
    await page.goto(`/sales?q=${sale.receiptNumber}`);
    await expect(page.getByRole("link", { name: sale.receiptNumber })).toHaveCount(0);
  }

  await switchUser(page, e2eUsers.role("VIEWER"), E2E_PASSWORD);
  await page.goto(`/sales/${ownersSale.id}`);
  await expect(page.getByTestId("receipt-number")).toHaveText(
    `Receipt ${ownersSale.receiptNumber}`,
  );
  await expect(page.getByTestId("sale-profit")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Void sale" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Print", exact: true })).toBeVisible();
});

test("Old card sales still show as 'Card (old)'; payment choices are Cash and MoMo", async ({
  page,
}) => {
  const tag = randomUUID().slice(0, 6);
  const product = await stockedProduct(`Old card kettle ${tag}`, 12_000, 3);
  const ownerId = await userId("OWNER");
  // Recorded before the business took Cash and MoMo only (January 2017, no other test uses it).
  const old = await prisma.$transaction((tx) =>
    recordSale(tx, {
      items: [{ productId: product.id, quantity: 1 }],
      soldById: ownerId,
      soldAt: new Date("2017-01-10T10:00:00Z"),
      paymentMethod: "CARD",
      customerName: `Old card ${tag}`,
      timeZone: "Africa/Accra",
    }),
  );

  await signIn(page, e2eUsers.role("OWNER"), E2E_PASSWORD);
  await expect(page).toHaveURL("/dashboard", { timeout: SIGNED_IN_TIMEOUT });
  const options = () =>
    page.locator("#filter-payment option").evaluateAll((els) => els.map((e) => e.textContent));

  // A period with the old sale: it lists as it was, and the filter offers it.
  await page.goto(
    `/sales?from=2017-01-01&to=2017-01-31&q=${encodeURIComponent(old.receiptNumber)}`,
  );
  await expect(page.locator("main")).toContainText(old.receiptNumber);
  await expect(page.locator("main")).toContainText("Card (old)");
  await expect(page.locator("main")).toContainText("₵120.00");
  expect(await options()).toEqual(["Any", "Cash", "MoMo", "Card (old)"]);
  await expectNoHorizontalScroll(page);

  // Its receipt too.
  await page.goto(`/sales/${old.id}`);
  await expect(page.getByTestId("receipt").getByTestId("receipt-payment")).toHaveText("Card (old)");

  // A period without old methods offers Cash and MoMo only.
  await page.goto("/sales?from=2017-02-01&to=2017-02-28");
  expect(await options()).toEqual(["Any", "Cash", "MoMo"]);
});
