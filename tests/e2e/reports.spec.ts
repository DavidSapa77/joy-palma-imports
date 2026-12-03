import { readFile } from "node:fs/promises";

import { expect, test, type Page } from "@playwright/test";

import { E2E_PASSWORD, e2eUsers } from "./fixtures";
import { expectNoHorizontalScroll, SCREENSHOTS, signIn } from "./helpers";

/**
 * Reports hub and report pages (UI spec §4.13, Task 8.3) for the Owner, the
 * Viewer and Sales Staff, at 360px and 1280px, against the E2E seed data.
 * Other specs record sales and requests during the run, so figures are
 * checked for shape (exact numbers: tests/integration/report*.test.ts).
 */

const ALL_REPORTS = [
  ["best-sellers", "Best Sellers"],
  ["slow-movers", "Slow Movers"],
  ["monthly-summary", "Monthly Summary"],
  ["seasonality", "Seasonality"],
  ["categories", "Categories"],
  ["most-requested", "Most Requested"],
  ["restock-suggestions", "Restock Suggestions"],
  ["staff-activity", "Staff Activity"],
] as const;

async function screenshot(page: Page, name: string) {
  const project = test.info().project.name;
  await page.screenshot({ path: `${SCREENSHOTS}/report-${name}-${project}.png`, fullPage: true });
}

async function openReport(page: Page, slug: string, title: string, query = "") {
  const response = await page.goto(`/reports/${slug}${query}`);
  expect(response?.status(), slug).toBe(200);
  await expect(page.getByRole("heading", { name: title, exact: true })).toBeVisible();
  await expect(page.getByTestId("report-range")).not.toBeEmpty();
  // The data streams in: wait until the skeleton is replaced.
  await expect(page.getByTestId("report-skeleton")).toHaveCount(0, { timeout: 15_000 });
  await expect(page.getByTestId("report-table-card")).toBeVisible();
  await expectNoHorizontalScroll(page);
}

test("Owner: the hub, every report, period switching and a CSV export", async ({ page }) => {
  test.setTimeout(120_000);
  await signIn(page, e2eUsers.role("OWNER"), E2E_PASSWORD);

  await page.goto("/reports");
  await expect(page.getByTestId("report-card")).toHaveCount(8);
  await page.getByTestId("report-card").filter({ hasText: "Best Sellers" }).click();
  await expect(page).toHaveURL(/\/reports\/best-sellers$/);

  for (const [slug, title] of ALL_REPORTS) {
    await openReport(page, slug, title);
    await expect(page.getByRole("link", { name: "Export CSV" })).toHaveAttribute(
      "href",
      `/reports/${slug}/export`,
    );
    await expect(page.getByRole("button", { name: "Print" })).toBeVisible();
  }

  // Best Sellers: period presets and a custom range in the URL, profit ranking, table.
  await openReport(page, "best-sellers", "Best Sellers");
  const periods = page.getByRole("navigation", { name: "Period" });
  await expect(periods.getByRole("link", { name: "This month" })).toHaveAttribute(
    "aria-current",
    "true",
  );
  await periods.getByRole("link", { name: "Last 12 months" }).click();
  await expect(page).toHaveURL(/\/reports\/best-sellers\?period=last12Months$/);
  await expect(page.getByTestId("report-skeleton")).toHaveCount(0, { timeout: 15_000 });
  await expect(page.getByTestId("report-chart").locator("[data-chart]")).toBeVisible();
  await expect(page.getByTestId("report-table")).toContainText("Profit");
  await expect(page.getByTestId("report-table")).toContainText("before discounts");
  await page
    .getByRole("navigation", { name: "Rank by" })
    .getByRole("link", { name: "By profit" })
    .click();
  await expect(page).toHaveURL(/period=last12Months&sort=profit$/);
  await screenshot(page, "best-sellers");

  await page.getByText("Custom range").click();
  const customRange = page.getByRole("form", { name: "Custom date range" });
  await customRange.getByLabel("From", { exact: true }).fill("2026-01-01");
  await customRange.getByLabel("To", { exact: true }).fill("2026-06-30");
  await customRange.getByRole("button", { name: "Apply" }).click();
  await expect(page).toHaveURL(/period=custom/);
  expect(Object.fromEntries(new URL(page.url()).searchParams)).toEqual({
    period: "custom",
    from: "2026-01-01",
    to: "2026-06-30",
    sort: "profit", // the other choices are kept
  });
  await expect(page.getByTestId("report-range")).toHaveText("1 Jan 2026 – 30 Jun 2026");

  // Export the last 12 months' best sellers.
  await openReport(page, "best-sellers", "Best Sellers", "?period=last12Months");
  const downloadPromise = page.waitForEvent("download");
  await page.getByRole("link", { name: "Export CSV" }).click();
  const download = await downloadPromise;
  expect(download.suggestedFilename()).toMatch(
    /^best-sellers-\d{4}-\d{2}-01_\d{4}-\d{2}-\d{2}\.csv$/,
  );
  const csv = (await readFile((await download.path())!, "utf8")).replace("﻿", "");
  const lines = csv.trimEnd().split("\r\n");
  expect(lines[0]).toBe(
    'Rank,Product,SKU,Category,Units sold,"Revenue (GHS, before discounts)","Profit (GHS, before discounts)",Margin %,Share of revenue %',
  );
  expect(lines.length).toBeGreaterThan(1);
  expect(lines[1]).toMatch(/^1,/);

  // Monthly Summary: total row, "after discounts".
  await openReport(page, "monthly-summary", "Monthly Summary");
  await expect(page.getByTestId("total-row")).toContainText("Total");
  await expect(page.getByTestId("report-chart")).toContainText("after discounts");
  await screenshot(page, "monthly-summary");

  // Seasonality heatmap.
  await openReport(page, "seasonality", "Seasonality");
  await expect(page.getByTestId("heatmap").locator("tr").first()).toBeVisible();
  await screenshot(page, "seasonality");

  // Restock Suggestions: reasons, filter by action.
  await openReport(page, "restock-suggestions", "Restock Suggestions");
  await expect(page.getByTestId("restock-reason").first()).not.toBeEmpty();
  await page
    .getByRole("navigation", { name: "Suggested action" })
    .getByRole("link", { name: "Consider stopping" })
    .click();
  await expect(page).toHaveURL(/\?action=CONSIDER_STOPPING$/);
  await expect(page.getByTestId("report-skeleton")).toHaveCount(0, { timeout: 15_000 });
  for (const badge of await page.locator("[data-action]").all()) {
    await expect(badge).toHaveAttribute("data-action", "CONSIDER_STOPPING");
    // Advice, not a danger state: amber, not red.
    await expect(badge).toHaveAttribute("data-variant", "warning");
  }
  await screenshot(page, "restock");

  // Most Requested links to the item's request group (the seed has an open toaster request).
  await openReport(page, "most-requested", "Most Requested");
  const group = page.getByTestId("request-group-link").first();
  await expect(group).toHaveAttribute("href", /^\/requests\?.*item=/);
  await group.click();
  await expect(page).toHaveURL(/\/requests\?.*item=/);
  await expect(page.getByTestId("request-item-filter")).toBeVisible();
  await expect(page.getByTestId("request-group")).toHaveCount(1);
});

test("Viewer: every report but Staff Activity, refused on the server", async ({ page }) => {
  test.setTimeout(90_000);
  await signIn(page, e2eUsers.role("VIEWER"), E2E_PASSWORD);
  await page.goto("/reports");
  await expect(page.getByTestId("report-card")).toHaveCount(7);
  await expect(page.getByTestId("report-card").filter({ hasText: "Staff Activity" })).toHaveCount(
    0,
  );

  for (const [slug, title] of ALL_REPORTS.filter(([s]) => s !== "staff-activity")) {
    await openReport(page, slug, title);
  }
  const response = await page.goto("/reports/staff-activity");
  expect(response?.status()).toBe(403);
  await expect(page.getByRole("heading", { name: "You don't have access" })).toBeVisible();
  expect((await page.request.get("/reports/staff-activity/export")).status()).toBe(403);
  // Export is allowed for the other reports.
  expect((await page.request.get("/reports/categories/export")).status()).toBe(200);
});

test("Sales Staff: no reports at all, not even the CSV", async ({ page }) => {
  await signIn(page, e2eUsers.role("SALES"), E2E_PASSWORD);
  for (const path of ["/reports", "/reports/best-sellers", "/reports/staff-activity"]) {
    expect((await page.goto(path))?.status(), path).toBe(403);
    await expect(page.getByRole("heading", { name: "You don't have access" })).toBeVisible();
  }
  for (const path of ["/reports/best-sellers/export", "/reports/monthly-summary/export"]) {
    expect((await page.request.get(path)).status(), path).toBe(403);
  }
});
