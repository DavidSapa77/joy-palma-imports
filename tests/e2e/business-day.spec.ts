import { PrismaClient } from "@prisma/client";
import { expect, test, type Browser, type Page } from "@playwright/test";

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
 * Task 10.1 — a day in the shop, end to end, through the real screens:
 * the Owner adds a product and a Sales Staff member; the Manager receives 10;
 * the new Sales Staff member (on a 360px phone) sells 3 by MoMo and logs a
 * request for something not stocked; stock shows 7; the Manager voids the
 * sale with a reason and stock is back to 10; the Viewer's report leaves the
 * voided sale out; the Owner finds every step in the audit log.
 */

let prisma: PrismaClient;
let productId: string | undefined;

test.beforeAll(() => {
  prisma = new PrismaClient({ datasourceUrl: getTestDatabaseUrl() });
});
test.afterAll(async () => {
  // products.spec.ts counts active products.
  if (productId)
    await prisma.product.update({ where: { id: productId }, data: { isArchived: true } });
  await prisma.$disconnect();
});

async function asUser(browser: Browser, email: string, password: string, phone = false) {
  const context = await browser.newContext(
    phone
      ? { viewport: { width: 360, height: 740 }, isMobile: true, hasTouch: true }
      : { viewport: { width: 1280, height: 800 } },
  );
  const page = await context.newPage();
  await signIn(page, email, password);
  return page;
}

async function stockShown(page: Page, id: string) {
  await page.goto(`/products/${id}`);
  return page.getByTestId("stat-stock-value");
}

test("a day in the shop: product, staff, stock-in, sale, request, void, reports, audit", async ({
  browser,
}, testInfo) => {
  test.skip(testInfo.project.name !== "desktop-1280", "one run; the phone is its own context");
  test.setTimeout(240_000);
  const tag = Date.now().toString(36);
  const product = `E2E Day blender ${tag}`;
  const staffName = `Esi Day ${tag}`;
  const staffEmail = `e2e-day-${tag}@test.local`;
  const missingItem = `Day air fryer ${tag}`;

  // --- 1. Owner: a new product and a new Sales Staff member --------------------
  const owner = await asUser(browser, e2eUsers.role("OWNER"), E2E_PASSWORD);
  await expect(owner).toHaveURL("/dashboard");
  await owner.goto("/products/new");
  await owner.getByLabel("Name *").fill(product);
  await owner.getByLabel("Selling price *").fill("250");
  await owner.getByLabel("Cost price *").fill("150");
  await owner.getByRole("button", { name: "Add product" }).click();
  await expect(owner.getByTestId("receive-stock-prompt")).toContainText(product, {
    timeout: SERVER_ACTION_TIMEOUT,
  });
  productId = (await prisma.product.findFirstOrThrow({ where: { name: product } })).id;

  await owner.goto("/admin/users");
  await owner.getByRole("button", { name: "Add user" }).click();
  const form = owner.getByRole("dialog", { name: "Add user" });
  await form.getByLabel("Name").fill(staffName);
  await form.getByLabel("Email").fill(staffEmail);
  await form.getByRole("combobox", { name: "Role" }).click();
  await owner.getByRole("option", { name: "Sales Staff" }).click();
  await form.getByRole("button", { name: "Add user" }).click();
  const shown = owner.getByRole("dialog", { name: "User added" });
  await expect(shown).toBeVisible({ timeout: SERVER_ACTION_TIMEOUT });
  const temporaryPassword = (await shown.getByTestId("temporary-password").textContent())!.trim();
  await shown.getByRole("button", { name: /I've copied it/ }).click();

  // --- 2. Manager receives 10 -----------------------------------------------
  const manager = await asUser(browser, e2eUsers.role("MANAGER"), E2E_PASSWORD);
  await expect(manager).toHaveURL("/dashboard");
  await manager.goto(`/stock/in/new?productId=${productId}`);
  await expect(
    manager.getByRole("combobox", { name: `Product, line 1: ${product}` }),
  ).toBeVisible();
  await manager.getByLabel("Quantity, line 1").fill("10");
  await manager.getByLabel("Supplier / shipment ref").fill(`Day shipment ${tag}`);
  await manager.getByRole("button", { name: "Save stock-in" }).click();
  await expect(manager).toHaveURL(/\/stock\/in\/[^/?]+$/, { timeout: SERVER_ACTION_TIMEOUT });
  await expect(await stockShown(manager, productId)).toHaveText("10 in stock");

  // --- 3. Sales Staff, on a phone: first sign-in, sell 3 by MoMo, log a request --
  const staff = await asUser(browser, staffEmail, temporaryPassword, true);
  await expect(staff).toHaveURL("/set-password", { timeout: SIGNED_IN_TIMEOUT });
  await staff.getByLabel("New password", { exact: true }).fill("Day-Shift-Pass-7");
  await staff.getByLabel("Confirm new password").fill("Day-Shift-Pass-7");
  await staff.getByRole("button", { name: "Save new password" }).click();
  await expect(staff).toHaveURL("/dashboard", { timeout: SIGNED_IN_TIMEOUT });

  await staff.goto("/sales/new");
  const search = staff.getByRole("combobox", { name: "Search products" });
  await search.fill(`Day blender ${tag}`);
  await expect(staff.getByTestId("product-option").first()).toBeVisible();
  await search.press("Enter");
  const line = staff.getByTestId("cart-line").filter({ hasText: product });
  await line.getByRole("textbox", { name: `Quantity of ${product}`, exact: true }).fill("3");
  await expect(line.getByTestId("line-total")).toHaveText("₵750.00");
  await staff.getByRole("radio", { name: "MoMo" }).click();
  await expectNoHorizontalScroll(staff);
  await staff.getByRole("button", { name: "Complete sale" }).click();
  const done = staff.getByRole("dialog", { name: "Sale recorded" });
  await expect(done).toBeVisible({ timeout: SERVER_ACTION_TIMEOUT });
  const receipt = (await done.getByTestId("sale-recorded").textContent())!.match(
    /R-\d{4}-\d{6}/,
  )![0];
  await expect(done.getByTestId("sale-recorded")).toContainText("₵750.00");
  await staff.screenshot({ path: `${SCREENSHOTS}/day-sale-mobile-360.png` });
  await done.getByRole("button", { name: "New sale" }).click();
  // "New sale" puts the cursor back in the product search, whose suggestions open over the page.
  await expect(search).toBeFocused();
  await search.press("Escape");

  await staff.getByRole("button", { name: "Customer asked for something we don't have?" }).click();
  const ask = staff.getByRole("dialog", { name: "Log a customer request" });
  await staff.getByRole("combobox", { name: "What did the customer ask for?" }).fill(missingItem);
  await ask.getByLabel("Quantity wanted").fill("2");
  await ask.getByRole("button", { name: "Save request" }).click();
  await expect(ask).toBeHidden({ timeout: SERVER_ACTION_TIMEOUT });

  const sale = await prisma.sale.findUniqueOrThrow({ where: { receiptNumber: receipt } });
  expect(sale).toMatchObject({ total: 75_000, paymentMethod: "MOBILE_MONEY", status: "COMPLETED" });

  // --- 4. Stock shows 7 ------------------------------------------------------
  await expect(await stockShown(manager, productId)).toHaveText("7 in stock");

  // The Viewer's best sellers include it now…
  const viewer = await asUser(browser, e2eUsers.role("VIEWER"), E2E_PASSWORD);
  await expect(viewer).toHaveURL("/dashboard");
  const bestSellers = async () => {
    await viewer.goto("/reports/best-sellers?period=thisWeek");
    await expect(viewer.getByTestId("report-skeleton")).toHaveCount(0, { timeout: 15_000 });
    return viewer.getByTestId("report-table-card").getByRole("link", { name: product });
  };
  await expect(await bestSellers()).toHaveCount(1);

  // --- 5. Manager voids it with a reason: stock back to 10 -------------------
  await manager.goto(`/sales/${sale.id}`);
  await manager.getByRole("button", { name: "Void sale" }).click();
  const confirm = manager.getByRole("alertdialog", { name: `Void sale ${receipt}?` });
  await confirm.getByLabel("Reason").fill(`Wrong colour ${tag}`);
  await confirm.getByRole("button", { name: "Void sale" }).click();
  await expect(confirm).toBeHidden({ timeout: SERVER_ACTION_TIMEOUT });
  await expect(manager.getByTestId("sale-status")).toHaveText("Void");
  await expect(await stockShown(manager, productId)).toHaveText("10 in stock");

  // --- 6. Viewer: the report leaves the voided sale out; the request counts ---
  await expect(await bestSellers()).toHaveCount(0);
  await viewer.goto("/reports/most-requested?period=thisWeek");
  await expect(viewer.getByTestId("report-skeleton")).toHaveCount(0, { timeout: 15_000 });
  await expect(viewer.getByTestId("report-table-card")).toContainText(missingItem);

  // --- 7. Owner: every step is in the audit log -------------------------------
  const stockIn = await prisma.stockIn.findFirstOrThrow({
    where: { items: { some: { productId } } },
    select: { reference: true },
  });
  const summaries = async (q: string) => {
    await owner.goto(`/admin/audit?q=${encodeURIComponent(q)}`);
    return owner.getByTestId("audit-summary").filter({ visible: true }).allTextContents();
  };
  expect(await summaries(product)).toEqual(
    expect.arrayContaining([expect.stringMatching(new RegExp(`^Added product ${product}`))]),
  );
  expect(await summaries(staffEmail)).toEqual(
    expect.arrayContaining([
      `Added user ${staffName} (Sales Staff)`,
      "Changed their own password",
      "Signed in",
    ]),
  );
  expect(await summaries(stockIn.reference)).toEqual([
    `Received stock-in ${stockIn.reference} from Day shipment ${tag} — 10 units, ₵1,500.00`,
  ]);
  expect(await summaries(receipt)).toEqual([
    `Voided sale ${receipt} — reason: Wrong colour ${tag}`,
    `Recorded sale ${receipt} — ₵750.00`,
  ]);
  expect(await summaries(missingItem)).toEqual([`Logged a request for ${missingItem} (2 wanted)`]);
  await owner.screenshot({ path: `${SCREENSHOTS}/day-audit-desktop-1280.png`, fullPage: true });

  await prisma.user.update({ where: { email: staffEmail }, data: { isActive: false } });
  for (const p of [owner, manager, staff, viewer]) await p.context().close();
});
