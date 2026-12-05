import { PrismaClient } from "@prisma/client";
import { expect, test } from "@playwright/test";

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
} from "./helpers";

/**
 * Stock page (client decision, Dec 2026): a product that runs low after sales
 * shows up under "Needs restock" (and in the menu badge); Restock adds the
 * delivery and it leaves the list. At 360px and 1280px.
 */

let prisma: PrismaClient;
let productId = "";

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

test("a product that runs low after sales is restocked from the Stock page", async ({
  page,
}, testInfo) => {
  test.setTimeout(90_000);
  const project = testInfo.project.name;
  const name = `E2E Stock kettle ${Date.now().toString(36)}`;
  const owner = await prisma.user.findUniqueOrThrow({ where: { email: e2eUsers.role("OWNER") } });
  const sales = await prisma.user.findUniqueOrThrow({ where: { email: e2eUsers.role("SALES") } });
  // 6 in stock, low at 3 or fewer.
  await prisma.$transaction(async (tx) => {
    const product = await createProduct(tx, {
      name,
      sku: `STK-${Date.now().toString(36)}`,
      sellingPrice: 15_000,
      costPrice: 9_000,
      lowStockThreshold: 3,
      createdById: owner.id,
    });
    productId = product.id;
    await receiveStock(tx, {
      items: [{ productId, quantity: 6, unitCost: 9_000 }],
      updateCostPrice: false,
      receivedById: owner.id,
    });
  });

  await signIn(page, e2eUsers.role("OWNER"), E2E_PASSWORD);
  await expect(page).toHaveURL("/dashboard", { timeout: SIGNED_IN_TIMEOUT });
  await page.goto("/stock");
  const list = page.getByTestId("restock-list");
  const row = page.getByTestId("stock-row").filter({ hasText: name });
  await expect(list).toBeVisible();
  await expect(row).toHaveCount(0);
  const countBefore = Number(await page.getByTestId("restock-count").textContent());

  // Two sales take it to 2 left.
  for (const quantity of [3, 1]) {
    await prisma.$transaction((tx) =>
      recordSale(tx, {
        items: [{ productId, quantity }],
        soldById: sales.id,
        paymentMethod: "CASH",
      }),
    );
  }
  await page.reload();
  await expect(row).toHaveCount(1);
  await expect(row.getByTestId("stock-badge")).toHaveText("2 left");
  await expect(row).toContainText("₵150.00");
  await expect(page.getByTestId("restock-count")).toHaveText(String(countBefore + 1));
  // Out-of-stock products come first.
  const statuses = await list
    .getByTestId("stock-badge")
    .evaluateAll((els) => els.map((el) => el.getAttribute("data-status")));
  expect(
    statuses.indexOf("LOW") === -1 || !statuses.slice(statuses.indexOf("LOW")).includes("OUT"),
  ).toBe(true);
  if (project === "desktop-1280") {
    await expect(
      page.getByRole("navigation", { name: "Main" }).getByTestId("nav-badge-stock"),
    ).toContainText(String(countBefore + 1));
  }
  await expectNoHorizontalScroll(page);
  await page.screenshot({ path: `${SCREENSHOTS}/stock-${project}.png`, fullPage: true });

  // Restock: the current quantity is shown, the quantity is required.
  await row.getByRole("button", { name: `Restock ${name}` }).click();
  const dialog = page.getByRole("dialog", { name: "Restock" });
  await expect(dialog).toContainText(name);
  // Plain text, not a box: focus goes straight to "Quantity arriving".
  await expect(dialog.getByTestId("restock-current-value")).toHaveText("2 pieces");
  await expect(dialog.getByRole("textbox", { name: /Current quantity/ })).toHaveCount(0);
  await expect(dialog.getByLabel("Quantity arriving *")).toBeFocused();
  await expect(dialog.getByLabel("Selling price")).toHaveValue("150.00");
  await dialog.getByRole("button", { name: "Save" }).click();
  await expect(dialog.getByText(/Enter how many arrived/)).toBeVisible();
  await dialog.getByLabel("Quantity arriving *").fill("10");
  await dialog.getByLabel("Note (optional)").fill("Weekly delivery");
  await expectNoHorizontalScroll(page);
  await page.screenshot({ path: `${SCREENSHOTS}/restock-${project}.png` });
  await dialog.getByRole("button", { name: "Save" }).click();
  await expect(dialog).toBeHidden({ timeout: SERVER_ACTION_TIMEOUT });
  await expect(page.getByText(`Added 10 to ${name} — now 12 in stock`)).toBeVisible();

  // No longer low: it leaves the list.
  await expect(row).toHaveCount(0);
  await expect(page.getByTestId("restock-count")).toHaveText(String(countBefore));
  expect(
    (await prisma.product.findUniqueOrThrow({ where: { id: productId } })).quantityInStock,
  ).toBe(12);

  // "All products" lists it, with a Restock button too.
  await page.getByRole("link", { name: "All products" }).click();
  await expect(page).toHaveURL("/stock?view=all");
  await page.getByLabel("Find a product to restock").fill(name);
  await page.getByLabel("Find a product to restock").press("Enter");
  await expect(page).toHaveURL(/[?&]q=/);
  const allRow = page.getByTestId("all-stock-list").getByTestId("stock-row");
  await expect(allRow).toHaveCount(1);
  await expect(allRow.getByTestId("stock-badge")).toHaveText("12 in stock");
  await expect(allRow.getByRole("button", { name: `Restock ${name}` })).toBeVisible();
  await expectNoHorizontalScroll(page);
});
