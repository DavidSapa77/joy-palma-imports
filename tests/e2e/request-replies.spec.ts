import { randomUUID } from "node:crypto";

import { PrismaClient } from "@prisma/client";
import { expect, test, type Page } from "@playwright/test";

import { getTestDatabaseUrl } from "../integration/test-env";

import { e2eUsers, E2E_PASSWORD, ROLE_USER_NAMES } from "./fixtures";
import {
  expectNoHorizontalScroll,
  SCREENSHOTS,
  SERVER_ACTION_TIMEOUT,
  SIGNED_IN_TIMEOUT,
  signIn,
  switchUser,
} from "./helpers";

/**
 * Requests with replies (client decision, Dec 2026) at 360px and 1280px:
 * Sales Staff log "Air fryer"; the Owner sees the dashboard alert, replies
 * "Coming soon, arriving 12 Dec"; Sales Staff see the reply; the Owner
 * registers the Air fryer with price and quantity; Sales Staff see "now in
 * stock" and sell it.
 */

let prisma: PrismaClient;
let productName = "";

test.beforeAll(() => {
  prisma = new PrismaClient({ datasourceUrl: getTestDatabaseUrl() });
});
test.afterAll(async () => {
  // products.spec.ts counts active products.
  if (productName) {
    await prisma.product.updateMany({ where: { name: productName }, data: { isArchived: true } });
  }
  await prisma.$disconnect();
});

async function asUser(page: Page, role: "OWNER" | "SALES", first = false) {
  if (first) await signIn(page, e2eUsers.role(role), E2E_PASSWORD);
  else await switchUser(page, e2eUsers.role(role), E2E_PASSWORD);
  await expect(page).toHaveURL("/dashboard", { timeout: SIGNED_IN_TIMEOUT });
}

test("a request gets replies, the item is registered, and Sales Staff can sell it", async ({
  page,
}, testInfo) => {
  test.setTimeout(180_000);
  const project = testInfo.project.name;
  const item = `Air fryer ${randomUUID().slice(0, 6)}`;
  productName = item;
  const sales = ROLE_USER_NAMES.SALES;

  // 1. Sales Staff log "Air fryer" ×2.
  await asUser(page, "SALES", true);
  await page.goto("/sales/new");
  await page.getByRole("button", { name: "Customer asked for something we don't have?" }).click();
  const log = page.getByRole("dialog", { name: "Log a customer request" });
  await page.getByRole("combobox", { name: "What did the customer ask for?" }).fill(item);
  await log.getByLabel("Quantity wanted").fill("2");
  await log.getByRole("button", { name: "Save request" }).click();
  await expect(log).toBeHidden({ timeout: SERVER_ACTION_TIMEOUT });

  // 2. The Owner sees the alert on the dashboard and opens the request.
  await asUser(page, "OWNER");
  const alert = page.getByTestId("new-requests-alert");
  const entry = alert.getByTestId("new-request").filter({ hasText: item });
  await expect(entry).toContainText(`New request from ${sales}: ${item} ×2`);
  // The "Requests" menu item counts pending requests (desktop sidebar; phones use the drawer).
  if (project !== "mobile-360") {
    await expect(page.getByTestId("nav-badge-requests").first()).toBeVisible();
  }
  await expectNoHorizontalScroll(page);
  await page.screenshot({ path: `${SCREENSHOTS}/request-alert-${project}.png` });
  await entry.getByRole("link", { name: `View the request for ${item} from ${sales}` }).click();
  await expect(page).toHaveURL(/\/requests\?request=/);
  const row = page.locator('[data-testid="request-row"][data-current]');
  await expect(row).toContainText(`logged by ${sales}`);
  await expect(row).not.toContainText("New"); // opened: seen

  // 3. Reply: Coming soon, arriving 12 Dec.
  await row.getByRole("button", { name: `Reply to the request for ${item} from ${sales}` }).click();
  const reply = page.getByRole("dialog", { name: "Reply" });
  await reply.getByRole("radio", { name: "Coming soon" }).check();
  await reply.getByLabel("Message *").fill("Arriving 12 Dec");
  await reply.getByLabel("Expected date (optional)").fill("2026-12-12");
  await expectNoHorizontalScroll(page);
  await page.screenshot({ path: `${SCREENSHOTS}/request-reply-${project}.png` });
  await reply.getByRole("button", { name: "Send reply" }).click();
  await expect(reply).toBeHidden({ timeout: SERVER_ACTION_TIMEOUT });
  await expect(row.getByTestId("request-reply").first()).toContainText("Arriving 12 Dec");
  await expect(row.getByTestId("request-reply").first()).toContainText("expected 12 Dec 2026");

  // The alert no longer lists it.
  await page.goto("/dashboard");
  await expect(page.getByTestId("new-request").filter({ hasText: item })).toHaveCount(0);

  // 4. Sales Staff see the reply, highlighted as new (dashboard and New Sale).
  await asUser(page, "SALES");
  const mine = page.getByTestId("my-reply").filter({ hasText: item });
  await expect(mine.getByTestId("my-reply-status")).toHaveText("Coming soon");
  await expect(mine.getByTestId("my-reply-message")).toContainText(
    "Arriving 12 Dec · expected 12 Dec 2026",
  );
  await expect(mine).toHaveAttribute("data-unread", "true");
  await expectNoHorizontalScroll(page);
  await page.screenshot({ path: `${SCREENSHOTS}/request-replies-box-${project}.png` });
  // Seen now: no longer highlighted next time.
  await page.goto("/sales/new");
  const onSale = page.getByTestId("my-reply").filter({ hasText: item });
  await expect(onSale.getByTestId("my-reply-status")).toHaveText("Coming soon");
  await expect(onSale).not.toHaveAttribute("data-unread", "true");

  // 5. The Owner registers the Air fryer with its price and quantity.
  await asUser(page, "OWNER");
  await page.goto("/requests");
  const group = page.getByTestId("request-group").filter({ hasText: item });
  await group.getByText("Show 1 request").click();
  await group
    .getByRole("button", { name: `Reply to the request for ${item} from ${sales}` })
    .click();
  await reply.getByRole("radio", { name: "Now in stock" }).check();
  await expect(reply).toContainText("isn't in the catalogue yet");
  await reply.getByRole("button", { name: "Register product" }).click();
  const register = page.getByRole("dialog", { name: "Register product" });
  await expect(register.getByLabel("Name *")).toHaveValue(item);
  await register.getByLabel("Selling price *").fill("850");
  await register.getByLabel("Cost price *").fill("600");
  await register.getByLabel("Quantity arriving *").fill("6");
  await expectNoHorizontalScroll(page);
  await page.screenshot({ path: `${SCREENSHOTS}/request-register-${project}.png` });
  await register.getByRole("button", { name: "Register and mark in stock" }).click();
  await expect(register).toBeHidden({ timeout: SERVER_ACTION_TIMEOUT });
  await expect(group.getByTestId("group-status")).toHaveText("Now in stock");
  await expect(group).toContainText("6 in stock");

  // 6. Sales Staff see "now in stock" and sell it.
  await asUser(page, "SALES");
  const done = page.getByTestId("my-reply").filter({ hasText: item });
  await expect(done.getByTestId("my-reply-status")).toHaveText("Now in stock");
  await expect(done.getByTestId("my-reply-message")).toHaveText(
    `${item} is now in stock — 6 available at ₵850.00. You can start selling it.`,
  );
  await expect(done).toHaveAttribute("data-unread", "true");
  await page.goto("/sales/new");
  const search = page.getByRole("combobox", { name: "Search products" });
  await search.fill(item);
  await expect(page.getByTestId("product-option").first()).toBeVisible();
  await search.press("Enter");
  await expect(page.getByTestId("cart-line").filter({ hasText: item })).toBeVisible();
  await page.getByRole("button", { name: "Complete sale" }).click();
  await expect(page.getByRole("dialog", { name: "Sale recorded" })).toBeVisible({
    timeout: SERVER_ACTION_TIMEOUT,
  });
  const product = await prisma.product.findFirstOrThrow({ where: { name: item } });
  expect(product.quantityInStock).toBe(5);
});
