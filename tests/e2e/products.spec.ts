import { readFile } from "node:fs/promises";

import { expect, test, type Locator, type Page } from "@playwright/test";

import { E2E_ACTIVE_PRODUCT_COUNT, e2eProducts, e2eUsers, E2E_PASSWORD } from "./fixtures";
import { expectNoHorizontalScroll, SCREENSHOTS, signIn } from "./helpers";

/**
 * Products list (UI spec §4.7, Task 4.1) at 360px (cards) and 1280px (table),
 * as the Owner (everything) and as Sales Staff (no cost, no export, no add).
 */

const isMobile = (projectName: string) => projectName === "mobile-360";
const { riceCooker, blender, kettle, radio } = e2eProducts;

/** The visible table row (desktop) or card (phone) for a product name. */
function productEntry(page: Page, projectName: string, name: string): Locator {
  const testId = isMobile(projectName) ? "product-card" : "product-row";
  return page.getByTestId(testId).filter({ has: page.getByText(name, { exact: true }) });
}

function visibleEntries(page: Page, projectName: string): Locator {
  return page.getByTestId(isMobile(projectName) ? "product-card" : "product-row");
}

async function chooseOption(page: Page, label: string, option: string) {
  await page.getByRole("combobox", { name: label }).click();
  await page.getByRole("option", { name: option, exact: true }).click();
}

/** Every visible control in the toolbar is at least 44px tall on phones. */
async function expectTouchTargets(page: Page) {
  const controls = [
    page.getByRole("searchbox", { name: "Search" }),
    page.getByRole("combobox", { name: "Category" }),
    page.getByRole("combobox", { name: "Stock" }),
    page.getByRole("link", { name: "Export CSV" }),
    page.getByRole("link", { name: "Add product" }),
  ];
  for (const control of controls) {
    const box = await control.boundingBox();
    expect(box?.height ?? 0).toBeGreaterThanOrEqual(44);
  }
}

test("Owner: stock badges, cost, filters, paging, CSV export and Add product", async ({
  page,
}, testInfo) => {
  test.setTimeout(60_000);
  const project = testInfo.project.name;

  await signIn(page, e2eUsers.role("OWNER"), E2E_PASSWORD);
  await expect(page).toHaveURL("/dashboard");
  await page.goto("/products");
  await expect(page.getByRole("heading", { level: 1, name: "Products" })).toBeVisible();
  await expect(page.getByTestId("product-count")).toHaveText(
    `Showing 1–25 of ${E2E_ACTIVE_PRODUCT_COUNT} products`,
  );

  // Stock badges: green / orange (default threshold 5) / red.
  const rice = productEntry(page, project, riceCooker.name);
  await expect(rice.getByTestId("stock-badge")).toHaveText("17 in stock");
  await expect(rice.getByTestId("stock-badge")).toHaveAttribute("data-status", "IN_STOCK");
  await expect(productEntry(page, project, blender.name).getByTestId("stock-badge")).toHaveText(
    "3 left",
  );
  await expect(productEntry(page, project, kettle.name).getByTestId("stock-badge")).toHaveAttribute(
    "data-status",
    "OUT",
  );
  await expect(productEntry(page, project, radio.name)).toHaveCount(0); // archived

  // Price and cost (Owner may see cost); sold in the last 30 days.
  if (isMobile(project)) {
    await expect(page.getByTestId("product-row").first()).toBeHidden(); // table hidden below 640px
    await expect(rice.getByTestId("product-price")).toHaveText(/₵450\.00$/);
    await expect(rice).toContainText(/Cost .*₵300\.00/);
    await expect(rice).toContainText("3 sold · 30d");
    await expectTouchTargets(page);
  } else {
    await expect(page.getByRole("columnheader", { name: "Cost" })).toBeVisible();
    await expect(page.getByRole("columnheader", { name: "Sold (30 days)" })).toBeVisible();
    await expect(rice.locator('[data-column="price"]')).toHaveText(/₵450\.00$/);
    await expect(rice.locator('[data-column="cost"]')).toHaveText(/₵300\.00$/);
    await expect(rice.locator('[data-column="sold"]')).toHaveText("3");
  }
  await expectNoHorizontalScroll(page);
  await page.screenshot({ path: `${SCREENSHOTS}/products-${project}.png`, fullPage: true });

  // Paging happens on the server.
  await page.getByRole("link", { name: "Next" }).click();
  await expect(page).toHaveURL(/[?&]page=2/);
  await expect(page.getByTestId("product-count")).toHaveText(
    `Showing 26–${E2E_ACTIVE_PRODUCT_COUNT} of ${E2E_ACTIVE_PRODUCT_COUNT} products`,
  );
  await expect(visibleEntries(page, project)).toHaveCount(E2E_ACTIVE_PRODUCT_COUNT - 25);

  // Search by name, then by SKU-like text; resets to page 1.
  await page.getByRole("searchbox", { name: "Search" }).fill("rice");
  await expect(page).toHaveURL(/[?&]q=rice/);
  await expect(page).not.toHaveURL(/page=/);
  await expect(visibleEntries(page, project)).toHaveCount(1);
  await expect(rice).toBeVisible();
  await page.getByRole("searchbox", { name: "Search" }).fill("");
  await expect(page).not.toHaveURL(/q=/);

  // Stock and category filters.
  await chooseOption(page, "Stock", "Low");
  await expect(visibleEntries(page, project)).toHaveCount(1);
  await expect(productEntry(page, project, blender.name)).toBeVisible();
  await chooseOption(page, "Stock", "Out");
  await expect(visibleEntries(page, project)).toHaveCount(1);
  await expect(productEntry(page, project, kettle.name)).toBeVisible();
  await chooseOption(page, "Stock", "Archived");
  // Other specs archive the products they create, so only check the seeded one is there.
  await expect(productEntry(page, project, radio.name)).toContainText("Archived");
  await expect(productEntry(page, project, riceCooker.name)).toHaveCount(0);
  await chooseOption(page, "Stock", "In stock");
  await chooseOption(page, "Category", e2eProducts.kitchenCategory);
  await expect(visibleEntries(page, project)).toHaveCount(1); // blender is low, not "in stock"
  await expect(rice).toBeVisible();
  await chooseOption(page, "Stock", "All");
  await expect(visibleEntries(page, project)).toHaveCount(2);

  // Empty state for a search with no matches.
  await page.getByRole("searchbox", { name: "Search" }).fill("no such product");
  await expect(page.getByTestId("products-empty")).toContainText("No products match");
  await expectNoHorizontalScroll(page);
  await page.getByRole("button", { name: "Clear filters" }).click();
  await expect(page.getByTestId("product-count")).toHaveText(
    `Showing 1–25 of ${E2E_ACTIVE_PRODUCT_COUNT} products`,
  );

  // CSV export of the filtered list, with the cost column.
  await chooseOption(page, "Category", e2eProducts.kitchenCategory);
  await expect(visibleEntries(page, project)).toHaveCount(2);
  const downloadPromise = page.waitForEvent("download");
  await page.getByRole("link", { name: "Export CSV" }).click();
  const download = await downloadPromise;
  expect(download.suggestedFilename()).toMatch(/^products-\d{4}-\d{2}-\d{2}\.csv$/);
  const csv = (await readFile((await download.path())!, "utf8")).replace("﻿", "");
  const lines = csv.trimEnd().split("\r\n");
  expect(lines[0]).toContain("Cost price (GHS)");
  expect(lines).toHaveLength(3); // header + blender + rice cooker
  expect(lines[1]).toMatch(/,E2E Blender,E2E Kitchen,Piece,320\.00,210\.00,3,5,Low stock,0,No$/);
  expect(lines[2]).toMatch(
    /,E2E Rice cooker,E2E Kitchen,Piece,450\.00,300\.00,17,5,In stock,3,No$/,
  );

  // The ⋯ menu offers the Owner every action.
  await rice.getByRole("button", { name: `Actions for ${riceCooker.name}` }).click();
  for (const item of ["Edit", "Change price", "Archive"]) {
    await expect(page.getByRole("menuitem", { name: item })).toBeVisible();
  }
  await page.keyboard.press("Escape");

  // "+ Add product" leads to the form.
  await page.getByRole("link", { name: "Add product" }).click();
  await expect(page).toHaveURL("/products/new");
  await expect(page.getByRole("heading", { name: "Add product" })).toBeVisible();
});

test("Sales Staff: no cost (not even in the page data), no export, no Add product", async ({
  page,
}, testInfo) => {
  const project = testInfo.project.name;

  await signIn(page, e2eUsers.role("SALES"), E2E_PASSWORD);
  await expect(page).toHaveURL("/dashboard");
  await page.goto("/products");
  await expect(page.getByRole("heading", { level: 1, name: "Products" })).toBeVisible();

  const rice = productEntry(page, project, riceCooker.name);
  await expect(rice.getByTestId("stock-badge")).toHaveText("17 in stock");
  if (isMobile(project)) {
    await expect(rice.getByTestId("product-price")).toHaveText(/₵450\.00$/);
  } else {
    await expect(rice.locator('[data-column="price"]')).toHaveText(/₵450\.00$/);
    await expect(page.getByRole("columnheader", { name: "Price" })).toBeVisible();
    await expect(page.getByRole("columnheader", { name: "Cost" })).toHaveCount(0);
  }
  await expect(page.getByText(/Cost/)).toHaveCount(0);
  await expect(page.getByRole("link", { name: "Export CSV" })).toHaveCount(0);
  await expect(page.getByRole("link", { name: "Add product" })).toHaveCount(0);
  await expect(page.getByTestId("product-actions")).toHaveCount(0); // no ⋯ menu at all
  await expectNoHorizontalScroll(page);
  await page.screenshot({ path: `${SCREENSHOTS}/products-sales-${project}.png`, fullPage: true });

  // The server never sends cost: not in the HTML, not in the React Server Components payload.
  const html = await (await page.request.get("/products")).text();
  const rsc = await (await page.request.get("/products", { headers: { RSC: "1" } })).text();
  for (const body of [html, rsc]) {
    expect(body).toContain(riceCooker.name);
    expect(body).not.toContain("costPrice");
    expect(body).not.toContain("300.00");
  }

  // Direct URLs are refused on the server.
  expect((await page.request.get("/products/export")).status()).toBe(403);
  expect((await page.goto("/products/new"))?.status()).toBe(403);

  // The product page opens; its edit form doesn't.
  await page.goto("/products");
  const href = await productEntry(page, project, riceCooker.name)
    .getByRole("link")
    .first()
    .getAttribute("href");
  expect(href).toMatch(/^\/products\/[^/]+$/);
  expect((await page.goto(href!))?.status()).toBe(200);
  await expect(page.getByTestId("product-title")).toHaveText(riceCooker.name);
  await expect(page.getByTestId("product-detail-cost")).toHaveCount(0);
  expect((await page.goto(`${href}/edit`))?.status()).toBe(403);
});
