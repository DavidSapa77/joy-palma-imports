import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";

import { PrismaClient } from "@prisma/client";
import { expect, test, type Page } from "@playwright/test";

import { getTestDatabaseUrl } from "../integration/test-env";

import { E2E_PASSWORD, e2eUsers } from "./fixtures";
import { createProduct } from "@/server/services/products";
import { receiveStock } from "@/server/services/stock-in";

import { expectNoHorizontalScroll, SCREENSHOTS, SERVER_ACTION_TIMEOUT, signIn } from "./helpers";

/**
 * Reports hub and report pages (UI spec §4.13) for the Owner, the Viewer and
 * Sales Staff, at 360px and 1280px, against the E2E seed data. Every report is
 * a one-page document: summary, one chart, a top-10 table and suggestions,
 * with the Daily · Weekly · Monthly · Yearly · Custom period in the URL.
 * Other specs record sales and requests during the run, so figures are
 * checked for shape (exact numbers: tests/integration/report*.test.ts).
 */

const ALL_REPORTS = [
  ["daily", "Daily report"],
  ["best-sellers", "Best Sellers"],
  ["slow-movers", "Slow Movers"],
  ["monthly-summary", "Monthly Summary"],
  ["seasonality", "Seasonality"],
  ["categories", "Categories"],
  ["most-requested", "Most Requested"],
  ["restock-suggestions", "Restock Suggestions"],
  ["staff-activity", "Staff Activity"],
] as const;
/** Reports only the Owner and Manager see. */
const STAFF_ONLY = ["daily", "staff-activity"];

async function screenshot(page: Page, name: string) {
  const project = test.info().project.name;
  await page.screenshot({ path: `${SCREENSHOTS}/report-${name}-${project}.png`, fullPage: true });
}

async function waitForData(page: Page) {
  // The data streams in: wait until the skeleton is replaced.
  await expect(page.getByTestId("report-skeleton")).toHaveCount(0, { timeout: 15_000 });
}

/** Opens a report and checks the one-page layout: summary, chart, table, suggestions. */
async function openReport(page: Page, slug: string, title: string, query = "") {
  const response = await page.goto(`/reports/${slug}${query}`);
  expect(response?.status(), slug).toBe(200);
  await expect(page.getByRole("heading", { name: title, exact: true })).toBeVisible();
  await expect(page.getByTestId("report-range")).not.toBeEmpty();
  await waitForData(page);
  await expect(page.getByTestId("report-summary")).not.toBeEmpty();
  await expect(page.getByTestId("report-chart")).toBeVisible();
  await expect(page.getByTestId("report-table-card")).toBeVisible();
  const suggestions = page.getByTestId("report-suggestion");
  expect(await suggestions.count(), slug).toBeGreaterThanOrEqual(1);
  expect(await suggestions.count(), slug).toBeLessThanOrEqual(3);
  await expectNoHorizontalScroll(page);
}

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

/** Prints the page to an A4 PDF (print stylesheet) and counts its pages. */
async function printedPages(page: Page): Promise<number> {
  await page.emulateMedia({ media: "print" });
  const pdf = (await page.pdf({ format: "A4", printBackground: false })).toString("latin1");
  await page.emulateMedia({ media: "screen" });
  return pdf.match(/\/Type\s*\/Page(?!s)/g)?.length ?? 0;
}

test("Owner: the hub, every report as one page, and the period picker", async ({ page }) => {
  test.setTimeout(150_000);
  await signIn(page, e2eUsers.role("OWNER"), E2E_PASSWORD);

  await page.goto("/reports");
  const cards = page.getByTestId("report-card");
  await expect(cards).toHaveCount(9);
  await expect(cards.first()).toContainText("Daily report");
  await cards.filter({ hasText: "Best Sellers" }).click();
  await expect(page).toHaveURL(/\/reports\/best-sellers$/);

  for (const [slug, title] of ALL_REPORTS) {
    await openReport(page, slug, title);
    await expect(page.getByRole("link", { name: "Export CSV" })).toHaveAttribute(
      "href",
      `/reports/${slug}/export`,
    );
    await expect(page.getByRole("button", { name: "Print" })).toBeVisible();
    // No long list of every sale: at most the top 10 rows until "Show all".
    const rows = page.getByTestId("report-table-card").locator("tbody tr");
    expect(await rows.count(), slug).toBeLessThanOrEqual(slug === "monthly-summary" ? 13 : 10);
  }

  // Best Sellers, Monthly by default: summary, chart, table and suggestions.
  await openReport(page, "best-sellers", "Best Sellers");
  const periods = page.getByRole("navigation", { name: "Period" });
  await expect(periods.getByRole("link", { name: "Monthly" })).toHaveAttribute(
    "aria-current",
    "true",
  );
  await expect(page.getByTestId("report-summary")).toContainText(/In \w+ \d{4} you sold/);
  await expect(page.getByTestId("report-chart").locator("[data-chart]")).toBeVisible();
  await expect(page.getByTestId("report-table")).toContainText("Money (before discounts)");
  await expect(page.locator("main")).not.toContainText(/profit|margin|cost/i);
  await screenshot(page, "best-sellers");

  // Previous month: the day it is built around goes in the URL (Monthly is the default).
  await page.getByRole("link", { name: "Previous month" }).click();
  await expect(page).toHaveURL(/\/reports\/best-sellers\?date=\d{4}-\d{2}-01$/);
  await waitForData(page);
  await expect(page.getByRole("link", { name: "Next month" })).toBeVisible();

  // Weekly, then Yearly, ranked by money (from this month: switching keeps the day shown).
  await openReport(page, "best-sellers", "Best Sellers");
  await periods.getByRole("link", { name: "Weekly" }).click();
  await expect(page).toHaveURL(/\/reports\/best-sellers\?period=weekly$/);
  await waitForData(page);
  await expect(page.getByTestId("report-range")).toContainText("Week of");
  await periods.getByRole("link", { name: "Yearly" }).click();
  await expect(page).toHaveURL(/\?period=yearly$/);
  await waitForData(page);
  await page
    .getByRole("navigation", { name: "Rank by" })
    .getByRole("link", { name: "By money" })
    .click();
  await expect(page).toHaveURL(/period=yearly&sort=revenue$/);
  await waitForData(page);

  // Custom range through the shared date parser; the other choices are kept.
  await page
    .getByRole("navigation", { name: "Period" })
    .getByRole("link", { name: "Custom" })
    .click();
  const customRange = page.getByRole("form", { name: "Custom date range" });
  await customRange.getByLabel("From", { exact: true }).fill("2026-01-01");
  await customRange.getByLabel("To", { exact: true }).fill("2026-06-30");
  await customRange.getByRole("button", { name: "Show" }).click();
  await expect(page).toHaveURL(/period=custom/);
  expect(Object.fromEntries(new URL(page.url()).searchParams)).toEqual({
    period: "custom",
    from: "2026-01-01",
    to: "2026-06-30",
    sort: "revenue",
  });
  await expect(page.getByTestId("report-range")).toHaveText("1 Jan 2026 – 30 Jun 2026");

  // Export: the CSV has the full data.
  await openReport(page, "best-sellers", "Best Sellers", "?period=yearly");
  const downloadPromise = page.waitForEvent("download");
  await page.getByRole("link", { name: "Export CSV" }).click();
  const download = await downloadPromise;
  expect(download.suggestedFilename()).toMatch(/^best-sellers-\d{4}-01-01_\d{4}-12-31\.csv$/);
  const csv = (await readFile((await download.path())!, "utf8")).replace("﻿", "");
  const lines = csv.trimEnd().split("\r\n");
  expect(lines[0]).toBe(
    'Rank,Product,SKU,Category,Units sold,"Revenue (GHS, before discounts)",Share of revenue %',
  );
  expect(lines[1]).toMatch(/^1,/);

  // Restock Suggestions always uses the latest figures: no period picker.
  await openReport(page, "restock-suggestions", "Restock Suggestions");
  await expect(page.getByTestId("period-picker")).toHaveCount(0);
  await page
    .getByRole("navigation", { name: "Suggested action" })
    .getByRole("link", { name: "Consider stopping" })
    .click();
  await expect(page).toHaveURL(/\?action=CONSIDER_STOPPING$/);
  await waitForData(page);
  for (const badge of await page.locator("[data-action]").all()) {
    await expect(badge).toHaveAttribute("data-action", "CONSIDER_STOPPING");
    await expect(badge).toHaveAttribute("data-variant", "warning");
  }

  // Most Requested links to the item's request group (the seed has an open toaster request).
  await openReport(page, "most-requested", "Most Requested", "?period=yearly");
  const group = page.getByTestId("request-group-link").first();
  await expect(group).toHaveAttribute("href", /^\/requests\?.*item=/);
  await group.click();
  await expect(page).toHaveURL(/\/requests\?.*item=/);
  await expect(page.getByTestId("request-group")).toHaveCount(1);
});

test("Owner: the Daily report for today after a sale, printed on one page", async ({
  page,
}, testInfo) => {
  test.setTimeout(120_000);
  const name = `Closing shea ${randomUUID().slice(0, 6)}`;
  const prisma = new PrismaClient({ datasourceUrl: getTestDatabaseUrl() });
  try {
    const owner = await prisma.user.findUniqueOrThrow({
      where: { email: e2eUsers.role("OWNER") },
    });
    await prisma.$transaction(async (tx) => {
      const p = await createProduct(tx, {
        name,
        sellingPrice: 4_500,
        createdById: owner.id,
      });
      await receiveStock(tx, {
        items: [{ productId: p.id, quantity: 8 }],
        receivedById: owner.id,
      });
      return p;
    });

    // The Owner sells 2 at the counter.
    await stubPrint(page);
    await signIn(page, e2eUsers.role("OWNER"), E2E_PASSWORD);
    await page.goto("/sales/new");
    const search = page.getByRole("combobox", { name: "Search products" });
    await search.fill(name);
    await expect(page.getByTestId("product-option").first()).toBeVisible();
    await search.press("Enter");
    await page.getByRole("button", { name: `Increase quantity of ${name}` }).click();
    await page.getByRole("button", { name: "Complete sale" }).click();
    await expect(page.getByRole("dialog", { name: "Sale recorded" })).toBeVisible({
      timeout: SERVER_ACTION_TIMEOUT,
    });

    // The Daily report, from the hub's first card: today by default.
    await page.goto("/reports");
    await page.getByTestId("report-card").first().click();
    await expect(page).toHaveURL(/\/reports\/daily$/);
    await openReport(page, "daily", "Daily report");
    await expect(
      page.getByRole("navigation", { name: "Period" }).getByRole("link", { name: "Daily" }),
    ).toHaveAttribute("aria-current", "true");
    await expect(page.getByRole("link", { name: "Next day" })).toHaveCount(0);
    await expect(page.getByTestId("report-summary")).toContainText(/On \d+ \w+ \d{4} you took ₵/);
    await expect(page.getByTestId("daily-money")).toContainText("₵");
    expect(Number(await page.getByTestId("daily-sales").textContent())).toBeGreaterThan(0);
    // Split by Cash and MoMo: both rows always, no other methods offered.
    await expect(page.getByTestId("daily-payment").locator("td:first-child")).toHaveText([
      "Cash",
      "MoMo",
    ]);
    await expect(page.getByTestId("daily-staff-row").filter({ hasText: owner.name })).toBeVisible();
    // Products sold: our product, 2 for ₵90.00 (top 10 + Show all when there are more).
    const showAll = page.getByTestId("row-preview-toggle");
    if (await showAll.count()) await showAll.click();
    await waitForData(page);
    await expect(page.getByTestId("daily-product").filter({ hasText: name })).toContainText(
      /2\s*₵90\.00/,
    );
    await screenshot(page, "daily");

    // Print: the browser dialog, and one clean A4 page with the business name.
    await openReport(page, "daily", "Daily report");
    await page.getByRole("button", { name: "Print" }).click();
    expect(await page.evaluate(() => (window as unknown as { __printed: number }).__printed)).toBe(
      1,
    );
    await page.emulateMedia({ media: "print" });
    await expect(page.getByTestId("print-business")).toBeVisible();
    await expect(page.getByTestId("period-picker")).toBeHidden();
    await expect(page.getByRole("button", { name: "Print" })).toBeHidden();
    await page.screenshot({
      path: `${SCREENSHOTS}/report-daily-print-${testInfo.project.name}.png`,
      fullPage: true,
    });
    expect(await printedPages(page)).toBe(1);
  } finally {
    await prisma.product.updateMany({ where: { name }, data: { isArchived: true } });
    await prisma.$disconnect();
  }
});

test("Viewer: every report but the Daily report and Staff Activity, refused on the server", async ({
  page,
}) => {
  test.setTimeout(90_000);
  await signIn(page, e2eUsers.role("VIEWER"), E2E_PASSWORD);
  await page.goto("/reports");
  await expect(page.getByTestId("report-card")).toHaveCount(7);
  for (const title of ["Daily report", "Staff Activity"]) {
    await expect(page.getByTestId("report-card").filter({ hasText: title })).toHaveCount(0);
  }

  for (const [slug, title] of ALL_REPORTS.filter(([s]) => !STAFF_ONLY.includes(s))) {
    await openReport(page, slug, title);
  }
  for (const slug of STAFF_ONLY) {
    const response = await page.goto(`/reports/${slug}`);
    expect(response?.status(), slug).toBe(403);
    await expect(page.getByRole("heading", { name: "You don't have access" })).toBeVisible();
    expect((await page.request.get(`/reports/${slug}/export`)).status(), slug).toBe(403);
  }
  expect((await page.request.get("/reports/categories/export")).status()).toBe(200);
});

test("Sales Staff: no reports at all, not even the CSV", async ({ page }) => {
  await signIn(page, e2eUsers.role("SALES"), E2E_PASSWORD);
  for (const path of ["/reports", "/reports/daily", "/reports/best-sellers"]) {
    expect((await page.goto(path))?.status(), path).toBe(403);
    await expect(page.getByRole("heading", { name: "You don't have access" })).toBeVisible();
  }
  for (const path of ["/reports/daily/export", "/reports/monthly-summary/export"]) {
    expect((await page.request.get(path)).status(), path).toBe(403);
  }
});

test("Tables show the top 10 with Show all in the URL; the CSV has every row", async ({ page }) => {
  test.setTimeout(120_000);
  // 15 free-text items asked for an hour ago: each one is a Most Requested row and,
  // being open and not carried, a Restock Suggestions row too.
  const tag = `LONG ${Date.now().toString(36)}`;
  const prisma = new PrismaClient({ datasourceUrl: getTestDatabaseUrl() });
  const sales = await prisma.user.findUniqueOrThrow({ where: { email: e2eUsers.role("SALES") } });
  const requestedAt = new Date(Date.now() - 60 * 60 * 1000);
  await prisma.customerRequest.createMany({
    data: Array.from({ length: 15 }, (_, i) => ({
      itemName: `${tag} item ${String(i).padStart(2, "0")}`,
      loggedById: sales.id,
      requestedAt,
    })),
  });

  try {
    await signIn(page, e2eUsers.role("OWNER"), E2E_PASSWORD);
    for (const [slug, title, rowId] of [
      ["most-requested", "Most Requested", "requested-row"],
      ["restock-suggestions", "Restock Suggestions", "restock-row"],
    ] as const) {
      await openReport(page, slug, title);
      const rows = page.getByTestId(rowId);
      await expect(rows).toHaveCount(10);
      const preview = page.getByTestId("row-preview");
      const total = Number((await preview.textContent())?.match(/top 10 of (\d+)/)?.[1]);
      expect(total, slug).toBeGreaterThanOrEqual(15);
      await expect(page.getByTestId("report-table-card")).toContainText(`(${total})`);

      await page.getByRole("link", { name: `Show all ${total}` }).click();
      await expect(page).toHaveURL(new RegExp(`/reports/${slug}[?]show=all$`));
      await waitForData(page);
      await expect(rows).toHaveCount(total);
      await expect(preview).toContainText(`Showing all ${total}.`);
      await expectNoHorizontalScroll(page);

      await page.getByRole("link", { name: "Show the top 10 only" }).click();
      await expect(page).toHaveURL(new RegExp(`/reports/${slug}$`));
      await waitForData(page);
      await expect(rows).toHaveCount(10);

      // The CSV export always has every row (header + one line per row).
      const csv = await page.request.get(`/reports/${slug}/export`);
      expect(csv.status()).toBe(200);
      const lines = (await csv.text()).trim().split(/\r?\n/);
      expect(lines.length - 1, slug).toBe(total);
    }
  } finally {
    // Test-only rows: remove them so other specs see the usual seed data.
    await prisma.customerRequest.deleteMany({ where: { itemName: { startsWith: tag } } });
    await prisma.$disconnect();
  }
});
