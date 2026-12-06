import { expect, test, type Page } from "@playwright/test";

import { e2eUsers, E2E_PASSWORD, ROLE_USER_NAMES } from "./fixtures";

const ROLE_OWNER_NAME = ROLE_USER_NAMES.OWNER;
import {
  expectNoHorizontalScroll,
  SERVER_ACTION_TIMEOUT,
  SCREENSHOTS,
  SIGNED_IN_TIMEOUT,
  signIn,
  switchUser,
} from "./helpers";

const SALES_NAV = ["Dashboard", "New Sale", "Sales", "Products", "Requests"];

const isMobile = (projectName: string) => projectName === "mobile-360";

/** The visible table row (desktop) or card (phone) for a user. */
function userEntry(page: Page, projectName: string, email: string) {
  const testId = isMobile(projectName) ? "user-card" : "user-row";
  return page.locator(`[data-testid="${testId}"][data-email="${email}"]`);
}

test("Owner adds a Sales user with a password they hand over; no forced change", async ({
  page,
  context,
}, testInfo) => {
  test.setTimeout(90_000); // four sign-ins, user creation and full-page screenshots
  const project = testInfo.project.name;
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  // Unique per run, so the test can be repeated (--repeat-each, retries) on the same database.
  const runId = Date.now().toString(36);
  const name = `Ama Newhire ${project} ${runId}`;
  const email = `e2e-hire-${project}-${runId}@test.local`;

  // --- Owner adds the user --------------------------------------------------
  await signIn(page, e2eUsers.role("OWNER"), E2E_PASSWORD);
  await expect(page).toHaveURL("/dashboard", { timeout: SIGNED_IN_TIMEOUT });
  await page.goto("/admin/users");
  await expect(page.getByRole("heading", { level: 1, name: "Users" })).toBeVisible();
  await expect(userEntry(page, project, e2eUsers.role("OWNER"))).toContainText("(you)");
  await expectNoHorizontalScroll(page);
  await page.screenshot({ path: `${SCREENSHOTS}/users-${project}.png`, fullPage: true });

  await page.getByRole("button", { name: "Add user" }).click();
  const form = page.getByRole("dialog", { name: "Add user" });
  await form.getByLabel("Name").fill(name);
  // The login email is suggested from the first name, and stays editable.
  await expect(form.getByLabel("Email")).toHaveValue("ama.joypalmaimports@gmail.com");
  await form.getByRole("combobox", { name: "Role" }).click();
  await page.getByRole("option", { name: "Sales Staff" }).click();
  await form.getByLabel("Email").fill(`  ${email.toUpperCase()}  `);
  await form.getByLabel("Name").fill(`${name} `); // editing the name no longer changes it
  await expect(form.getByLabel("Email")).toHaveValue(email.toUpperCase());

  // Phone and password are checked; nothing typed is lost.
  await form.getByLabel(/Phone/).fill("12345");
  const password = form.getByLabel("Password", { exact: true });
  await password.fill("short");
  await form.getByRole("button", { name: "Add user" }).click();
  await expect(form.getByText(/Enter a Ghana number/)).toBeVisible({
    timeout: SERVER_ACTION_TIMEOUT,
  });
  await expect(form.getByText("Use at least 10 characters")).toBeVisible();
  await expect(form.getByLabel("Name")).toHaveValue(`${name} `);
  await form.getByLabel(/Phone/).fill("024 123 4567");
  await form.getByRole("button", { name: "Generate" }).click();
  const generated = await password.inputValue();
  expect(generated).toMatch(/^[A-Za-z0-9]{4}-[A-Za-z0-9]{4}-[A-Za-z0-9]{4}$/);
  await expectNoHorizontalScroll(page);
  await page.screenshot({ path: `${SCREENSHOTS}/users-add-${project}.png` });
  await form.getByRole("button", { name: "Add user" }).click();

  // Sign-in details to hand over, shown once.
  const shown = page.getByRole("dialog", { name: "User added" });
  await expect(shown).toBeVisible({ timeout: SERVER_ACTION_TIMEOUT });
  await expect(shown).toContainText("You won't see this password again.");
  await expect(shown.getByTestId("handover-email")).toHaveText(email);
  await expect(shown.getByTestId("handover-password")).toHaveText(generated);
  await shown.getByRole("button", { name: "Copy details" }).click();
  await expect(shown.getByRole("button", { name: "Copied", exact: true })).toBeVisible();
  // Windows clipboards turn "\n" into "\r\n".
  const copied = await page.evaluate(() => navigator.clipboard.readText());
  expect(copied.replace(/\r\n/g, "\n")).toBe(`Email: ${email}\nPassword: ${generated}`);
  await page.keyboard.press("Escape"); // can't be dismissed by accident
  await expect(shown).toBeVisible();
  await expectNoHorizontalScroll(page);
  await page.screenshot({ path: `${SCREENSHOTS}/users-handover-${project}.png` });
  await shown.getByRole("button", { name: /I've copied it/ }).click();
  await expect(shown).toBeHidden();

  const entry = userEntry(page, project, email);
  await expect(entry).toContainText(name);
  await expect(entry).toContainText("024 123 4567");
  await expect(entry.getByTestId("user-role")).toHaveText("Sales Staff");
  await expect(entry.getByTestId("user-status")).toHaveText("Active");

  // Same email again (different case) is refused with a friendly message.
  await page.getByRole("button", { name: "Add user" }).click();
  await form.getByLabel("Name").fill("Duplicate");
  await form.getByLabel("Email").fill(email.toUpperCase());
  await form.getByLabel("Password", { exact: true }).fill("Duplicate-Pass-1");
  await form.getByRole("button", { name: "Add user" }).click();
  await expect(form.getByText(/already exists/)).toBeVisible();
  await form.getByRole("button", { name: "Cancel" }).click();

  // --- New user signs in straight to the app and sees the Sales menu --------
  await switchUser(page, email, generated);
  await expect(page).toHaveURL("/dashboard", { timeout: SIGNED_IN_TIMEOUT });
  await page.goto("/set-password"); // not for staff
  await expect(page).toHaveURL("/account");
  // Account details only: plain text, no password change for staff.
  const details = page.getByTestId("account-details");
  await expect(details).toContainText(name);
  await expect(details).toContainText(email);
  await expect(details).toContainText("024 123 4567");
  await expect(details).toContainText("Sales Staff");
  await expect(page.getByRole("heading", { name: "Change password" })).toHaveCount(0);
  await expect(page.locator('input[type="password"]')).toHaveCount(0);
  await expectNoHorizontalScroll(page);
  await page.screenshot({ path: `${SCREENSHOTS}/account-staff-${project}.png`, fullPage: true });

  if (isMobile(project)) {
    await page
      .getByRole("navigation", { name: "Bottom navigation" })
      .getByRole("button", { name: "Menu" })
      .click();
    await expect(page.getByRole("navigation", { name: "Menu" }).getByRole("link")).toHaveText(
      SALES_NAV,
    );
    await page.keyboard.press("Escape");
  } else {
    await expect(page.getByRole("navigation", { name: "Main" }).getByRole("link")).toHaveText(
      SALES_NAV,
    );
  }
  expect((await page.goto("/admin/users"))?.status()).toBe(403);
  await page.goto("/dashboard");
  // --- Owner deactivates them; they can no longer sign in --------------------
  await switchUser(page, e2eUsers.role("OWNER"), E2E_PASSWORD);
  await expect(page).toHaveURL("/dashboard", { timeout: SIGNED_IN_TIMEOUT });
  await page.goto("/admin/users");
  await expect(entry.getByTestId("user-status")).toHaveText("Active");
  await page.getByRole("button", { name: `Actions for ${name}` }).click();
  await page.getByRole("menuitem", { name: "Deactivate" }).click();
  const confirm = page.getByRole("alertdialog", { name: "Deactivate user?" });
  await expect(confirm).toBeVisible();
  await page.screenshot({ path: `${SCREENSHOTS}/users-deactivate-${project}.png` });
  await confirm.getByRole("button", { name: "Deactivate" }).click();
  await expect(confirm).toBeHidden();
  await expect(entry.getByTestId("user-status")).toHaveText("Deactivated");
  await switchUser(page, email, generated);
  await expect(page.locator('[data-slot="form-alert"]')).toContainText("deactivated");
});

test("Owner resets a password: types or generates it, sessions end, no forced change", async ({
  page,
  browser,
}, testInfo) => {
  test.setTimeout(60_000);
  const project = testInfo.project.name;
  const runId = Date.now().toString(36);
  const name = `Kojo Reset ${project} ${runId}`;
  const email = `e2e-reset-${project}-${runId}@test.local`;

  await signIn(page, e2eUsers.role("OWNER"), E2E_PASSWORD);
  await expect(page).toHaveURL("/dashboard", { timeout: SIGNED_IN_TIMEOUT });
  await page.goto("/admin/users");
  await page.getByRole("button", { name: "Add user" }).click();
  const form = page.getByRole("dialog", { name: "Add user" });
  await form.getByLabel("Name").fill(name);
  await form.getByLabel("Email").fill(email);
  await form.getByLabel("Password", { exact: true }).fill("First-Password-1");
  await form.getByRole("button", { name: "Add user" }).click();
  const added = page.getByRole("dialog", { name: "User added" });
  await expect(added.getByTestId("handover-password")).toHaveText("First-Password-1", {
    timeout: SERVER_ACTION_TIMEOUT,
  });
  await added.getByRole("button", { name: /I've copied it/ }).click();

  // The user is signed in on their own phone.
  const phone = await browser.newContext({ viewport: { width: 360, height: 740 } });
  const staff = await phone.newPage();
  await signIn(staff, email, "First-Password-1");
  await expect(staff).toHaveURL("/dashboard", { timeout: SIGNED_IN_TIMEOUT });

  // Owner resets it: too short is refused, then a typed password is saved.
  await page.getByRole("button", { name: `Actions for ${name}` }).click();
  await page.getByRole("menuitem", { name: "Reset password" }).click();
  const reset = page.getByRole("dialog", { name: "Reset password" });
  const field = reset.getByLabel("New password");
  await field.fill("short");
  await reset.getByRole("button", { name: "Reset password" }).click();
  await expect(reset.getByText("Use at least 10 characters")).toBeVisible({
    timeout: SERVER_ACTION_TIMEOUT,
  });
  await reset.getByRole("button", { name: "Generate" }).click();
  await expect(field).toHaveValue(/^[A-Za-z0-9]{4}-[A-Za-z0-9]{4}-[A-Za-z0-9]{4}$/);
  await field.fill("Second-Password-2");
  await expectNoHorizontalScroll(page);
  await page.screenshot({ path: `${SCREENSHOTS}/users-reset-${project}.png` });
  await reset.getByRole("button", { name: "Reset password" }).click();
  const shown = page.getByRole("dialog", { name: "Password reset" });
  await expect(shown.getByTestId("handover-password")).toHaveText("Second-Password-2", {
    timeout: SERVER_ACTION_TIMEOUT,
  });
  await expect(shown).toContainText("signed out within a minute");
  await shown.getByRole("button", { name: /I've copied it/ }).click();

  // Their open session ends at its next re-check (a few seconds in E2E).
  await expect(async () => {
    await staff.goto("/sales");
    await expect(staff).toHaveURL(/\/login/, { timeout: 1_000 });
  }).toPass({ timeout: 20_000 });

  // The old password no longer works; the new one goes straight to the app.
  await signIn(staff, email, "First-Password-1");
  await expect(staff.locator('[data-slot="form-alert"]')).toBeVisible();
  await signIn(staff, email, "Second-Password-2");
  await expect(staff).toHaveURL("/dashboard", { timeout: SIGNED_IN_TIMEOUT });
  await phone.close();
});

test("Owner shows a staff password after re-entering her own; it hides again", async ({
  page,
  context,
}, testInfo) => {
  test.setTimeout(60_000);
  const project = testInfo.project.name;
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  const runId = Date.now().toString(36);
  const name = `Yaa Shown ${project} ${runId}`;
  const email = `e2e-shown-${project}-${runId}@test.local`;
  const secret = `Shown-${runId}-Pass`;

  await signIn(page, e2eUsers.role("OWNER"), E2E_PASSWORD);
  await expect(page).toHaveURL("/dashboard", { timeout: SIGNED_IN_TIMEOUT });
  await page.goto("/admin/users");
  await page.getByRole("button", { name: "Add user" }).click();
  const form = page.getByRole("dialog", { name: "Add user" });
  await form.getByLabel("Name").fill(name);
  await form.getByLabel("Email").fill(email);
  await form.getByLabel("Password", { exact: true }).fill(secret);
  await form.getByRole("button", { name: "Add user" }).click();
  const added = page.getByRole("dialog", { name: "User added" });
  await expect(added).toBeVisible({ timeout: SERVER_ACTION_TIMEOUT });
  await added.getByRole("button", { name: /I've copied it/ }).click();

  // The page (HTML + RSC payload) never carries the password or its encrypted copy.
  const html = await (await page.request.get("/admin/users")).text();
  expect(html).not.toContain(secret);
  expect(html).not.toMatch(/v1\.[\w-]{16}\.[\w-]{22}\./);

  // Accounts from before Activity 7b: nothing stored yet.
  await page.getByRole("button", { name: "Actions for Esi Active" }).click();
  await page.getByRole("menuitem", { name: "Show password" }).click();
  const dialog = page.getByRole("dialog", { name: "Show password" });
  await expect(dialog.getByTestId("show-password-unavailable")).toHaveText(
    "Password not stored — reset it once to make it viewable.",
  );
  await dialog.getByRole("button", { name: "OK" }).click();

  // Owners have no Show password at all.
  await page.getByRole("button", { name: `Actions for ${ROLE_OWNER_NAME}` }).click();
  await expect(page.getByRole("menuitem", { name: "Show password" })).toHaveCount(0);
  await page.keyboard.press("Escape");

  // Wrong Owner password, then the right one.
  await page.getByRole("button", { name: `Actions for ${name}` }).click();
  await page.getByRole("menuitem", { name: "Show password" }).click();
  await dialog.getByLabel("Your password").fill("not-my-password");
  await dialog.getByRole("button", { name: "Show their password" }).click();
  await expect(dialog.getByText("That isn't your password")).toBeVisible({
    timeout: SERVER_ACTION_TIMEOUT,
  });
  await expect(dialog.getByTestId("shown-password")).toHaveCount(0);
  await page.clock.install();
  await dialog.getByLabel("Your password").fill(E2E_PASSWORD);
  await dialog.getByRole("button", { name: "Show their password" }).click();
  await expect(dialog.getByTestId("shown-password")).toHaveText(secret, {
    timeout: SERVER_ACTION_TIMEOUT,
  });
  await expect(dialog).toContainText("Hides in");
  await dialog.getByRole("button", { name: "Copy password" }).click();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(secret);
  await expectNoHorizontalScroll(page);
  await page.screenshot({ path: `${SCREENSHOTS}/users-show-password-${project}.png` });

  // Hides by itself after 60 seconds.
  await page.clock.runFor(61_000);
  await expect(dialog).toBeHidden();
  await expect(page.getByText(secret)).toHaveCount(0);

  // The view is in the audit log, without the password.
  await page.goto("/admin/audit?action=PASSWORD_VIEW");
  await expect(page.locator("main")).toContainText(`Viewed the password of ${name}`);
  await expect(page.locator("main")).not.toContainText(secret);
});
