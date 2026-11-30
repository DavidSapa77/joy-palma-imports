import { expect, test, type Locator, type Page } from "@playwright/test";

import { e2eUsers, E2E_PASSWORD } from "./fixtures";
import { expectNoHorizontalScroll, SCREENSHOTS, signIn } from "./helpers";

/**
 * Stock-in (UI spec §4.10, Task 5.1) at 360px and 1280px: the Owner receives
 * two products — one created first and pre-filled through ?productId=, one
 * created inline from the form — and stock goes up on both product pages.
 * Both products are archived at the end, so the products list tests (exact
 * counts of active products) are unaffected.
 */

const isMobile = (projectName: string) => projectName === "mobile-360";

async function archive(page: Page, name: string) {
  await page.getByRole("button", { name: `Actions for ${name}` }).click();
  await page.getByRole("menuitem", { name: "Archive" }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Archive" }).click();
  await expect(page.getByText(`${name} archived`)).toBeVisible();
}

async function pickProduct(page: Page, line: number, name: string) {
  await page.getByRole("combobox", { name: new RegExp(`^Product, line ${line}`) }).click();
  await page.getByPlaceholder("Search by name or SKU…").fill(name);
  await page.getByRole("option", { name: new RegExp(name) }).click();
}

async function expectTouchTargets(controls: Locator[]) {
  for (const control of controls) {
    expect((await control.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44);
  }
}

test("Owner receives two products, one created inline; stock goes up on both", async ({
  page,
}, testInfo) => {
  test.setTimeout(90_000);
  const project = testInfo.project.name;
  // Unique per run, so the test can be repeated (--repeat-each, retries) on the same database.
  const tag = `${project} ${Date.now().toString(36)}`;
  const lamp = `E2E SI lamp ${tag}`;
  const fan = `E2E SI fan ${tag}`;
  const supplier = `E2E Shipper ${tag}`;

  await signIn(page, e2eUsers.role("OWNER"), E2E_PASSWORD);
  await expect(page).toHaveURL("/dashboard");

  // Product 1: created first, then "Receive initial stock now?" → ?productId= pre-fills line 1.
  await page.goto("/products/new");
  await page.getByLabel("Name *").fill(lamp);
  await page.getByLabel("Selling price *").fill("120");
  await page.getByLabel("Cost price *").fill("70");
  await page.getByRole("button", { name: "Add product" }).click();
  await page
    .getByTestId("receive-stock-prompt")
    .getByRole("link", { name: "Receive stock" })
    .click();
  await expect(page).toHaveURL(/\/stock\/in\/new\?productId=/);
  await expect(page.getByRole("heading", { name: "Receive stock" })).toBeVisible();
  await expect(page.getByRole("combobox", { name: `Product, line 1: ${lamp}` })).toBeVisible();
  await expect(page.getByLabel("Unit cost, line 1")).toHaveValue("70.00");
  await expect(page.getByLabel("Update product cost price to this cost")).toBeChecked();
  await page.getByLabel("Quantity, line 1").fill("12");
  await expect(page.getByTestId("line-cost").first()).toHaveText("₵840.00");

  // Product 2: "+ New product" opens the product form in a sheet and fills line 2.
  await page.getByRole("button", { name: "New product" }).click();
  const sheet = page.getByTestId("new-product-sheet");
  await expect(sheet.getByRole("heading", { name: "New product" })).toBeVisible();
  await sheet.getByLabel("Name *").fill(fan);
  await sheet.getByLabel("Selling price *").fill("300");
  await sheet.getByLabel("Cost price *").fill("180");
  await sheet.getByRole("button", { name: "Add product" }).click();
  await expect(sheet).toBeHidden();
  await expect(page.getByRole("combobox", { name: `Product, line 2: ${fan}` })).toBeVisible();
  await expect(page.getByLabel("Unit cost, line 2")).toHaveValue("180.00");
  await page.getByLabel("Quantity, line 2").fill("8");

  // The same product on another line: merged when the cost matches, refused when it doesn't.
  await page.getByRole("button", { name: "Add line" }).click();
  await pickProduct(page, 3, lamp);
  await expect(page.getByTestId("duplicate-line")).toContainText("will be merged on save");
  await page.getByLabel("Unit cost, line 3").fill("75");
  await expect(page.getByTestId("duplicate-line")).toContainText("with different unit costs");
  await expect(page.getByRole("button", { name: "Save stock-in" })).toBeDisabled();
  await page.getByRole("button", { name: "Remove line 3" }).click();
  await expect(page.getByTestId("duplicate-line")).toHaveCount(0);

  // Footer totals: 12 × ₵70 + 8 × ₵180.
  await expect(page.getByTestId("total-units")).toHaveText("20");
  await expect(page.getByTestId("total-cost")).toHaveText("₵2,280.00");

  await page.getByLabel("Supplier / shipment ref").fill(supplier);
  if (isMobile(project)) {
    await expectTouchTargets([
      page.getByRole("combobox", { name: /^Product, line 1/ }),
      page.getByLabel("Quantity, line 1"),
      page.getByLabel("Unit cost, line 1"),
      page.getByRole("button", { name: "Remove line 1" }),
      page.getByRole("button", { name: "Add line" }),
      page.getByRole("button", { name: "Save stock-in" }),
    ]);
  }
  await expectNoHorizontalScroll(page);
  await page.screenshot({ path: `${SCREENSHOTS}/stock-in-form-${project}.png`, fullPage: true });
  await page.getByRole("button", { name: "Save stock-in" }).click();

  // Detail page.
  await expect(page).toHaveURL(/\/stock\/in\/[^/?]+$/);
  const detailUrl = page.url();
  const reference = (await page.getByTestId("stockin-reference").textContent()) ?? "";
  expect(reference).toMatch(/^SI-\d{4}-\d{4,}$/);
  await expect(page.getByText(`Stock-in ${reference} saved`)).toBeVisible();
  await expect(page.getByTestId("detail-total-units")).toHaveText("20");
  await expect(page.getByTestId("detail-total-cost")).toHaveText("₵2,280.00");
  await expect(page.locator("main")).toContainText(supplier);
  await expectNoHorizontalScroll(page);
  await page.screenshot({ path: `${SCREENSHOTS}/stock-in-detail-${project}.png`, fullPage: true });

  // History list, filtered by supplier.
  await page.goto(`/stock/in?supplier=${encodeURIComponent(supplier)}`);
  const entry = page.getByTestId(isMobile(project) ? "stockin-card" : "stockin-row");
  await expect(entry).toHaveCount(1);
  await expect(entry).toContainText(reference);
  await expect(entry).toContainText("₵2,280.00");
  await expect(entry).toContainText("Olu Owner");
  await expectNoHorizontalScroll(page);
  await page.screenshot({ path: `${SCREENSHOTS}/stock-in-list-${project}.png`, fullPage: true });

  // Stock went up on both product pages.
  await entry.getByRole("link", { name: reference }).click();
  await page.getByRole("link", { name: lamp }).click();
  await expect(page.getByTestId("product-title")).toHaveText(lamp);
  await expect(page.getByTestId("stat-stock-value")).toHaveText("12 in stock");
  await archive(page, lamp);

  await page.goto(detailUrl);
  await page.getByRole("link", { name: fan }).click();
  await expect(page.getByTestId("product-title")).toHaveText(fan);
  await expect(page.getByTestId("stat-stock-value")).toHaveText("8 in stock");
  await archive(page, fan);
});
