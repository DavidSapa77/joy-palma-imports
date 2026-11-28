import { expect, type Page } from "@playwright/test";

export const SCREENSHOTS = process.env.E2E_SCREENSHOT_DIR ?? "test-results/screenshots";

export async function signIn(page: Page, email: string, password: string) {
  // Surface client-side exceptions in the test output (they otherwise only show as a blank error page).
  page.on("pageerror", (e) => console.log(`[pageerror after sign-in as ${email}] ${e.message}`));
  await page.goto("/login");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password", { exact: true }).fill(password);
  await page.getByRole("button", { name: "Sign in" }).click();
}

/** Signs out through the user menu in the app shell's top bar. */
export async function signOut(page: Page) {
  await page.getByRole("button", { name: "Account menu" }).click();
  await page.getByRole("menuitem", { name: "Sign out" }).click();
  await expect(page).toHaveURL(/\/login/);
}

export async function expectNoHorizontalScroll(page: Page) {
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(0);
}
