import { expect, test, type Page } from "@playwright/test";

import { e2eProducts, e2eUsers, E2E_PASSWORD } from "./fixtures";
import { expectNoHorizontalScroll, SCREENSHOTS, SERVER_ACTION_TIMEOUT, signIn } from "./helpers";

/**
 * Product create / edit / change price / archive (UI spec §4.8–4.9, Task 4.2)
 * at 360px and 1280px. Each test archives the product it created at the end,
 * so the products list tests (exact counts of active products) are unaffected.
 */

const isMobile = (projectName: string) => projectName === "mobile-360";

async function chooseOption(page: Page, label: string, option: string) {
  await page.getByRole("combobox", { name: label }).click();
  await page.getByRole("option", { name: option, exact: true }).click();
}

/** Opens the product's ⋯ menu on its own page and picks an item. */
async function productMenu(page: Page, name: string, item: string) {
  await page.getByRole("button", { name: `Actions for ${name}` }).click();
  await page.getByRole("menuitem", { name: item }).click();
}

async function archiveFromProductPage(page: Page, name: string) {
  await productMenu(page, name, "Archive");
  const dialog = page.getByRole("alertdialog");
  await expect(dialog).toContainText("Its sales, stock and price history are kept");
  await dialog.getByRole("button", { name: "Archive" }).click();
  await expect(page.getByText(`${name} archived`)).toBeVisible();
  await expect(page.locator("main").getByText("Archived", { exact: true })).toBeVisible();
}

test("Owner registers a product with its starting quantity, then changes its price", async ({
  page,
}, testInfo) => {
  test.setTimeout(60_000);
  const project = testInfo.project.name;
  const name = `E2E Owner product ${project}`;

  await signIn(page, e2eUsers.role("OWNER"), E2E_PASSWORD);
  await expect(page).toHaveURL("/dashboard");
  await page.goto("/products");
  await page.getByRole("link", { name: "Add product" }).click();
  await expect(page).toHaveURL("/products/new");
  await expect(page.getByRole("heading", { name: "Add product" })).toBeVisible();

  // Starting quantity (blank = 0); the SKU is suggested and editable.
  await expect(page.getByLabel("Starting quantity")).toHaveValue("");
  await expect(page.getByLabel("SKU")).toHaveValue(/^JPI-\d{5}$/);

  // Required fields are checked before anything is sent.
  await page.getByRole("button", { name: "Add product" }).click();
  await expect(page.getByText("Enter the product name")).toBeVisible();
  await expect(page.getByText("Enter the selling price")).toBeVisible();
  await expect(page.getByText("Enter the cost price")).toBeVisible(); // required for the Owner too

  await page.getByLabel("Name *").fill(name);
  await chooseOption(page, "Category", e2eProducts.kitchenCategory);
  await chooseOption(page, "Unit *", "Carton");
  await page.getByLabel("Selling price *").fill("1,250.50");
  await page.getByLabel("Cost price *").fill("800");
  await page.getByLabel("Description").fill("Six per carton");
  await page.getByLabel("Starting quantity").fill("-3");
  await page.getByRole("button", { name: "Add product" }).click();
  await expect(page.getByText("Enter a whole number from 0 to 1,000,000")).toBeVisible();
  await page.getByLabel("Starting quantity").fill("12");
  if (isMobile(project)) {
    for (const control of [
      page.getByLabel("Name *"),
      page.getByRole("combobox", { name: "Unit *" }),
      page.getByLabel("Selling price *"),
      page.getByRole("button", { name: "Add product" }),
    ]) {
      expect((await control.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44);
    }
  }
  await expectNoHorizontalScroll(page);
  await page.screenshot({ path: `${SCREENSHOTS}/product-form-${project}.png`, fullPage: true });
  await page.getByRole("button", { name: "Add product" }).click();

  // Saved with its quantity and price in one step: straight to the product page.
  await expect(page).toHaveURL(/\/products\/[^/?]+$/, { timeout: SERVER_ACTION_TIMEOUT });
  await expect(page.getByText(`${name} added`)).toBeVisible();
  await expect(page.getByTestId("stat-stock-value")).toHaveText("12 in stock");

  // Find it in the list and open it by tapping the row / card.
  await page.goto(`/products?q=${encodeURIComponent(name)}`);
  const entry = page.getByTestId(isMobile(project) ? "product-card" : "product-row").first();
  await expect(entry).toContainText(name);
  await expect(entry).toContainText("₵1,250.50");
  await entry.getByText("12 in stock").click();
  await expect(page).toHaveURL(/\/products\/[^/?]+$/);
  await expect(page.getByTestId("product-title")).toHaveText(name);
  await expect(page.getByTestId("stat-price-value")).toHaveText("₵1,250.50");
  await expect(page.getByTestId("stat-cost-value")).toHaveText("₵800.00");

  // Change price: current values, a no-change save is refused, margin preview, then save.
  await productMenu(page, name, "Change price");
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByTestId("price-preview")).toContainText("₵1,250.50");
  await expect(dialog.getByTestId("new-margin")).toHaveText("36.0%");
  await dialog.getByRole("button", { name: "Save new price" }).click();
  await expect(dialog.getByText("The new prices are the same as the current ones")).toBeVisible();
  await dialog.getByLabel("New selling price").fill("1400");
  await dialog.getByLabel("New cost price").fill("840");
  await expect(dialog.getByTestId("new-margin")).toHaveText("40.0%");
  await dialog.getByLabel("Note (optional)").fill("New supplier price");
  await expectNoHorizontalScroll(page);
  await page.screenshot({ path: `${SCREENSHOTS}/change-price-${project}.png` });
  await dialog.getByRole("button", { name: "Save new price" }).click();
  await expect(page.getByText(`New price saved for ${name}`)).toBeVisible();
  await expect(dialog).toBeHidden();
  await expect(page.getByTestId("stat-price-value")).toHaveText("₵1,400.00");
  await expect(page.getByTestId("stat-cost-value")).toHaveText("₵840.00");

  await archiveFromProductPage(page, name);
});

test("Manager creates a product (cost required), then changes its selling price on edit", async ({
  page,
}, testInfo) => {
  test.setTimeout(60_000);
  const project = testInfo.project.name;
  const name = `E2E Manager product ${project}`;

  await signIn(page, e2eUsers.role("MANAGER"), E2E_PASSWORD);
  await expect(page).toHaveURL("/dashboard");
  await page.goto("/products/new");
  await page.getByLabel("Name *").fill(name);
  await page.getByLabel("Selling price *").fill("99");
  await page.getByRole("button", { name: "Add product" }).click();
  await expect(page.getByText("Enter the cost price")).toBeVisible(); // required for the Manager
  await page.getByLabel("Cost price *").fill("60");
  await page.getByLabel("Low-stock threshold").fill("2");
  await page.getByRole("button", { name: "Add product" }).click();

  await expect(page.getByTestId("product-title")).toHaveText(name, {
    timeout: SERVER_ACTION_TIMEOUT,
  });
  await expect(page.getByTestId("stat-stock-value")).toHaveText("Out of stock");
  // Managers may change the selling price (client decision), not the cost.
  await page.getByRole("button", { name: `Actions for ${name}` }).click();
  await expect(page.getByRole("menuitem", { name: "Change price" })).toBeVisible();
  await page.getByRole("menuitem", { name: "Edit" }).click();

  // Edit: the selling price is editable for the Manager, the cost read-only.
  await expect(page).toHaveURL(/\/products\/[^/]+\/edit$/);
  const price = page.getByLabel("Selling price *");
  await expect(price).toHaveValue("99.00");
  await expect(price).toBeEditable();
  // The cost is plain text, not a locked box.
  await expect(page.getByTestId("product-costPrice-value")).toHaveText("₵60.00");
  await expect(page.getByRole("textbox", { name: /Cost price/ })).toHaveCount(0);
  await expect(page.getByText("Only the owner can change the cost price")).toBeVisible();
  await price.fill("105");
  await page.getByLabel("Name *").fill(`${name} (renamed)`);
  await chooseOption(page, "Unit *", "Pack");
  await expectNoHorizontalScroll(page);
  await page.screenshot({
    path: `${SCREENSHOTS}/product-edit-manager-${project}.png`,
    fullPage: true,
  });
  await page.getByRole("button", { name: "Save changes" }).click();

  await expect(page.getByTestId("product-title")).toHaveText(`${name} (renamed)`);
  await expect(page.getByTestId("stat-price-value")).toHaveText("₵105.00");
  await expect(page.getByTestId("stat-cost-value")).toHaveText("₵60.00");

  await archiveFromProductPage(page, `${name} (renamed)`);
});
