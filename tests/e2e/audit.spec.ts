import { PrismaClient } from "@prisma/client";
import { expect, test } from "@playwright/test";

import { getTestDatabaseUrl } from "../integration/test-env";
import { e2eUsers, E2E_PASSWORD } from "./fixtures";
import { expectNoHorizontalScroll, SCREENSHOTS, SERVER_ACTION_TIMEOUT, signIn } from "./helpers";

/**
 * Audit Log (Task 9.1, UI spec §4.16) at 360px and 1280px: the Owner changes a
 * price and finds it in the log with a readable summary and a diff; the
 * Manager can read the log; Sales Staff and Viewers get a 403. Products made
 * here are archived afterwards (products.spec.ts counts active products).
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

async function makeProduct(name: string) {
  const owner = await prisma.user.findUniqueOrThrow({ where: { email: e2eUsers.role("OWNER") } });
  const product = await prisma.product.create({
    data: {
      sku: `AUD-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
      name,
      sellingPrice: 35000,
      costPrice: 25000,
      createdById: owner.id,
    },
  });
  created.push(product.id);
  return product;
}

test("Owner changes a price, then finds it in the audit log", async ({ page }, testInfo) => {
  test.setTimeout(60_000);
  const project = testInfo.project.name;
  const name = `E2E Audit cooker ${Date.now().toString(36)}`;
  const product = await makeProduct(name);

  await signIn(page, e2eUsers.role("OWNER"), E2E_PASSWORD);
  await expect(page).toHaveURL("/dashboard");

  // Change the price on the product page.
  await page.goto(`/products/${product.id}`);
  await page.getByRole("button", { name: `Actions for ${name}` }).click();
  await page.getByRole("menuitem", { name: "Change price" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("New selling price").fill("380");
  await dialog.getByLabel("Note (optional)").fill("Supplier raised prices");
  await dialog.getByRole("button", { name: "Save new price" }).click();
  await expect(page.getByText(`New price saved for ${name}`)).toBeVisible({
    timeout: SERVER_ACTION_TIMEOUT,
  });

  // Find it in the audit log: search for the product, Product records only.
  await page.goto("/admin/audit");
  await expect(page.getByRole("heading", { name: "Audit log", exact: true })).toBeVisible();
  await page.getByLabel("Search", { exact: true }).fill(name);
  await page.getByLabel("Record").selectOption("Product");
  await page.getByRole("button", { name: "Filter" }).click();
  await expect(page).toHaveURL(/entity=Product/);
  await expect(page.getByTestId("audit-count")).toHaveText("1 entry, newest first");

  const entry = page.getByTestId(isMobile(project) ? "audit-card" : "audit-row");
  await expect(entry).toHaveCount(1);
  const summary = `Changed selling price of ${name} from ₵350.00 to ₵380.00`;
  await expect(entry.getByTestId("audit-summary")).toHaveText(summary);
  await expect(entry).toContainText("Olu Owner");
  await expect(entry).toContainText("Updated");

  // Expand it: only the changed fields, before → after.
  const diff = entry.getByTestId("audit-diff");
  await expect(diff).toBeHidden();
  await entry.getByText(summary).click();
  await expect(diff).toBeVisible();
  const price = diff.locator('tr[data-field="sellingPrice"]');
  await expect(price.locator('[data-side="before"]')).toHaveText("₵350.00");
  await expect(price.locator('[data-side="after"]')).toHaveText("₵380.00");
  await expect(diff.locator('tr[data-field="note"] [data-side="after"]')).toHaveText(
    "Supplier raised prices",
  );
  await expect(diff.locator('tr[data-field="costPrice"]')).toHaveCount(0); // unchanged
  if (isMobile(project)) {
    const toggle = entry.locator("summary");
    expect((await toggle.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44);
  }
  await expectNoHorizontalScroll(page);
  await page.screenshot({ path: `${SCREENSHOTS}/audit-log-${project}.png`, fullPage: true });

  // The record links to the product.
  await entry.getByRole("link", { name: `Product · ${name}` }).click();
  await expect(page).toHaveURL(`/products/${product.id}`);
});

test("the log never shows passwords: a reset shows a summary, not the password", async ({
  page,
}) => {
  await signIn(page, e2eUsers.role("OWNER"), E2E_PASSWORD);
  await expect(page).toHaveURL("/dashboard");
  await page.goto("/admin/audit?entity=User");
  await expect(page.getByTestId("audit-count")).toContainText("newest first");
  // Every User entry, expanded: no hash, no redaction marker, no password field.
  for (const details of await page.locator("details").all())
    await details.evaluate((d) => d.setAttribute("open", ""));
  const text = (await page.locator("main").textContent()) ?? "";
  expect(text).not.toMatch(/\$2[aby]?\$|\[redacted\]|passwordHash/);
  expect(text).not.toContain(E2E_PASSWORD);
});

test("Manager can read the audit log", async ({ page }) => {
  await signIn(page, e2eUsers.role("MANAGER"), E2E_PASSWORD);
  await expect(page).toHaveURL("/dashboard");
  const response = await page.goto("/admin/audit");
  expect(response?.status()).toBe(200);
  await expect(page.getByRole("heading", { name: "Audit log", exact: true })).toBeVisible();
  await expect(page.getByTestId("audit-count")).toContainText("newest first");
  await expectNoHorizontalScroll(page);
});

for (const role of ["SALES", "VIEWER"] as const) {
  test(`${role} gets a 403 on the audit log`, async ({ page }) => {
    await signIn(page, e2eUsers.role(role), E2E_PASSWORD);
    await expect(page).toHaveURL("/dashboard");
    const response = await page.goto("/admin/audit");
    expect(response?.status()).toBe(403);
    await expect(page.getByTestId("audit-count")).toHaveCount(0);
  });
}
