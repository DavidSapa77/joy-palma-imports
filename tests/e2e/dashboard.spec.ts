import { expect, test, type Page } from "@playwright/test";

import { E2E_PASSWORD, e2eUsers } from "./fixtures";
import { expectNoHorizontalScroll, SCREENSHOTS, signIn } from "./helpers";

/**
 * Dashboard (UI spec §4.3, Task 8.2) for the Owner, Sales Staff and the
 * Viewer, at 360px and 1280px, against the E2E seed data. Other specs record
 * sales and requests during the run, so figures are checked for shape, not
 * exact values (exact numbers: tests/integration/dashboard.test.ts).
 */

const KPIS = ["kpi-revenue", "kpi-sales", "kpi-items", "kpi-best"] as const;
const isPhone = (page: Page) => (page.viewportSize()?.width ?? 1280) < 640;

async function openDashboard(page: Page, role: "OWNER" | "SALES" | "VIEWER") {
  await signIn(page, e2eUsers.role(role), E2E_PASSWORD);
  await page.goto("/dashboard");
}

async function screenshot(page: Page, name: string) {
  await page.waitForLoadState("networkidle");
  const project = test.info().project.name;
  await page.screenshot({
    path: `${SCREENSHOTS}/dashboard-${name}-${project}.png`,
    fullPage: true,
  });
}

test("Owner: 4 boxes with comparison (today by default), period and chart switching, every card", async ({
  page,
}) => {
  await openDashboard(page, "OWNER");
  await expect(
    page.getByRole("heading", { name: /^Good (morning|afternoon|evening), Olu$/ }),
  ).toBeVisible();

  for (const id of KPIS) {
    await expect(page.getByTestId(id)).toBeVisible();
    await expect(page.getByTestId(id).getByTestId("kpi-change")).toContainText(
      /vs yesterday|no previous data/,
    );
  }
  await expect(page.getByTestId("kpi-revenue")).toContainText("Money from sales");
  await expect(page.getByTestId("kpi-revenue")).toContainText("after discounts");
  await expect(page.getByTestId("kpi-revenue").getByTestId("kpi-value")).toContainText("₵");
  await expect(page.getByTestId("kpi-sales")).toContainText("Number of sales");
  await expect(page.getByTestId("kpi-items")).toContainText("Items sold");
  // The seed sold E2E Rice cookers today, so there is a best seller with a quantity.
  const best = page.getByTestId("kpi-best");
  await expect(best).toContainText("Best-selling product");
  await expect(best.getByTestId("kpi-value").getByRole("link")).toHaveAttribute(
    "href",
    /^\/products\//,
  );
  await expect(best.getByTestId("kpi-detail")).toHaveText(/^[\d,]+ sold$/);
  await expect(page.getByTestId("trend-card")).toContainText("Sales over time");
  // No cost, profit or margin anywhere on the dashboard.
  await expect(page.getByTestId("business-dashboard")).not.toContainText(/profit|margin|cost/i);
  await screenshot(page, "owner");

  // KPI cards: 2×2 on phones, one row of 4 on desktop.
  const boxes = await Promise.all(KPIS.map((id) => page.getByTestId(id).boundingBox()));
  const [revenue, sales, items, bestBox] = boxes.map((b) => b!);
  expect(Math.abs(revenue!.y - sales!.y)).toBeLessThan(2);
  if (isPhone(page)) {
    expect(items!.y).toBeGreaterThan(revenue!.y + revenue!.height - 2);
    expect(Math.abs(items!.x - revenue!.x)).toBeLessThan(2);
  } else {
    expect(Math.abs(bestBox!.y - revenue!.y)).toBeLessThan(2);
  }

  // Period switching, kept in the URL: Today, This week, This month, This year.
  const periods = page.getByRole("navigation", { name: "Period" });
  await expect(periods.getByRole("link")).toHaveText([
    "Today",
    "This week",
    "This month",
    "This year",
  ]);
  await expect(periods.getByRole("link", { name: "Today" })).toHaveAttribute(
    "aria-current",
    "true",
  );
  await expect(page.getByTestId("top-sellers-card")).toContainText("Top sellers · today");
  await expect(page.getByTestId("top-seller").first()).toBeVisible();
  await periods.getByRole("link", { name: "This month" }).click();
  await expect(page).toHaveURL(/\/dashboard\?period=thisMonth$/);
  await expect(periods.getByRole("link", { name: "This month" })).toHaveAttribute(
    "aria-current",
    "true",
  );
  await expect(page.getByTestId("kpi-revenue").getByTestId("kpi-change")).toContainText(
    /vs last month|no previous data/,
  );
  await expect(page.getByTestId("top-sellers-card")).toContainText("Top sellers · this month");

  // Trend: 30 days ↔ 12 months, keeping the period; the table alternative.
  const trend = page.getByTestId("trend-card");
  await expect(trend).toContainText("Sales over time");
  const twelveMonths = trend.getByRole("link", { name: "12 months" });
  // The chart card re-renders for the new period; its links keep the period.
  await expect(twelveMonths).toHaveAttribute("href", "/dashboard?period=thisMonth&trend=12m");
  await twelveMonths.click();
  await expect(page).toHaveURL(/period=thisMonth&trend=12m$/);
  await trend.getByText("Show as table").click();
  await expect(trend.getByTestId("trend-table").locator("tbody tr")).toHaveCount(12);
  await expect(trend.getByTestId("trend-table")).toContainText("₵");

  // Cards and the Owner's buttons.
  for (const id of [
    "top-sellers-card",
    "low-stock-card",
    "requested-card",
    "not-selling-card",
    "restock-card",
    "recent-sales-card",
  ]) {
    await expect(page.getByTestId(id)).toBeVisible();
  }
  // Low stock leads the Owner to the Stock page (Restock there), no per-row stock-in buttons.
  const lowStock = page.getByTestId("low-stock-card");
  await expect(lowStock.getByRole("link", { name: "View all →" })).toHaveAttribute(
    "href",
    "/stock",
  );
  await expect(lowStock.getByRole("link", { name: /Receive stock/ })).toHaveCount(0);
  await expect(
    page.getByTestId("requested-card").getByRole("button", { name: "Log a request" }),
  ).toBeVisible();
  const restock = page.getByTestId("restock-row").first();
  await expect(restock.locator("[data-action]")).toHaveText(
    /Import more|Seasonal|Hold|Consider stopping/,
  );
  await expect(restock.getByTestId("restock-reason")).not.toBeEmpty();
  await expect(page.getByTestId("recent-sale").first().getByRole("link")).toHaveAttribute(
    "href",
    /^\/sales\//,
  );

  await expectNoHorizontalScroll(page);
});

test("Sales Staff: simplified dashboard, no business revenue or profit", async ({ page }) => {
  await openDashboard(page, "SALES");
  await expect(page.getByTestId("sales-dashboard")).toBeVisible();
  await expect(
    page.getByRole("heading", { name: /^Good (morning|afternoon|evening), Sam$/ }),
  ).toBeVisible();

  const newSale = page.getByRole("link", { name: "New Sale" }).last();
  await expect(newSale).toHaveAttribute("href", "/sales/new");
  const height = (await newSale.boundingBox())!.height;
  expect(height).toBeGreaterThanOrEqual(44);
  await expect(page.getByRole("button", { name: "Log a request" })).toBeVisible();
  await expect(page.getByTestId("my-sales-count")).toHaveText(/^\d+$/);
  await expect(page.getByTestId("my-sales-total")).toContainText("₵");
  await expect(page.getByTestId("low-stock-card")).toBeVisible();
  await expect(page.locator('a[href="/stock"]')).toHaveCount(0);
  await screenshot(page, "sales");

  // Nothing about the business as a whole — not even in the HTML sent to the browser.
  await expect(page.getByTestId("business-dashboard")).toHaveCount(0);
  for (const id of KPIS) await expect(page.getByTestId(id)).toHaveCount(0);
  for (const period of ["", "?period=thisYear&trend=12m"]) {
    const html = await (await page.request.get(`/dashboard${period}`)).text();
    for (const text of [
      "Money from sales",
      "Sales over time",
      "Top sellers",
      "Recent sales",
      "kpi-",
    ]) {
      expect(html).not.toContain(text);
    }
  }

  await newSale.click();
  await expect(page).toHaveURL(/\/sales\/new$/);
  await page.goBack();
  await expectNoHorizontalScroll(page);
});

test("Viewer: full dashboard, read-only", async ({ page }) => {
  await openDashboard(page, "VIEWER");
  await expect(page.getByTestId("business-dashboard")).toBeVisible();
  for (const id of KPIS) await expect(page.getByTestId(id)).toBeVisible();
  await expect(page.getByTestId("business-dashboard")).not.toContainText(/profit|margin|cost/i);
  for (const id of ["trend-card", "requested-card", "restock-card", "recent-sales-card"]) {
    await expect(page.getByTestId(id)).toBeVisible();
  }
  // No action buttons.
  await expect(page.getByRole("link", { name: /Receive stock/ })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Log a request" })).toHaveCount(0);
  await expect(
    page.getByTestId("business-dashboard").getByRole("link", { name: "New Sale" }),
  ).toHaveCount(0);

  await page
    .getByRole("navigation", { name: "Period" })
    .getByRole("link", { name: "This year" })
    .click();
  await expect(page).toHaveURL(/\/dashboard\?period=thisYear$/);
  await expect(page.getByTestId("kpi-sales").getByTestId("kpi-change")).toContainText(
    /vs last year|no previous data/,
  );
  await expectNoHorizontalScroll(page);
});
