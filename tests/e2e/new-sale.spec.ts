import { PrismaClient } from "@prisma/client";
import { expect, test, type Page } from "@playwright/test";

import { createProduct } from "@/server/services/products";
import { adjustStock } from "@/server/services/stock";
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
 * New Sale (UI spec §4.4, Task 6.2) at 360px and 1280px. Products are
 * created per test with unique names and archived at the end, so the
 * products list tests (exact counts) are unaffected.
 */

const isMobile = (projectName: string) => projectName === "mobile-360";

let prisma: PrismaClient;
const created: string[] = [];

test.beforeAll(() => {
  prisma = new PrismaClient({ datasourceUrl: getTestDatabaseUrl() });
});

test.afterAll(async () => {
  await prisma.product.updateMany({ where: { id: { in: created } }, data: { isArchived: true } });
  await prisma.$disconnect();
});

/** Creates products with stock through the real services (prices in pesewas). */
async function stockedProducts(items: { name: string; price: number; stock: number }[]) {
  const owner = await prisma.user.findUniqueOrThrow({ where: { email: e2eUsers.role("OWNER") } });
  return prisma.$transaction(async (tx) => {
    const products = [];
    for (const item of items) {
      products.push(
        await createProduct(tx, {
          name: item.name,
          sellingPrice: item.price,
          createdById: owner.id,
        }),
      );
    }
    await receiveStock(tx, {
      items: products.map((p, i) => ({
        productId: p.id,
        quantity: items[i]!.stock,
      })),
      receivedById: owner.id,
    });
    created.push(...products.map((p) => p.id));
    return products;
  });
}

async function addBySearch(page: Page, text: string) {
  const search = page.getByRole("combobox", { name: "Search products" });
  await search.fill(text);
  await expect(page.getByTestId("product-option").first()).toBeVisible();
  await search.press("Enter");
}

const cartLine = (page: Page, name: string) =>
  page.getByTestId("cart-line").filter({ hasText: name });

test("Sales Staff sells two products: total is right and stock drops on both", async ({
  page,
}, testInfo) => {
  test.setTimeout(90_000);
  const project = testInfo.project.name;
  const tag = `${project} ${Date.now().toString(36)}`;
  const [mango, papaya] = await stockedProducts([
    { name: `E2E Mango ${tag}`, price: 4_500, stock: 10 },
    { name: `E2E Papaya ${tag}`, price: 1_250, stock: 3 },
  ]);

  await signIn(page, e2eUsers.role("SALES"), E2E_PASSWORD);
  await expect(page).toHaveURL("/dashboard", { timeout: SIGNED_IN_TIMEOUT });
  await page.goto("/sales/new");

  // Sales Staff: today only, no discount.
  await expect(page.getByTestId("sale-date")).toContainText("Now ·");
  await expect(page.getByRole("button", { name: "Change" })).toHaveCount(0);
  await expect(page.getByLabel("Discount")).toHaveCount(0);
  await expect(page.getByText("Discount")).toHaveCount(0);
  const complete = page.getByRole("button", { name: "Complete sale" });
  await expect(complete).toBeDisabled();

  // A typical two-item sale, timed from the screen being ready to "Sale recorded".
  const started = Date.now();
  await addBySearch(page, `Mango ${tag}`);
  const mangoLine = cartLine(page, mango!.name);
  await mangoLine.getByRole("button", { name: `Increase quantity of ${mango!.name}` }).click();
  await mangoLine.getByRole("button", { name: `Increase quantity of ${mango!.name}` }).click();
  await expect(
    mangoLine.getByRole("textbox", { name: `Quantity of ${mango!.name}`, exact: true }),
  ).toHaveValue("3");
  await expect(mangoLine.getByTestId("line-total")).toHaveText("₵135.00");
  await expect(mangoLine).toContainText("₵45.00 × 3 = ₵135.00");

  await addBySearch(page, `Papaya ${tag}`);
  const papayaLine = cartLine(page, papaya!.name);
  await papayaLine
    .getByRole("textbox", { name: `Quantity of ${papaya!.name}`, exact: true })
    .fill("2");
  await expect(papayaLine.getByTestId("line-total")).toHaveText("₵25.00");

  const totalId = isMobile(project) ? "sale-total-bar" : "sale-total";
  await expect(page.getByTestId("sale-subtotal")).toHaveText("₵160.00");
  await expect(page.getByTestId(totalId)).toHaveText("₵160.00");
  // Cash and MoMo only (client decision), Cash first and chosen by default.
  const payment = page.getByRole("radiogroup", { name: "Payment method" });
  await expect(payment.getByRole("radio")).toHaveText(["Cash", "MoMo"]);
  await expect(payment.getByRole("radio", { name: "Cash" })).toHaveAttribute(
    "aria-checked",
    "true",
  );
  await page.getByRole("radio", { name: "MoMo" }).click();
  await expect(page.getByRole("radio", { name: "MoMo" })).toHaveAttribute("aria-checked", "true");

  await expectNoHorizontalScroll(page);
  if (isMobile(project)) {
    for (const control of [
      page.getByRole("combobox", { name: "Search products" }),
      mangoLine.getByRole("textbox", { name: `Quantity of ${mango!.name}`, exact: true }),
      mangoLine.getByRole("button", { name: `Increase quantity of ${mango!.name}` }),
      mangoLine.getByRole("button", { name: `Remove ${mango!.name}` }),
      page.getByRole("radio", { name: "Cash" }),
      complete,
    ]) {
      expect((await control.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    }
    // The ✕ sits on the same line as the quantity stepper, inside the row.
    const stepper = (await mangoLine
      .getByRole("button", { name: `Increase quantity of ${mango!.name}` })
      .boundingBox())!;
    const remove = (await mangoLine
      .getByRole("button", { name: `Remove ${mango!.name}` })
      .boundingBox())!;
    const row = (await mangoLine.boundingBox())!;
    expect(Math.abs(remove.y - stepper.y)).toBeLessThanOrEqual(2);
    expect(remove.width).toBeGreaterThanOrEqual(44);
    expect(remove.x + remove.width).toBeLessThanOrEqual(row.x + row.width);
    await expect(page.getByTestId("sale-sticky-bar")).toBeInViewport();
  }
  await page.screenshot({ path: `${SCREENSHOTS}/new-sale-cart-${project}.png`, fullPage: true });

  await complete.click();
  const dialog = page.getByRole("dialog", { name: "Sale recorded" });
  await expect(dialog).toBeVisible({ timeout: SERVER_ACTION_TIMEOUT });
  const elapsed = Date.now() - started;
  console.log(`[new-sale ${project}] typical 2-item sale took ${(elapsed / 1000).toFixed(1)} s`);
  expect(elapsed).toBeLessThan(30_000);
  await expect(dialog.getByTestId("sale-recorded")).toHaveText(
    /^Receipt R-\d{4}-\d{6} · ₵160\.00$/,
  );
  await expect(dialog.getByRole("link", { name: "Print receipt" })).toHaveAttribute(
    "href",
    /^\/sales\/[^/?]+\?print=1$/,
  );
  await page.screenshot({ path: `${SCREENSHOTS}/new-sale-done-${project}.png` });

  // New sale: empty cart, focus back in the search box.
  await dialog.getByRole("button", { name: "New sale" }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByTestId("cart-line")).toHaveCount(0);
  await expect(page.getByRole("combobox", { name: "Search products" })).toBeFocused();

  // The receipt link works for the seller (placeholder until Task 6.3).
  const sale = await prisma.sale.findFirstOrThrow({
    where: { items: { some: { productId: mango!.id } } },
  });
  expect(sale).toMatchObject({ total: 16_000, paymentMethod: "MOBILE_MONEY" });

  // Stock dropped on both product pages.
  await page.goto(`/products/${mango!.id}`);
  await expect(page.getByTestId("stat-stock-value")).toHaveText("7 in stock");
  await page.goto(`/products/${papaya!.id}`);
  await expect(page.getByTestId("stat-stock-value")).toHaveText("1 left");
});

test("Overselling is blocked; a stock change during the sale keeps the cart and marks the row", async ({
  page,
}, testInfo) => {
  test.setTimeout(90_000);
  const project = testInfo.project.name;
  const tag = `${project} ${Date.now().toString(36)}`;
  const [guava] = await stockedProducts([{ name: `E2E Guava ${tag}`, price: 2_000, stock: 2 }]);

  await signIn(page, e2eUsers.role("OWNER"), E2E_PASSWORD);
  await expect(page).toHaveURL("/dashboard", { timeout: SIGNED_IN_TIMEOUT });
  await page.goto("/sales/new");

  // Owner sees the back-date and discount controls.
  await expect(page.getByRole("button", { name: "Change" })).toBeVisible();
  await expect(page.getByLabel("Discount", { exact: true })).toBeVisible();

  // Typing more than is in stock caps the quantity.
  await addBySearch(page, `Guava ${tag}`);
  const line = cartLine(page, guava!.name);
  const quantity = line.getByRole("textbox", { name: `Quantity of ${guava!.name}`, exact: true });
  await quantity.fill("9");
  await expect(quantity).toHaveValue("2");
  await expect(line.getByTestId("line-message")).toHaveText("Only 2 available");
  await expect(
    line.getByRole("button", { name: `Increase quantity of ${guava!.name}` }),
  ).toBeDisabled();

  // An out-of-stock product is listed but can't be picked.
  const search = page.getByRole("combobox", { name: "Search products" });
  await search.fill("E2E Kettle");
  const kettle = page.getByTestId("product-option").filter({ hasText: "E2E Kettle" });
  await expect(kettle).toHaveAttribute("data-disabled", "true");
  await expect(kettle.getByTestId("stock-badge")).toHaveText("Out of stock");
  await search.press("Escape");

  // 10 % discount on ₵40.00.
  await page.getByRole("radio", { name: "Percent" }).click();
  await page.getByLabel("Discount", { exact: true }).fill("10");
  const totalId = isMobile(project) ? "sale-total-bar" : "sale-total";
  await expect(page.getByTestId(totalId)).toHaveText("₵36.00");

  // Someone else takes one meanwhile: the server refuses, the cart stays, the row is marked.
  await prisma.$transaction((tx) =>
    adjustStock(tx, {
      productId: guava!.id,
      quantityChange: -1,
      reason: "DAMAGED",
      adjustedById: guava!.createdById,
    }),
  );
  await page.getByRole("button", { name: "Complete sale" }).click();
  await expect(line).toHaveAttribute("data-error", "true", { timeout: SERVER_ACTION_TIMEOUT });
  await expect(line.getByTestId("line-message")).toHaveText(`Only 1 of "${guava!.name}" left now`);
  await expect(page.getByTestId("cart-line")).toHaveCount(1);
  await expect(page.getByRole("button", { name: "Complete sale" })).toBeDisabled();
  await page.screenshot({ path: `${SCREENSHOTS}/new-sale-stock-error-${project}.png` });

  // Fix the quantity and finish.
  await line.getByRole("button", { name: `Decrease quantity of ${guava!.name}` }).click();
  await expect(quantity).toHaveValue("1");
  await expect(page.getByTestId(totalId)).toHaveText("₵18.00");
  if (!isMobile(project)) {
    await page.keyboard.press("Control+Enter");
  } else {
    await page.getByRole("button", { name: "Complete sale" }).click();
  }
  await expect(page.getByRole("dialog", { name: "Sale recorded" })).toBeVisible({
    timeout: SERVER_ACTION_TIMEOUT,
  });
  expect(
    await prisma.sale.findFirstOrThrow({ where: { items: { some: { productId: guava!.id } } } }),
  ).toMatchObject({ subtotal: 2_000, discount: 200, total: 1_800 });
});

test("Keyboard: / focuses the search and Enter adds the highlighted product", async ({
  page,
}, testInfo) => {
  test.skip(isMobile(testInfo.project.name), "Keyboard shortcuts are for desktop");
  const tag = `kb ${Date.now().toString(36)}`;
  const [lime] = await stockedProducts([{ name: `E2E Lime ${tag}`, price: 500, stock: 5 }]);

  await signIn(page, e2eUsers.role("SALES"), E2E_PASSWORD);
  await expect(page).toHaveURL("/dashboard", { timeout: SIGNED_IN_TIMEOUT });
  await page.goto("/sales/new");
  await page.locator("body").click();
  await page.keyboard.press("/");
  const search = page.getByRole("combobox", { name: "Search products" });
  await expect(search).toBeFocused();
  await page.keyboard.type(`Lime ${tag}`);
  await expect(page.getByTestId("product-option")).toHaveCount(1);
  await page.keyboard.press("Enter");
  await expect(cartLine(page, lime!.name)).toBeVisible();
  await expect(search).toHaveValue("");
});
