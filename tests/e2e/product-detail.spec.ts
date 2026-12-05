import { expect, test, type Locator, type Page } from "@playwright/test";

import { e2eProducts, e2eUsers, E2E_PASSWORD, ROLE_USER_NAMES } from "./fixtures";
import { expectNoHorizontalScroll, SCREENSHOTS, signIn } from "./helpers";

/**
 * Product page (UI spec §4.8, Task 4.3) on the seeded toaster, which has
 * six months of sales, a voided sale, an adjustment, a price change and a
 * customer request (tests/e2e/global-setup.ts). As the Owner (everything)
 * and Sales Staff (units only), at 360px and 1280px.
 */

const { toaster } = e2eProducts;
const isMobile = (projectName: string) => projectName === "mobile-360";

/** Table rows (≥ 640px) or cards (phones) of one list on the page. */
function entries(page: Page, project: string, testId: string): Locator {
  return page.getByTestId(isMobile(project) ? `${testId}-card` : `${testId}-row`);
}

/** Opens the toaster from the products list (tapping its row / card). */
async function openToaster(page: Page, project: string): Promise<string> {
  await page.goto(`/products?q=${encodeURIComponent(toaster.name)}`);
  const entry = page.getByTestId(isMobile(project) ? "product-card" : "product-row").first();
  await expect(entry).toContainText(toaster.name);
  await entry.getByText("26 in stock").click();
  await expect(page).toHaveURL(/\/products\/[^/?]+$/);
  await expect(page.getByTestId("product-title")).toHaveText(toaster.name);
  return new URL(page.url()).pathname;
}

async function openTab(page: Page, name: string) {
  await page.getByRole("tab", { name }).click();
  await expect(page.getByRole("tab", { name })).toHaveAttribute("aria-selected", "true");
}

test("Owner: stat cards, sales chart and lines, ledger, price history, requests, actions", async ({
  page,
}, testInfo) => {
  test.setTimeout(60_000);
  const project = testInfo.project.name;
  await signIn(page, e2eUsers.role("OWNER"), E2E_PASSWORD);
  await expect(page).toHaveURL("/dashboard");
  await openToaster(page, project);

  // Header.
  await expect(page.getByTestId("product-meta")).toContainText("No category · Piece");

  // Stat cards.
  await expect(page.getByTestId("stat-stock-value")).toHaveText("26 in stock");
  await expect(page.getByTestId("stat-price-value")).toHaveText("₵275.00");
  // Only the selling price: no cost or margin card.
  await expect(page.getByTestId("stat-cost")).toHaveCount(0);
  await expect(page.getByTestId("stat-cards")).not.toContainText(/cost|margin|profit/i);
  await expect(page.getByTestId("stat-sold-value")).toHaveText("3");
  await expect(page.getByTestId("stat-days-left-value")).toHaveText("260"); // 26 ÷ (3/30)
  const lastSold = (await page.getByTestId("stat-last-sold-value").textContent()) ?? "";
  expect(lastSold).toMatch(/^\d{1,2} [A-Z][a-z]{2} \d{4}$/);
  if (isMobile(project)) {
    // Two stat cards per row on phones.
    const [a, b, c] = await Promise.all(
      ["stat-stock", "stat-price", "stat-sold"].map((id) => page.getByTestId(id).boundingBox()),
    );
    expect(a!.y).toBe(b!.y);
    expect(c!.y).toBeGreaterThan(a!.y);
  }

  // Sales tab: 12-month chart (units, voided sale excluded) and recent lines.
  await expect(page.getByTestId("monthly-chart")).toBeVisible();
  await expect(page.getByTestId("monthly-chart")).toHaveAttribute("aria-label", /13 in total/);
  await page.getByText("Show as a table").click();
  await expect(page.getByTestId("monthly-table").locator("tbody tr")).toHaveCount(12);
  const sales = entries(page, project, "sale-line");
  await expect(sales).toHaveCount(4); // 6, 4, 2, 1 — not the voided 5
  await expect(sales.first()).toContainText(lastSold); // newest line = last sold date
  await expect(sales.first()).toContainText(ROLE_USER_NAMES.SALES);
  await expect(sales.first()).toContainText(/R-\d{4}-\d{6}/);
  // Each line keeps the price it was sold at: 275 after the change 3 days ago, 250 before.
  await expect(sales.first()).toContainText("₵275.00");
  await expect(sales.nth(1)).toContainText(ROLE_USER_NAMES.OWNER);
  await expect(sales.nth(1)).toContainText("₵250.00");
  await expect(sales.nth(1)).toContainText("₵500.00"); // 2 × 250
  if (!isMobile(project)) {
    for (const header of ["Receipt", "Unit price", "Line total", "Sold by"]) {
      await expect(page.getByRole("columnheader", { name: header })).toBeVisible();
    }
    await expect(page.getByRole("columnheader", { name: "Profit" })).toHaveCount(0);
  }
  await expectNoHorizontalScroll(page);
  await page.screenshot({ path: `${SCREENSHOTS}/product-detail-${project}.png`, fullPage: true });

  // Stock movements: the ledger, newest first, with balance and reference.
  await openTab(page, "Stock movements");
  await expect(page).toHaveURL(/\?tab=movements$/);
  const moves = entries(page, project, "movement");
  await expect(moves).toHaveCount(8);
  await expect(moves.first()).toContainText("Sale void");
  await expect(moves.first()).toContainText("+5");
  await expect(moves.first()).toContainText("26");
  await expect(moves.nth(2)).toContainText("Damaged");
  await expect(moves.nth(2)).toContainText("-1");
  await expect(moves.last()).toContainText("Stock-in");
  await expect(moves.last()).toContainText(/SI-\d{4}-\d{4}/);
  await expectNoHorizontalScroll(page);
  await page.screenshot({
    path: `${SCREENSHOTS}/product-movements-${project}.png`,
    fullPage: true,
  });
  // The tab survives a reload.
  await page.reload();
  await expect(page.getByRole("tab", { name: "Stock movements" })).toHaveAttribute(
    "aria-selected",
    "true",
  );

  // Price history: the selling price only.
  await openTab(page, "Price history");
  const prices = entries(page, project, "price-change");
  await expect(prices).toHaveCount(1);
  await expect(prices.first()).toContainText("₵250.00 → ₵275.00");
  await expect(prices.first()).not.toContainText(/cost/i);
  await expect(prices.first()).toContainText(toaster.priceNote);
  await expect(prices.first()).toContainText(ROLE_USER_NAMES.OWNER);

  // Requests.
  await openTab(page, "Requests");
  const requests = entries(page, project, "request");
  await expect(requests).toHaveCount(1);
  await expect(requests.first()).toContainText("Pending");
  await expect(requests.first()).toContainText("Wants the red one");
  await expectNoHorizontalScroll(page);

  // Actions for the Owner (stock-in and adjustments were removed: Restock replaces them).
  await page.getByRole("button", { name: `Actions for ${toaster.name}` }).click();
  for (const item of ["Edit", "Change price", "Archive"]) {
    await expect(page.getByRole("menuitem", { name: item })).toBeVisible();
  }
  for (const item of ["Receive stock", "Adjust stock"]) {
    await expect(page.getByRole("menuitem", { name: item })).toHaveCount(0);
  }
  await page.keyboard.press("Escape");
  // Restock opens the dialog for this product (cancelled: other tests rely on 26 in stock).
  await page.getByRole("button", { name: `Restock ${toaster.name}` }).click();
  const restock = page.getByRole("dialog", { name: "Restock" });
  await expect(restock).toContainText(toaster.name);
  await expect(restock.getByTestId("restock-current-value")).toHaveText("26 pieces");
  await expect(restock.getByLabel("Selling price")).toHaveValue("275.00");
  await expectNoHorizontalScroll(page);
  await restock.getByRole("button", { name: "Cancel" }).click();
  await expect(restock).toBeHidden();
});

test("Sales Staff: units only — no cost, margin, profit, amounts, ledger or requests", async ({
  page,
}, testInfo) => {
  const project = testInfo.project.name;
  await signIn(page, e2eUsers.role("SALES"), E2E_PASSWORD);
  await expect(page).toHaveURL("/dashboard");
  const path = await openToaster(page, project);

  await expect(page.getByTestId("stat-stock-value")).toHaveText("26 in stock");
  await expect(page.getByTestId("stat-price-value")).toHaveText("₵275.00");
  await expect(page.getByTestId("stat-cost")).toHaveCount(0);
  await expect(page.getByTestId("restock-button")).toHaveCount(0);
  await expect(page.getByText(/margin/i)).toHaveCount(0);
  await expect(page.getByTestId("stat-sold-value")).toHaveText("3");
  await expect(page.getByTestId("stat-days-left-value")).toHaveText("260");

  // Only the Sales and Price history tabs.
  await expect(page.getByRole("tab")).toHaveText(["Sales", "Price history"]);
  await expect(page.getByTestId("monthly-chart")).toBeVisible();
  const sales = entries(page, project, "sale-line");
  await expect(sales).toHaveCount(4);
  await expect(sales.first()).not.toContainText("₵");
  await expect(sales.first()).not.toContainText(/R-\d{4}/);
  await expect(sales.first()).not.toContainText(ROLE_USER_NAMES.SALES);
  await expect(page.getByRole("button", { name: `Actions for ${toaster.name}` })).toHaveCount(0);
  await expectNoHorizontalScroll(page);
  await page.screenshot({
    path: `${SCREENSHOTS}/product-detail-sales-${project}.png`,
    fullPage: true,
  });

  await openTab(page, "Price history");
  const prices = entries(page, project, "price-change");
  await expect(prices.first()).toContainText("₵250.00 → ₵275.00");
  await expect(prices.first()).not.toContainText("₵170.00");
  await expect(page.getByText("Cost price")).toHaveCount(0);

  // A hand-typed ?tab=movements falls back to Sales.
  await page.goto(`${path}?tab=movements`);
  await expect(page.getByRole("tab", { name: "Sales" })).toHaveAttribute("aria-selected", "true");

  // The server never sends cost, profit, amounts, receipts or the ledger: not in the HTML,
  // not in the React Server Components payload.
  const html = await (await page.request.get(path)).text();
  const rsc = await (await page.request.get(path, { headers: { RSC: "1" } })).text();
  for (const body of [html, rsc]) {
    expect(body).toContain(toaster.name);
    for (const hidden of [
      "costPrice",
      "lineProfit",
      "lineTotal",
      "unitPrice",
      "170.00",
      "160.00",
      "R-20",
      "SI-20",
      "Wants the red one",
    ]) {
      expect(body, hidden).not.toContain(hidden);
    }
  }
});
