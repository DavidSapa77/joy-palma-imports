import { expect, test, type Page } from "@playwright/test";

import { e2eUsers, E2E_PASSWORD } from "./fixtures";
import { expectNoHorizontalScroll, SCREENSHOTS, SERVER_ACTION_TIMEOUT, signIn } from "./helpers";

const isMobile = (projectName: string) => projectName === "mobile-360";

/** The business name as shown in the shell: sidebar on desktop, drawer header on phones. */
async function expectShellBusinessName(page: Page, projectName: string, name: string) {
  if (isMobile(projectName)) {
    await page
      .getByRole("navigation", { name: "Bottom navigation" })
      .getByRole("button", { name: "Menu" })
      .click();
    await expect(page.getByRole("dialog").getByText(name, { exact: true })).toBeVisible();
    await page.keyboard.press("Escape");
  } else {
    const sidebar = page
      .locator("aside")
      .filter({ has: page.getByRole("navigation", { name: "Main" }) });
    await expect(sidebar.getByText(name, { exact: true })).toBeVisible();
  }
}

test("Owner changes the business name and sees it in the shell", async ({ page }, testInfo) => {
  const project = testInfo.project.name;
  const newName = `Joy Palma Test ${project} ${Date.now() % 100000}`;

  await signIn(page, e2eUsers.role("OWNER"), E2E_PASSWORD);
  await expect(page).toHaveURL("/dashboard");
  await page.goto("/admin/settings");
  await expect(page.getByRole("heading", { level: 1, name: "Settings" })).toBeVisible();
  const nameField = page.getByLabel("Business name");
  const original = await nameField.inputValue();
  const originalPhone = await page.getByLabel("Phone").inputValue();

  // Currency: fixed plain text, not a field — nothing to type in or focus.
  await expect(page.getByTestId("settings-currency-value")).toHaveText("Ghana cedi (GHS, ₵)");
  await expect(page.getByRole("textbox", { name: /currency/i })).toHaveCount(0);
  await expect(page.locator('input[name^="currency"]')).toHaveCount(0);
  try {
    // Live receipt preview follows the form.
    const preview = page.getByTestId("receipt-preview");
    await nameField.fill(newName);
    await expect(preview.getByTestId("receipt-business-name")).toHaveText(newName);
    await expect(preview.getByTestId("receipt-total")).toHaveText("₵950.00");
    await page.getByLabel("Footer text").fill("Thank you — come again!");
    await expect(preview).toContainText("Thank you — come again!");
    await expectNoHorizontalScroll(page);
    await page.screenshot({ path: `${SCREENSHOTS}/settings-${project}.png`, fullPage: true });

    // Validation keeps what was typed.
    await page.getByLabel("Phone").fill("call me");
    await page.getByRole("button", { name: "Save settings" }).click();
    // Checked on the server: wait for the save to answer.
    await expect(page.getByText("Enter a phone number like +233 24 123 4567")).toBeVisible({
      timeout: SERVER_ACTION_TIMEOUT,
    });
    await expect(nameField).toHaveValue(newName);
    await page.getByLabel("Phone").fill(originalPhone);

    // A tampered form that sends another currency: saved without it.
    const settingsForm = page.locator("form", {
      has: page.getByRole("button", { name: "Save settings" }),
    });
    await settingsForm.evaluate((form) => {
      for (const [name, value] of Object.entries({ currencyCode: "USD", currencySymbol: "$" })) {
        const input = document.createElement("input");
        input.type = "hidden";
        input.name = name;
        input.value = value;
        form.append(input);
      }
    });
    await page.getByRole("button", { name: "Save settings" }).click();
    await expect(page.getByText("Settings saved")).toBeVisible({ timeout: SERVER_ACTION_TIMEOUT });
    await expectShellBusinessName(page, project, newName);

    // Still there after a reload and on another page (cache was invalidated); money still in ₵.
    await page.goto("/dashboard");
    await expectShellBusinessName(page, project, newName);
    await page.goto("/admin/settings");
    await expect(page.getByTestId("settings-currency-value")).toHaveText("Ghana cedi (GHS, ₵)");
    await expect(page.getByTestId("receipt-total")).toHaveText("₵950.00");
    await page.goto("/products");
    await expect(page.locator("main")).toContainText("₵");
    await expect(page.locator("main")).not.toContainText("$");
  } finally {
    // Put things back for the other tests, even if a step above failed.
    await page.goto("/admin/settings");
    await page.getByLabel("Business name").fill(original);
    await page.getByLabel("Phone").fill(originalPhone);
    await page.getByLabel("Footer text").fill("");
    await page.getByRole("button", { name: "Save settings" }).click();
    await expect(page.getByText(/Settings saved|No changes to save/)).toBeVisible({
      timeout: SERVER_ACTION_TIMEOUT,
    });
  }
  await expectShellBusinessName(page, project, original);
});

test("Owner manages categories; names are unique ignoring case", async ({ page }, testInfo) => {
  const project = testInfo.project.name;
  const name = `Kitchen ${project} ${Date.now() % 100000}`;

  await signIn(page, e2eUsers.role("OWNER"), E2E_PASSWORD);
  await expect(page).toHaveURL("/dashboard");
  await page.goto("/admin/categories");
  await expect(page.getByRole("heading", { level: 1, name: "Categories" })).toBeVisible();

  await page.getByRole("button", { name: "Add category" }).click();
  const dialog = page.getByRole("dialog", { name: "Add category" });
  await dialog.getByLabel("Name").fill(name);
  await dialog.getByRole("button", { name: "Add category" }).click();
  await expect(dialog).toBeHidden();
  const row = page.locator(`[data-testid="category-row"][data-name="${name}"]`);
  await expect(row).toContainText("0 products");

  await page.getByRole("button", { name: "Add category" }).click();
  await dialog.getByLabel("Name").fill(name.toUpperCase());
  await dialog.getByRole("button", { name: "Add category" }).click();
  await expect(dialog.getByText("A category with this name already exists")).toBeVisible();
  await dialog.getByRole("button", { name: "Cancel" }).click();

  await page.getByRole("button", { name: `Actions for ${name}` }).click();
  await page.getByRole("menuitem", { name: "Archive" }).click();
  const confirm = page.getByRole("alertdialog", { name: "Archive category?" });
  await confirm.getByRole("button", { name: "Archive" }).click();
  await expect(row).toContainText("Archived", { timeout: SERVER_ACTION_TIMEOUT });
  await expectNoHorizontalScroll(page);
  await page.screenshot({ path: `${SCREENSHOTS}/categories-${project}.png`, fullPage: true });

  await page.getByRole("button", { name: `Actions for ${name}` }).click();
  await page.getByRole("menuitem", { name: "Restore" }).click();
  await expect(row).not.toContainText("Archived");
});

test("Manager gets 403 on Categories and Settings", async ({ page }) => {
  await signIn(page, e2eUsers.role("MANAGER"), E2E_PASSWORD);
  await expect(page).toHaveURL("/dashboard");
  for (const path of ["/admin/categories", "/admin/settings"]) {
    const response = await page.goto(path);
    expect(response?.status(), path).toBe(403);
    await expect(page.getByRole("heading", { name: "You don't have access" })).toBeVisible();
  }
});
