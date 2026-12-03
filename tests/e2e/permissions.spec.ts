import { PrismaClient } from "@prisma/client";
import { expect, test, type Page } from "@playwright/test";

import { hashPassword } from "@/lib/password";
import { createProduct } from "@/server/services/products";
import { recordSale } from "@/server/services/sales";
import { receiveStock } from "@/server/services/stock-in";

import { getTestDatabaseUrl } from "../integration/test-env";
import { e2eUsers, E2E_PASSWORD } from "./fixtures";
import { expectNoHorizontalScroll, SCREENSHOTS, SERVER_ACTION_TIMEOUT, signIn } from "./helpers";

/**
 * Per-user permissions (Task 9.3) at 360px and 1280px: the Owner gives a
 * Sales Staff member Manager permissions until tomorrow; without signing out
 * they get the Manager menu and can void a sale; the Owner resets them and
 * they lose it again. The E2E server re-reads sessions every few seconds
 * (AUTH_RECHECK_MS), standing in for the one-minute refresh.
 */

const isMobile = (projectName: string) => projectName === "mobile-360";

let prisma: PrismaClient;
const created: string[] = [];

test.beforeAll(() => {
  prisma = new PrismaClient({ datasourceUrl: getTestDatabaseUrl() });
});
test.afterAll(async () => {
  await prisma.product.updateMany({ where: { id: { in: created } }, data: { isArchived: true } });
  await prisma.$disconnect();
});

/** A Sales Staff member with one sale of their own today (to void). */
async function salesUserWithSale(project: string) {
  const tag = `${project}-${Date.now().toString(36)}`;
  const owner = await prisma.user.findUniqueOrThrow({ where: { email: e2eUsers.role("OWNER") } });
  const user = await prisma.user.create({
    data: {
      name: `Ama Cover ${tag}`,
      email: `e2e-cover-${tag}@test.local`,
      role: "SALES",
      passwordHash: await hashPassword(E2E_PASSWORD),
      mustChangePassword: false,
    },
  });
  const sale = await prisma.$transaction(async (tx) => {
    const product = await createProduct(tx, {
      name: `E2E Cover kettle ${tag}`,
      sku: `COV-${tag}`,
      sellingPrice: 8_000,
      costPrice: 5_000,
      createdById: owner.id,
    });
    created.push(product.id);
    await receiveStock(tx, {
      items: [{ productId: product.id, quantity: 3, unitCost: 5_000 }],
      updateCostPrice: false,
      receivedById: owner.id,
    });
    return recordSale(tx, {
      items: [{ productId: product.id, quantity: 1 }],
      soldById: user.id,
      paymentMethod: "CASH",
    });
  });
  return { user, sale };
}

/** "Reports" in the navigation the user can see (sidebar, or the phone's bottom nav). */
function reportsLink(page: Page, project: string) {
  const nav = page.getByRole("navigation", {
    name: isMobile(project) ? "Bottom navigation" : "Main",
  });
  return nav.getByRole("link", { name: "Reports" });
}

/** Reloads until the open session has re-read its permissions (a few seconds on the E2E server). */
async function reloadUntil(page: Page, check: () => Promise<boolean>) {
  await expect
    .poll(
      async () => {
        await page.reload();
        return check();
      },
      { timeout: 20_000, intervals: [1_000, 2_000, 3_000] },
    )
    .toBe(true);
}

test("Owner gives a Sales user Manager permissions until tomorrow, then resets them", async ({
  browser,
}, testInfo) => {
  test.setTimeout(120_000);
  const project = testInfo.project.name;
  const mobile = isMobile(project);
  const viewport = mobile ? { width: 360, height: 740 } : { width: 1280, height: 800 };
  const { user, sale } = await salesUserWithSale(project);

  // The Sales user is signed in on their phone/computer the whole time.
  const staffContext = await browser.newContext({ viewport, isMobile: mobile, hasTouch: mobile });
  const staff = await staffContext.newPage();
  await signIn(staff, user.email, E2E_PASSWORD);
  await expect(staff).toHaveURL("/dashboard");
  await expect(reportsLink(staff, project)).toHaveCount(0);
  expect((await staff.goto(`/sales/${sale.id}`))?.status()).toBe(200); // own sale today
  await expect(staff.getByRole("button", { name: "Void sale" })).toHaveCount(0);

  // The Owner opens the user's Permissions page from the Users list.
  const ownerContext = await browser.newContext({ viewport, isMobile: mobile, hasTouch: mobile });
  const owner = await ownerContext.newPage();
  await signIn(owner, e2eUsers.role("OWNER"), E2E_PASSWORD);
  await expect(owner).toHaveURL("/dashboard");
  await owner.goto("/admin/users");
  await owner
    .getByRole("button", { name: `Actions for ${user.name}` })
    .filter({ visible: true })
    .click();
  await owner.getByRole("menuitem", { name: "Permissions" }).click();
  await expect(owner).toHaveURL(`/admin/users/${user.id}/permissions`);
  await expect(owner.getByTestId("permissions-user")).toHaveText(user.name);

  // Owner-only permissions can't be switched on.
  await expect(owner.getByRole("switch", { name: /Manage users and permissions/ })).toBeDisabled();
  await expect(owner.getByRole("switch", { name: /Change business settings/ })).toBeDisabled();

  // "Give Manager permissions until…" — tomorrow 18:00 is filled in.
  const shortcut = owner.getByTestId("manager-shortcut");
  await expect(shortcut.getByLabel("Until")).toHaveValue(/T18:00$/);
  await shortcut.getByRole("button", { name: "Give Manager permissions" }).click();
  await expect(owner.getByText(`${user.name} has Manager permissions`)).toBeVisible({
    timeout: SERVER_ACTION_TIMEOUT,
  });
  const voidRow = owner.locator('[data-permission="sale.void"]');
  await expect(voidRow).toHaveAttribute("data-state", "extra");
  await expect(voidRow).toContainText("Extra");
  await expect(voidRow).toContainText(/until \d+ \w{3} \d{4}, 18:00/);
  await expect(owner.locator('[data-permission="sale.create"]')).toHaveAttribute(
    "data-state",
    "default",
  );
  await expect(owner.getByTestId("manager-shortcut")).toHaveCount(0); // nothing left to give
  if (mobile) {
    const label = voidRow.locator("label").first();
    expect((await label.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  }
  await expectNoHorizontalScroll(owner);
  await owner.screenshot({ path: `${SCREENSHOTS}/permissions-${project}.png`, fullPage: true });

  // The Users list marks them.
  await owner.goto("/admin/users");
  await expect(
    owner
      .getByTestId("custom-permissions")
      .filter({ visible: true })
      .filter({ hasText: "temporary" }),
  ).not.toHaveCount(0);

  // Without signing out, the Sales user gets the Manager menu and can void their sale.
  await reloadUntil(staff, async () => (await reportsLink(staff, project).count()) > 0);
  expect((await staff.goto("/reports"))?.status()).toBe(200);
  expect((await staff.goto("/stock/in"))?.status()).toBe(200);
  await staff.goto(`/sales/${sale.id}`);
  await staff.getByRole("button", { name: "Void sale" }).click();
  const confirm = staff.getByRole("alertdialog", { name: `Void sale ${sale.receiptNumber}?` });
  await confirm.getByLabel("Reason").fill("Covering for the manager");
  await confirm.getByRole("button", { name: "Void sale" }).click();
  await expect(confirm).toBeHidden({ timeout: SERVER_ACTION_TIMEOUT });
  await expect(staff.getByTestId("sale-status")).toHaveText("Void");
  await expectNoHorizontalScroll(staff);

  // The Owner resets them to Sales Staff defaults.
  await owner.goto(`/admin/users/${user.id}/permissions`);
  await owner.getByRole("button", { name: "Reset to role defaults" }).click();
  const reset = owner.getByRole("alertdialog");
  await expect(reset).toContainText(`Reset ${user.name} to Sales Staff defaults?`);
  await reset.getByRole("button", { name: "Reset" }).click();
  await expect(owner.getByText(`${user.name} is back to Sales Staff defaults`)).toBeVisible({
    timeout: SERVER_ACTION_TIMEOUT,
  });
  await expect(voidRow).toHaveAttribute("data-state", "default");

  // …and they lose it again, still without signing out.
  await reloadUntil(staff, async () => (await reportsLink(staff, project).count()) === 0);
  expect((await staff.goto("/reports"))?.status()).toBe(403);

  // The audit log says what happened, in plain words.
  await owner.goto(`/admin/audit?entity=User&q=${encodeURIComponent(user.name)}`);
  await expect(
    owner
      .getByTestId("audit-summary")
      .filter({ visible: true })
      .filter({ hasText: `Reset ${user.name} to Sales Staff defaults` }),
  ).toHaveCount(1);
  await expect(
    owner
      .getByTestId("audit-summary")
      .filter({ visible: true })
      .filter({ hasText: `Gave ${user.name} Manager permissions until` }),
  ).toHaveCount(1);

  await prisma.user.update({ where: { id: user.id }, data: { isActive: false } });
  await staffContext.close();
  await ownerContext.close();
});

test("only the Owner sees Permissions; Managers can't open it", async ({ page }) => {
  await signIn(page, e2eUsers.role("MANAGER"), E2E_PASSWORD);
  await expect(page).toHaveURL("/dashboard");
  const sales = await prisma.user.findUniqueOrThrow({ where: { email: e2eUsers.role("SALES") } });
  expect((await page.goto(`/admin/users/${sales.id}/permissions`))?.status()).toBe(403);
});
