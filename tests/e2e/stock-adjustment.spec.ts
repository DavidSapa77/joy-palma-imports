import { expect, test, type Locator, type Page } from "@playwright/test";

import { e2eUsers, E2E_PASSWORD } from "./fixtures";
import { expectNoHorizontalScroll, SCREENSHOTS, SIGNED_IN_TIMEOUT, signIn } from "./helpers";

/**
 * Stock adjustments and the movement ledger (UI spec §4.11, Task 5.2) at
 * 360px and 1280px. The product is created and stocked in the test, and
 * archived at the end, so the products list tests are unaffected.
 */

const isMobile = (projectName: string) => projectName === "mobile-360";
const entries = (page: Page, project: string, testId: string): Locator =>
  page.getByTestId(isMobile(project) ? `${testId}-card` : `${testId}-row`);

test("Owner records a damaged item: stock drops on the product page and the ledger has a row", async ({
  page,
}, testInfo) => {
  test.setTimeout(90_000);
  const project = testInfo.project.name;
  const name = `E2E ADJ kettle ${project} ${Date.now().toString(36)}`;

  await signIn(page, e2eUsers.role("OWNER"), E2E_PASSWORD);
  await expect(page).toHaveURL("/dashboard", { timeout: SIGNED_IN_TIMEOUT });

  // A product with 10 in stock, through the real screens.
  await page.goto("/products/new");
  await page.getByLabel("Name *").fill(name);
  await page.getByLabel("Selling price *").fill("150");
  await page.getByLabel("Cost price *").fill("90");
  await page.getByRole("button", { name: "Add product" }).click();
  await page
    .getByTestId("receive-stock-prompt")
    .getByRole("link", { name: "Receive stock" })
    .click();
  await page.getByLabel("Quantity, line 1").fill("10");
  await page.getByRole("button", { name: "Save stock-in" }).click();
  await expect(page).toHaveURL(/\/stock\/in\/[^/?]+$/);
  await page.getByRole("link", { name }).click();
  await expect(page.getByTestId("product-title")).toHaveText(name);
  await expect(page.getByTestId("stat-stock-value")).toHaveText("10 in stock");

  // Adjust stock from the product page.
  await page.getByRole("button", { name: `Actions for ${name}` }).click();
  await page.getByRole("menuitem", { name: "Adjust stock" }).click();
  const dialog = page.getByRole("dialog", { name: "Adjust stock" });
  await expect(dialog.getByLabel("Current stock")).toHaveValue("10 × piece");
  await expect(dialog.getByRole("radio", { name: "Remove" })).toBeChecked();

  // Live preview, below-zero refusal, "Other" needs a note.
  const quantity = dialog.getByLabel("Quantity to remove *");
  const preview = dialog.getByTestId("adjust-preview");
  await quantity.fill("11");
  await expect(preview).toHaveText("Can't remove 11: only 10 in stock");
  await expect(dialog.getByRole("button", { name: "Save adjustment" })).toBeDisabled();
  await dialog.getByText("Set counted quantity").click();
  await dialog.getByLabel("Counted quantity *").fill("7");
  await expect(preview).toHaveText("New stock will be: 7 (−3)");
  await dialog.getByText("Remove", { exact: true }).click();
  await quantity.fill("2");
  await expect(preview).toHaveText("New stock will be: 8 (−2)");
  await dialog.getByRole("combobox", { name: "Reason *" }).click();
  await page.getByRole("option", { name: "Other" }).click();
  await dialog.getByRole("button", { name: "Save adjustment" }).click();
  await expect(dialog.getByText('Add a note when the reason is "Other"')).toBeVisible();
  await dialog.getByRole("combobox", { name: "Reason *" }).click();
  await page.getByRole("option", { name: "Damaged" }).click();
  await dialog.getByLabel("Note").fill("Cracked lid");

  if (isMobile(project)) {
    for (const control of [
      dialog.getByText("Remove", { exact: true }),
      dialog.getByText("Set counted quantity"),
      quantity,
      dialog.getByRole("combobox", { name: "Reason *" }),
      dialog.getByRole("button", { name: "Save adjustment" }),
    ]) {
      expect((await control.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    }
  }
  await expectNoHorizontalScroll(page);
  await page.screenshot({ path: `${SCREENSHOTS}/adjust-dialog-${project}.png` });
  await dialog.getByRole("button", { name: "Save adjustment" }).click();
  // Confirm first (AlertDialog): "Go back" keeps the form, "Adjust stock" saves.
  const confirm = page.getByRole("alertdialog");
  await expect(confirm.getByTestId("adjust-confirm-text")).toContainText(
    "Stock goes from 10 to 8 (−2), reason: damaged",
  );
  await confirm.getByRole("button", { name: "Go back" }).click();
  await expect(confirm).toBeHidden();
  await expect(dialog.getByLabel("Note")).toHaveValue("Cracked lid");
  await dialog.getByRole("button", { name: "Save adjustment" }).click();
  await confirm.getByRole("button", { name: "Adjust stock" }).click();
  await expect(page.getByText(`Stock adjusted: ${name} 10 → 8 (−2)`)).toBeVisible();
  await expect(dialog).toBeHidden();
  await expect(page.getByTestId("stat-stock-value")).toHaveText("8 in stock");

  // The movement ledger: newest first, with the balance and a link to the adjustment.
  await page.goto(`/stock/movements?q=${encodeURIComponent(name)}`);
  const moves = entries(page, project, "ledger");
  await expect(moves).toHaveCount(2);
  await expect(moves.first()).toContainText("Adjustment");
  await expect(moves.first()).toContainText("−2");
  await expect(moves.first()).toContainText("8");
  await expect(moves.first()).toContainText("Olu Owner");
  await expect(moves.nth(1)).toContainText("Stock-in");
  await expect(moves.nth(1)).toContainText("+10");
  await expectNoHorizontalScroll(page);
  await page.screenshot({ path: `${SCREENSHOTS}/movements-${project}.png`, fullPage: true });

  // Its reference opens the adjustment in the adjustments list.
  await moves.first().getByRole("link", { name: "Damaged" }).click();
  await expect(page).toHaveURL(/\/stock\/adjustments\?id=/);
  const adjustments = entries(page, project, "adjustment");
  await expect(adjustments).toHaveCount(1);
  await expect(adjustments).toContainText(name);
  await expect(adjustments).toContainText("Cracked lid");
  await expectNoHorizontalScroll(page);
  await page.screenshot({ path: `${SCREENSHOTS}/adjustments-${project}.png`, fullPage: true });

  // Clean up: archive the product.
  await adjustments.getByRole("link", { name }).click();
  await page.getByRole("button", { name: `Actions for ${name}` }).click();
  await page.getByRole("menuitem", { name: "Archive" }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Archive" }).click();
  await expect(page.getByText(`${name} archived`)).toBeVisible();
});

test("Viewer sees the stock history read-only", async ({ page }) => {
  await signIn(page, e2eUsers.role("VIEWER"), E2E_PASSWORD);
  await expect(page).toHaveURL("/dashboard", { timeout: SIGNED_IN_TIMEOUT });
  await page.goto("/stock/adjustments");
  await expect(page.getByRole("heading", { name: "Stock adjustments" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Adjust stock" })).toHaveCount(0);
  await page.goto("/stock/movements");
  await expect(page.getByRole("heading", { name: "Movement history" })).toBeVisible();
  await expect(page.getByTestId("ledger-count")).toContainText("newest first");
  expect((await page.goto("/stock/adjustments/new"))?.status()).toBe(403);
});
