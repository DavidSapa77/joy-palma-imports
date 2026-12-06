import { expect, test, type Page } from "@playwright/test";

import { e2eProducts, e2eUsers, E2E_PASSWORD } from "./fixtures";
import { expectNoHorizontalScroll, SCREENSHOTS, signIn } from "./helpers";

/**
 * Top-bar search (Activity 9, UI spec §4.2) at 360px (full-screen search
 * behind a button) and 1280px (box with a dropdown): find a product and open
 * it, archived products marked for the Owner and hidden from Sales Staff,
 * "Add to sale", and the Ctrl+K / "/" / Esc keys.
 */

const isMobile = (projectName: string) => projectName === "mobile-360";
const { riceCooker, blender, kettle, radio } = e2eProducts;

const searchBox = (page: Page) => page.getByRole("combobox", { name: "Quick search" });
const productResult = (page: Page, name: string) =>
  page.getByTestId("search-product").filter({ hasText: name });

/** Opens the search (button on phones, the box itself on desktop) and types. */
async function search(page: Page, project: string, text: string) {
  if (isMobile(project)) {
    if (!(await searchBox(page).isVisible())) {
      await page.getByRole("button", { name: "Open search" }).click();
    }
  } else {
    await searchBox(page).click();
  }
  await searchBox(page).fill(text);
}

test("Owner: find a product by name, open it; archived marked; no match message", async ({
  page,
}, testInfo) => {
  test.setTimeout(60_000);
  const project = testInfo.project.name;
  await signIn(page, e2eUsers.role("OWNER"), E2E_PASSWORD);
  await expect(page).toHaveURL("/dashboard");

  await search(page, project, "RICE coo");
  const rice = productResult(page, riceCooker.name);
  await expect(rice).toBeVisible();
  await expect(rice.getByTestId("stock-badge")).toHaveAttribute("data-status", "IN_STOCK");
  await expect(rice).toContainText("₵450.00");
  await expect(rice).toContainText(/JPI-\d{5}/);
  // The Owner sells too, so "Add to sale" is there.
  await expect(rice.getByRole("button", { name: `Add ${riceCooker.name} to sale` })).toBeVisible();
  if (isMobile(project)) await expectNoHorizontalScroll(page);
  await page.screenshot({ path: `${SCREENSHOTS}/search-${project}.png` });

  // Archived products are shown to the Owner, clearly marked, without "Add to sale".
  await searchBox(page).fill(radio.name);
  const old = productResult(page, radio.name);
  await expect(old.getByText("Archived", { exact: true })).toBeVisible();
  await expect(old.getByRole("button", { name: /to sale/ })).toHaveCount(0);

  await searchBox(page).fill("zzq nothing here");
  await expect(page.getByText("No products match “zzq nothing here”")).toBeVisible();

  // Open: Enter on the highlighted (first) result.
  await searchBox(page).fill("rice coo");
  await expect(productResult(page, riceCooker.name)).toBeVisible();
  await searchBox(page).press("Enter");
  await expect(page).toHaveURL(/\/products\/[^/]+$/);
  await expect(page.getByRole("heading", { name: riceCooker.name })).toBeVisible();
});

test("Sales Staff: Add to sale opens New Sale with the product; archived hidden; out of stock can't be added", async ({
  page,
}, testInfo) => {
  test.setTimeout(60_000);
  const project = testInfo.project.name;
  await signIn(page, e2eUsers.role("SALES"), E2E_PASSWORD);
  await expect(page).not.toHaveURL(/\/login/);

  await search(page, project, radio.name);
  await expect(page.getByText(`No products match “${radio.name}”`)).toBeVisible();

  await searchBox(page).fill(kettle.name);
  await expect(
    productResult(page, kettle.name).getByRole("button", { name: `Add ${kettle.name} to sale` }),
  ).toBeDisabled();

  await searchBox(page).fill("rice coo");
  await productResult(page, riceCooker.name)
    .getByRole("button", { name: `Add ${riceCooker.name} to sale` })
    .click();
  await expect(page).toHaveURL(/\/sales\/new\?add=/);
  const lines = page.getByTestId("cart-line");
  await expect(lines).toHaveCount(1);
  await expect(lines.first()).toContainText(riceCooker.name);

  // Already on New Sale: added to the cart on screen, the first line stays.
  await search(page, project, blender.name);
  await productResult(page, blender.name)
    .getByRole("button", { name: `Add ${blender.name} to sale` })
    .click();
  await expect(lines).toHaveCount(2);
  await expect(page.getByTestId("cart-line").filter({ hasText: blender.name })).toBeVisible();
  if (isMobile(project)) await expectNoHorizontalScroll(page);
});

test("Ctrl+K and / open the search; Esc closes it", async ({ page }, testInfo) => {
  const project = testInfo.project.name;
  await signIn(page, e2eUsers.role("VIEWER"), E2E_PASSWORD);
  await expect(page).not.toHaveURL(/\/login/);
  await page.goto("/products");
  await expect(page.getByRole("heading", { level: 1, name: "Products" })).toBeVisible();

  await page.keyboard.press("Control+k");
  await expect(searchBox(page)).toBeFocused();
  await page.keyboard.type("blend");
  await expect(productResult(page, blender.name)).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(productResult(page, blender.name)).toHaveCount(0);
  if (isMobile(project)) await expect(searchBox(page)).toHaveCount(0);
  else await expect(searchBox(page)).not.toBeFocused();

  await page.locator("body").press("/");
  await expect(searchBox(page)).toBeFocused();
  await page.keyboard.press("Escape");
});
