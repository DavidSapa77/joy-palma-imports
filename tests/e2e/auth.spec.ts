import { expect, test, type Page } from "@playwright/test";

import { e2eUsers, E2E_PASSWORD } from "./fixtures";
import {
  expectNoHorizontalScroll,
  SCREENSHOTS,
  SERVER_ACTION_TIMEOUT,
  SIGNED_IN_TIMEOUT,
  signIn,
  signOut,
  switchUser,
} from "./helpers";

/** The form's error banner (Next.js also renders an empty role=alert route announcer). */
const formAlert = (page: Page) => page.locator('[data-slot="form-alert"]');

const isMobile = (projectName: string) => projectName === "mobile-360";

test("login page layout", async ({ page }, testInfo) => {
  const project = testInfo.project.name;
  await page.goto("/login");
  await expect(page.getByRole("heading", { level: 1, name: "Sign in" })).toBeVisible();
  const email = page.getByLabel("Email address");
  const password = page.getByLabel("Password", { exact: true });
  await expect(email).toHaveAttribute("placeholder", "you@joypalma.com");
  await expect(password).toBeVisible();
  await expect(
    page.getByText("New staff member? Ask the owner to create your account."),
  ).toBeVisible();

  // Desktop: split screen with the brand panel; phones: compact header instead.
  const panel = page.getByTestId("auth-brand-panel");
  if (isMobile(project)) {
    await expect(panel).toBeHidden();
    // Neutral, centred header: logo, business name, eyebrow — no greeting.
    const header = page.getByTestId("auth-mobile-header");
    await expect(header).toBeVisible();
    await expect(header).toContainText("Imports • Inventory • Sales");
    const [headerBox, card] = [
      await header.boundingBox(),
      await page.getByRole("heading", { level: 1, name: "Sign in" }).boundingBox(),
    ];
    const vw = page.viewportSize()!.width;
    expect(Math.abs(headerBox!.x + headerBox!.width / 2 - vw / 2)).toBeLessThanOrEqual(2);
    expect(headerBox!.y + headerBox!.height).toBeLessThan(card!.y);
  } else {
    await expect(panel).toBeVisible();
    await expect(panel.getByTestId("auth-headline")).toContainText(/^Welcome\s*to\s*.+\.$/);
    await expect(panel).toContainText("Imports • Inventory • Sales");
    await expect(panel).toContainText("Your stock, sales and best sellers — all in one place.");
    await expect(panel).toContainText(/Secure access for .+ staff only\./);
    const [panelBox, viewport] = [await panel.boundingBox(), page.viewportSize()!];
    expect(panelBox!.width / viewport.width).toBeGreaterThan(0.4);
    expect(panelBox!.width / viewport.width).toBeLessThan(0.5);
  }

  // Neutral for first-time users: no "welcome back" anywhere before sign-in.
  await expect(page.getByText(/welcome back/i)).toHaveCount(0);

  // Full-width button: as wide as the email field (with its icon).
  const signInButton = page.getByRole("button", { name: "Sign in" });
  const emailGroup = page.locator('[data-slot="input-group"]').filter({ has: email });
  const [button, field] = await Promise.all([signInButton.boundingBox(), emailGroup.boundingBox()]);
  expect(Math.round(button!.width)).toBe(Math.round(field!.width));

  // Touch targets ≥ 44px on phones.
  if (isMobile(project)) {
    for (const control of [
      emailGroup,
      page.locator('[data-slot="input-group"]').filter({ has: password }),
      page.getByRole("button", { name: "Show password" }),
      page.getByRole("button", { name: "Forgot password?" }),
      signInButton,
    ]) {
      expect((await control.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    }
  }
  await expectNoHorizontalScroll(page);
  await page.screenshot({ path: `${SCREENSHOTS}/login-${project}.png`, fullPage: true });
});

test("forgot password explains that the owner resets passwords", async ({ page }, testInfo) => {
  await page.goto("/login");
  await page.getByRole("button", { name: "Forgot password?" }).click();
  const dialog = page.getByRole("dialog", { name: "Forgot your password?" });
  await expect(dialog).toContainText(
    "For security, passwords are set by the business owner. Please ask the owner for a new password.",
  );
  await expectNoHorizontalScroll(page);
  await page.screenshot({ path: `${SCREENSHOTS}/login-forgot-${testInfo.project.name}.png` });
  await dialog.getByRole("button", { name: "OK" }).click();
  await expect(dialog).toBeHidden();
  await expect(page).toHaveURL(/\/login/);
});

test("password show/hide toggle", async ({ page }) => {
  await page.goto("/login");
  const password = page.getByLabel("Password", { exact: true });
  await password.fill("secret-value");
  await expect(password).toHaveAttribute("type", "password");
  await page.getByRole("button", { name: "Show password" }).click();
  await expect(password).toHaveAttribute("type", "text");
  await page.getByRole("button", { name: "Hide password" }).click();
  await expect(password).toHaveAttribute("type", "password");
});

test("wrong password and unknown email show the same generic message", async ({
  page,
}, testInfo) => {
  await signIn(page, e2eUsers.active, "wrong-password");
  await expect(formAlert(page)).toHaveText("Email or password is incorrect");
  await expect(page.getByLabel("Email address")).toHaveValue(e2eUsers.active); // email kept
  await page.screenshot({
    path: `${SCREENSHOTS}/login-error-${testInfo.project.name}.png`,
    fullPage: true,
  });

  await signIn(page, `nobody-${testInfo.project.name}@test.local`, E2E_PASSWORD);
  await expect(formAlert(page)).toHaveText("Email or password is incorrect");
});

test("inactive user is rejected", async ({ page }) => {
  await signIn(page, e2eUsers.inactive, E2E_PASSWORD);
  await expect(formAlert(page)).toContainText("deactivated");
  await expect(page).toHaveURL(/\/login/);
});

test("rate limit message on the 6th attempt", async ({ page }, testInfo) => {
  const email = `ratelimit-${testInfo.project.name}@test.local`;
  for (let i = 0; i < 5; i++) {
    await signIn(page, email, "guess");
    await expect(formAlert(page)).toHaveText("Email or password is incorrect");
  }
  await signIn(page, email, "guess");
  await expect(formAlert(page)).toHaveText("Too many attempts, try again in 15 minutes.");
  await page.screenshot({
    path: `${SCREENSHOTS}/login-rate-limited-${testInfo.project.name}.png`,
    fullPage: true,
  });
});

test("signed-out users are sent to the login page", async ({ page }) => {
  await page.goto("/");
  await expect(page).toHaveURL(/\/login\?callbackUrl=/);
  await page.goto("/set-password");
  await expect(page).toHaveURL(/\/login/);
});

test("'/' has no public page: sign-in when signed out, the dashboard when signed in", async ({
  page,
  request,
}) => {
  // Client decision (Task 11.0): no landing page and no sign-up. The redirect
  // happens on the server, before any page is rendered.
  const root = await request.get("/", { maxRedirects: 0 });
  expect([302, 303, 307, 308]).toContain(root.status());
  expect(root.headers().location).toMatch(/^(http:\/\/[^/]+)?\/login\?callbackUrl=%2F$/);

  await page.goto("/");
  await expect(page).toHaveURL(/\/login\?callbackUrl=%2F$/);
  await expect(page.getByRole("heading", { level: 1, name: "Sign in" })).toBeVisible();
  // Accounts come only from the Owner: no sign-up link, just the hint.
  await expect(
    page.getByRole("link", { name: /sign up|register|create (an )?account/i }),
  ).toHaveCount(0);
  await expect(
    page.getByText("New staff member? Ask the owner to create your account."),
  ).toBeVisible();
  for (const path of ["/signup", "/sign-up", "/register"]) {
    const response = await page.goto(path);
    await expect(page, path).toHaveURL(/\/login\?callbackUrl=/); // never a public page
    expect(response?.status(), path).toBe(200);
  }

  // Signing in from "/" ends on the dashboard; "/" itself then goes there too.
  await page.goto("/");
  await expect(page).toHaveURL(/\/login\?callbackUrl=%2F$/);
  await page.getByLabel("Email").fill(e2eUsers.role("OWNER"));
  await page.getByLabel("Password", { exact: true }).fill(E2E_PASSWORD);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page).toHaveURL("/dashboard", { timeout: SIGNED_IN_TIMEOUT });
  await page.goto("/");
  await expect(page).toHaveURL("/dashboard");
  const again = await page.request.get("/", { maxRedirects: 0 });
  expect([302, 303, 307, 308]).toContain(again.status());
  expect(again.headers().location).toMatch(/\/dashboard$/);
});

test("correct login lands in the app, sign out returns to login", async ({ page }) => {
  await signIn(page, e2eUsers.active, E2E_PASSWORD);
  await expect(page).toHaveURL("/dashboard");
  // The Sales Staff dashboard greets the signed-in user by first name.
  await expect(
    page.getByRole("heading", { name: /^Good (morning|afternoon|evening), Esi$/ }),
  ).toBeVisible();
  await expect(page.getByTestId("sales-dashboard")).toBeVisible();

  await page.goto("/login"); // already signed in → back to the app
  await expect(page).toHaveURL("/dashboard");

  await signOut(page);
  await page.goto("/");
  await expect(page).toHaveURL(/\/login/);
});

test("staff are never sent to set a new password, even with an old flag", async ({
  page,
}, testInfo) => {
  await signIn(page, e2eUsers.legacyFlagged(testInfo.project.name), E2E_PASSWORD);
  await expect(page).toHaveURL("/dashboard", { timeout: SIGNED_IN_TIMEOUT });
  await page.goto("/set-password");
  await expect(page).toHaveURL("/account");
});

test("the Owner's first sign-in asks for a new password", async ({ page }, testInfo) => {
  const email = e2eUsers.mustChange(testInfo.project.name);
  await signIn(page, email, E2E_PASSWORD);
  await expect(page).toHaveURL("/set-password");
  await expect(page.getByRole("heading", { name: "Set a new password" })).toBeVisible();
  await expectNoHorizontalScroll(page);
  await page.screenshot({
    path: `${SCREENSHOTS}/set-password-${testInfo.project.name}.png`,
    fullPage: true,
  });

  // Can't escape to other pages.
  await page.goto("/");
  await expect(page).toHaveURL("/set-password");

  const newPassword = page.getByLabel("New password", { exact: true });
  const confirm = page.getByLabel("Confirm new password");
  const save = page.getByRole("button", { name: "Save new password" });

  await newPassword.fill("different-1234");
  await confirm.fill("different-9999");
  await save.click();
  await expect(page.getByText("The passwords don't match")).toBeVisible();
  await expect(newPassword).toHaveValue("different-1234"); // nothing typed is lost
  await page.screenshot({
    path: `${SCREENSHOTS}/set-password-error-${testInfo.project.name}.png`,
    fullPage: true,
  });

  await newPassword.fill(E2E_PASSWORD);
  await confirm.fill(E2E_PASSWORD);
  await save.click();
  await expect(page.getByText(/haven't used/)).toBeVisible({ timeout: SERVER_ACTION_TIMEOUT });

  await newPassword.fill("A-fresh-password-1");
  await confirm.fill("A-fresh-password-1");
  await save.click(); // hashes the new password: slow on a busy machine
  await expect(page).toHaveURL("/dashboard", { timeout: SERVER_ACTION_TIMEOUT });
  await expect(
    page.getByRole("heading", { name: /^Good (morning|afternoon|evening), Nana$/ }),
  ).toBeVisible();

  // Sign in again with the new password: no more forced change.
  await switchUser(page, email, "A-fresh-password-1");
  await expect(page).toHaveURL("/dashboard");
});
