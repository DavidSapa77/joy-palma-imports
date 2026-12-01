import { PrismaClient } from "@prisma/client";
import { expect, test, type Page } from "@playwright/test";

import { getTestDatabaseUrl } from "../integration/test-env";

import { e2eProducts, e2eUsers, E2E_PASSWORD } from "./fixtures";
import { signIn } from "./helpers";

/**
 * No React hydration errors on the main pages (#418 "server rendered text
 * didn't match the client", #423, #425…).
 *
 * The browser's clock is set an hour and a bit ahead of the server's and its
 * time zone differs from the business one (Africa/Accra), so anything that
 * reads the clock or the browser's zone while rendering produces different
 * text on the server and in the browser, every time — not only when a minute
 * happens to tick over between the HTML arriving and the page hydrating.
 */

test.use({ timezoneId: "America/New_York", locale: "en-US" });

const HYDRATION_ERROR =
  /hydrat|Minified React error #(418|423|425)\b|react\.dev\/errors\/(418|423|425)/i;

/** Collects console errors and uncaught page errors that mention hydration. */
function watchHydrationErrors(page: Page) {
  const errors: string[] = [];
  page.on("console", (message) => {
    if (message.type() === "error" && HYDRATION_ERROR.test(message.text())) {
      errors.push(`${page.url()}: ${message.text().slice(0, 400)}`);
    }
  });
  page.on("pageerror", (error) => {
    if (HYDRATION_ERROR.test(error.message)) {
      errors.push(`${page.url()}: ${error.message.slice(0, 400)}`);
    }
  });
  return errors;
}

let prisma: PrismaClient;
test.beforeAll(() => {
  prisma = new PrismaClient({ datasourceUrl: getTestDatabaseUrl() });
});
test.afterAll(async () => {
  await prisma.$disconnect();
});

test("main pages hydrate without errors (Owner)", async ({ page }) => {
  test.setTimeout(120_000);
  const toaster = await prisma.product.findFirstOrThrow({
    where: { name: e2eProducts.toaster.name },
  });
  const stockIn = await prisma.stockIn.findFirstOrThrow({ orderBy: { receivedAt: "desc" } });
  const sale = await prisma.sale.findFirstOrThrow({ orderBy: { soldAt: "desc" } });

  await page.clock.install({ time: new Date(Date.now() + 65 * 60 * 1000) });
  const errors = watchHydrationErrors(page);
  await signIn(page, e2eUsers.role("OWNER"), E2E_PASSWORD);

  const paths = [
    "/dashboard",
    "/sales/new",
    "/sales",
    `/sales/${sale.id}`,
    "/products",
    `/products/${toaster.id}`,
    `/products/${toaster.id}/edit`,
    "/products/new",
    "/stock",
    "/stock/in",
    "/stock/in/new",
    `/stock/in/${stockIn.id}`,
    "/stock/adjustments",
    "/stock/movements",
    "/admin/settings",
    "/admin/users",
    "/admin/audit",
  ];
  for (const path of paths) {
    await page.goto(path);
    await page.waitForLoadState("networkidle");
  }
  expect(errors).toEqual([]);
});

test("New Sale and sales history hydrate without errors (Sales Staff)", async ({ page }) => {
  await page.clock.install({ time: new Date(Date.now() + 65 * 60 * 1000) });
  const errors = watchHydrationErrors(page);
  await signIn(page, e2eUsers.role("SALES"), E2E_PASSWORD);
  for (const path of ["/dashboard", "/sales/new", "/sales", "/products"]) {
    await page.goto(path);
    await page.waitForLoadState("networkidle");
  }
  expect(errors).toEqual([]);
});
