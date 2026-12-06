import { PrismaClient } from "@prisma/client";
import { expect, test } from "@playwright/test";

import { hashPassword } from "@/lib/password";

import { getTestDatabaseUrl } from "../integration/test-env";
import { e2eUsers, E2E_PASSWORD, ROLE_USER_NAMES } from "./fixtures";
import {
  expectNoHorizontalScroll,
  SCREENSHOTS,
  SERVER_ACTION_TIMEOUT,
  signIn,
  switchUser,
} from "./helpers";

/**
 * UX polish (Task 9.2): the Account page and the Owner's password change, the forced
 * /set-password step only, the offline banner, app icons and PWA manifest,
 * page titles, the friendly not-found page, and the removed /styleguide.
 */

const isMobile = (projectName: string) => projectName === "mobile-360";

let prisma: PrismaClient;
test.beforeAll(() => {
  prisma = new PrismaClient({ datasourceUrl: getTestDatabaseUrl() });
});
test.afterAll(async () => {
  await prisma.$disconnect();
});

test("Account (Owner): details, password change with inline errors and a toast", async ({
  page,
}, testInfo) => {
  test.setTimeout(90_000);
  // A throwaway Owner (only the Owner changes passwords), so other tests aren't affected.
  const email = `e2e-account-${testInfo.project.name}-${Date.now().toString(36)}@test.local`;
  const name = `Ama Account ${testInfo.project.name}`;
  await prisma.user.create({
    data: {
      name,
      email,
      phone: "+233241234567",
      role: "OWNER",
      passwordHash: await hashPassword(E2E_PASSWORD),
      mustChangePassword: false,
    },
  });

  await signIn(page, email, E2E_PASSWORD);
  await expect(page).toHaveURL("/dashboard");
  await page.getByRole("button", { name: "Account menu" }).click();
  await page.getByRole("menuitem", { name: "Account & password" }).click();
  await expect(page).toHaveURL("/account");
  await expect(page).toHaveTitle("Account · Joy Palma Imports");
  const details = page.getByTestId("account-details");
  await expect(details).toContainText(name);
  await expect(details).toContainText(email);
  await expect(details).toContainText("+233 24 123 4567");
  await expect(details.getByTestId("role-badge")).toHaveText("Owner");

  // A voluntary change never goes through /set-password (that's only the forced step).
  await page.goto("/set-password");
  await expect(page).toHaveURL("/account");

  const form = page.getByRole("form", { name: "Change password" });
  const newPassword = "Brand-new-password-42";
  // Checked in the browser first: everything missing / too short / not matching.
  await form.getByRole("button", { name: "Change password" }).click();
  await expect(form.getByText("Enter your current password")).toBeVisible();
  await expect(form.getByText("Use at least 10 characters")).toBeVisible();
  // Wrong current password: refused by the server, shown under the field.
  await form.getByLabel("Current password").fill("not-my-password");
  await form.getByLabel("New password", { exact: true }).fill(newPassword);
  await form.getByLabel("Confirm new password").fill(newPassword);
  await form.getByRole("button", { name: "Change password" }).click();
  await expect(form.getByText("That isn't your current password")).toBeVisible({
    timeout: SERVER_ACTION_TIMEOUT,
  });
  if (isMobile(testInfo.project.name)) {
    for (const field of ["Current password", "Confirm new password"]) {
      const box = await form.getByLabel(field).locator("..").boundingBox();
      expect(box!.height).toBeGreaterThanOrEqual(44);
    }
  }
  await expectNoHorizontalScroll(page);
  await page.screenshot({
    path: `${SCREENSHOTS}/account-${testInfo.project.name}.png`,
    fullPage: true,
  });

  // Nothing typed was lost by the refusal.
  await expect(form.getByLabel("New password", { exact: true })).toHaveValue(newPassword);
  await form.getByLabel("Current password").fill(E2E_PASSWORD);
  await form.getByRole("button", { name: "Change password" }).click();
  await expect(page.getByText("Password changed")).toBeVisible({ timeout: SERVER_ACTION_TIMEOUT });
  await expect(form.getByLabel("Current password")).toHaveValue(""); // form cleared
  await expect(page).toHaveURL("/account"); // still signed in, same page

  // The new password works; the old one doesn't.
  await switchUser(page, email, E2E_PASSWORD);
  await expect(page.locator('[data-slot="form-alert"]')).toBeVisible();
  await page.getByLabel("Password", { exact: true }).fill(newPassword);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page).toHaveURL("/dashboard", { timeout: SERVER_ACTION_TIMEOUT });

  await prisma.user.update({ where: { email }, data: { isActive: false } });
});

test("offline banner shows while the connection is down", async ({ page, context }) => {
  await signIn(page, e2eUsers.role("OWNER"), E2E_PASSWORD);
  await expect(page).toHaveURL("/dashboard");
  const banner = page.getByTestId("offline-banner");
  await expect(banner).toHaveCount(0);
  await context.setOffline(true);
  await expect(banner).toHaveText("You're offline — changes can't be saved right now.");
  await expectNoHorizontalScroll(page);
  await context.setOffline(false);
  await expect(banner).toHaveCount(0);
});

test("app icons and the PWA manifest load without signing in", async ({ page, request }) => {
  const manifest = await request.get("/manifest.webmanifest");
  expect(manifest.status()).toBe(200);
  expect(await manifest.json()).toMatchObject({
    name: "Joy Palma Imports",
    short_name: "Joy Palma",
    start_url: "/dashboard",
    display: "standalone",
    theme_color: "#0F4C5C",
  });
  for (const path of ["/icon/32", "/icon/192", "/icon/512", "/icon/maskable-512", "/apple-icon"]) {
    const icon = await request.get(path);
    expect(icon.status(), path).toBe(200);
    expect(icon.headers()["content-type"], path).toBe("image/png");
  }
  await page.goto("/login");
  await expect(page).toHaveTitle("Sign in · Joy Palma Imports");
  await expect(page.locator('link[rel="manifest"]')).toHaveAttribute(
    "href",
    "/manifest.webmanifest",
  );
  await expect(page.locator('meta[name="theme-color"]')).toHaveAttribute("content", "#0F4C5C");
  await expect(page.locator('link[rel="apple-touch-icon"]')).toHaveCount(1);
  await expect(page.locator('meta[name="apple-mobile-web-app-title"]')).toHaveAttribute(
    "content",
    "Joy Palma",
  );
});

test("page titles, a friendly not-found page and no styleguide", async ({ page }) => {
  await signIn(page, e2eUsers.role("OWNER"), E2E_PASSWORD);
  await expect(page).toHaveURL("/dashboard");
  for (const [path, title] of [
    ["/dashboard", "Dashboard"],
    ["/sales/new", "New Sale"],
    ["/products", "Products"],
    ["/stock", "Stock"],
    ["/admin/audit", "Audit Log"],
    ["/account", "Account"],
  ] as const) {
    await page.goto(path);
    await expect(page, path).toHaveTitle(`${title} · Joy Palma Imports`);
  }

  const missing = await page.goto("/products/no-such-product");
  expect(missing?.status()).toBe(404);
  await expect(page.getByTestId("not-found")).toContainText("Not found");
  await expect(page.getByRole("button", { name: "Account menu" })).toBeVisible(); // inside the shell

  expect((await page.goto("/styleguide"))?.status()).toBe(404);
});

test("Viewer sees their own account too", async ({ page }) => {
  await signIn(page, e2eUsers.role("VIEWER"), E2E_PASSWORD);
  await expect(page).toHaveURL("/dashboard");
  await page.goto("/account");
  await expect(page.getByTestId("account-details")).toContainText(ROLE_USER_NAMES.VIEWER);
  await expect(page.getByTestId("role-badge")).toHaveText("Viewer");
});
