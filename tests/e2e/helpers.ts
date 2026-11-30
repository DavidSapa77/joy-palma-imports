import { expect, type Page } from "@playwright/test";

/**
 * How long to wait for the page after a successful sign-in. The sign-in POST
 * answers fast; the client-side redirect can take longer than the 5 s default
 * while the machine is busy (e.g. Playwright writing traces).
 */
export const SIGNED_IN_TIMEOUT = 15_000;

/**
 * How long to wait for what a server action shows once it answers (a dialog, a
 * server-side validation message). A few hundred ms normally, but several
 * seconds on a busy machine — especially actions that hash a password.
 */
export const SERVER_ACTION_TIMEOUT = 15_000;

export const SCREENSHOTS = process.env.E2E_SCREENSHOT_DIR ?? "test-results/screenshots";

export async function signIn(page: Page, email: string, password: string) {
  // Surface client-side exceptions in the test output (they otherwise only show as a blank error page).
  page.on("pageerror", (e) => console.log(`[pageerror after sign-in as ${email}] ${e.message}`));
  await page.goto("/login");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password", { exact: true }).fill(password);
  await page.getByRole("button", { name: "Sign in" }).click();
  // Wait for the outcome — left /login (signed in) or the form shows an error —
  // with the longer sign-in timeout, so callers' own URL/alert checks don't race
  // a slow client-side redirect on a busy machine.
  await page.waitForFunction(
    () =>
      window.location.pathname !== "/login" ||
      document.querySelector('[data-slot="form-alert"]') !== null,
    null,
    { timeout: SIGNED_IN_TIMEOUT },
  );
}

/**
 * Signs out through the user menu in the app shell's top bar, and waits until
 * the sign-out has fully settled before returning.
 *
 * Race this guards against: requests the app page sent before sign-out (RSC
 * prefetches, session refreshes) can still answer afterwards. Returning as
 * soon as the URL changes let the next step start while they were in flight.
 * So: wait for the login form itself, then for the network to go quiet.
 *
 * Cookies are deliberately NOT cleared here, so tests that check sign-out
 * really ends the session (auth.spec.ts) stay meaningful. Tests that only
 * switch users use switchUser() below.
 */
export async function signOut(page: Page) {
  await page.getByRole("button", { name: "Account menu" }).click();
  await page.getByRole("menuitem", { name: "Sign out" }).click();
  await expect(page).toHaveURL(/\/login(\?|$)/);
  await expect(page.getByLabel("Email")).toBeVisible();
  await page.waitForLoadState("networkidle");
}

/**
 * Signs out, then signs in as someone else. After the sign-out has settled,
 * any session cookie re-issued by a late in-flight response is dropped, so
 * the next goto("/login") shows the form instead of redirecting into the app.
 */
export async function switchUser(page: Page, email: string, password: string) {
  await signOut(page);
  await page.context().clearCookies();
  await signIn(page, email, password);
}

export async function expectNoHorizontalScroll(page: Page) {
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(0);
}
