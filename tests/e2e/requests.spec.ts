import { randomUUID } from "node:crypto";

import { PrismaClient } from "@prisma/client";
import { expect, test, type Page } from "@playwright/test";

import { createProduct } from "@/server/services/products";
import { receiveStock } from "@/server/services/stock-in";

import { getTestDatabaseUrl } from "../integration/test-env";

import { e2eUsers, E2E_PASSWORD } from "./fixtures";
import {
  expectNoHorizontalScroll,
  SCREENSHOTS,
  SERVER_ACTION_TIMEOUT,
  signIn,
  switchUser,
} from "./helpers";

/**
 * Customer requests (Task 7.1, UI spec §4.12) at 360px and 1280px: Sales
 * Staff log a free-text request and one for an out-of-stock product from New
 * Sale; an in-stock product offers "record a sale instead"; the Owner sees
 * them grouped on /requests and replies "Not available" to a whole group.
 */

let prisma: PrismaClient;
const created: string[] = [];

test.beforeAll(() => {
  prisma = new PrismaClient({ datasourceUrl: getTestDatabaseUrl() });
});

test.afterAll(async () => {
  await prisma.product.updateMany({ where: { id: { in: created } }, data: { isArchived: true } });
  await prisma.$disconnect();
});

async function makeProduct(name: string, stock: number) {
  const owner = await prisma.user.findUniqueOrThrow({ where: { email: e2eUsers.role("OWNER") } });
  return prisma.$transaction(async (tx) => {
    const p = await createProduct(tx, {
      name,
      sellingPrice: 5_000,
      costPrice: 2_500,
      createdById: owner.id,
    });
    if (stock > 0) {
      await receiveStock(tx, {
        items: [{ productId: p.id, quantity: stock, unitCost: p.costPrice }],
        updateCostPrice: false,
        receivedById: owner.id,
      });
    }
    created.push(p.id);
    return p;
  });
}

async function openLogDialog(page: Page) {
  await page.getByRole("button", { name: "Customer asked for something we don't have?" }).click();
  const dialog = page.getByRole("dialog", { name: "Log a customer request" });
  await expect(dialog).toBeVisible();
  return dialog;
}

const itemBox = (page: Page) =>
  page.getByRole("combobox", { name: "What did the customer ask for?" });

test("Sales Staff log requests; the Owner sees them grouped and replies to a group", async ({
  page,
}, testInfo) => {
  test.setTimeout(120_000);
  const project = testInfo.project.name;
  const tag = randomUUID().slice(0, 6);
  const dryer = await makeProduct(`Hair dryer ${tag}`, 0);
  const iron = await makeProduct(`Steam iron ${tag}`, 3);

  await signIn(page, e2eUsers.role("SALES"), E2E_PASSWORD);
  await page.goto("/sales/new");
  const mine = page.getByTestId("my-requests-today");

  // 1. Free text, with spaces around it.
  let dialog = await openLogDialog(page);
  await itemBox(page).fill(`  Solar fan ${tag} `);
  await expect(dialog.getByTestId("request-free-text")).toContainText(`Solar fan ${tag}`);
  // Nothing in the dialog is wider than the dialog (a long typed name used to widen it).
  const overflow = await dialog.evaluate((el) => el.scrollWidth - el.clientWidth);
  expect(overflow).toBeLessThanOrEqual(0);
  await dialog.getByLabel("Quantity wanted").fill("2");
  await dialog.getByLabel("Note").fill("Rechargeable");
  await page.screenshot({ path: `${SCREENSHOTS}/request-dialog-${project}.png` });
  await dialog.getByRole("button", { name: "Save request" }).click();
  await expect(dialog).toBeHidden({ timeout: SERVER_ACTION_TIMEOUT });
  await expect(
    mine.getByTestId("my-request").filter({ hasText: `Solar fan ${tag}` }),
  ).toBeVisible();

  // 2. The same item typed differently.
  dialog = await openLogDialog(page);
  await itemBox(page).fill(`solar FAN ${tag}`);
  await dialog.getByRole("button", { name: "Save request" }).click();
  await expect(dialog).toBeHidden({ timeout: SERVER_ACTION_TIMEOUT });

  // 3. An out-of-stock product from the catalogue.
  dialog = await openLogDialog(page);
  await itemBox(page).fill(`Hair dryer ${tag}`);
  await dialog.getByTestId("request-product-option").filter({ hasText: dryer.name }).click();
  await expect(dialog.getByTestId("request-chosen")).toContainText("Out of stock");
  await expect(dialog.getByTestId("request-in-stock")).toHaveCount(0);
  await dialog.getByRole("button", { name: "Save request" }).click();
  await expect(dialog).toBeHidden({ timeout: SERVER_ACTION_TIMEOUT });
  await expect(mine.getByTestId("my-request").filter({ hasText: dryer.name })).toContainText(
    "In catalogue",
  );

  // 4. An in-stock product: record a sale instead (nothing is logged).
  dialog = await openLogDialog(page);
  await itemBox(page).fill(`Steam iron ${tag}`);
  await dialog.getByTestId("request-product-option").filter({ hasText: iron.name }).click();
  await expect(dialog.getByTestId("request-in-stock")).toContainText(
    "This item is in stock (3) — record a sale instead?",
  );
  await dialog.getByRole("button", { name: "Add to sale" }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByTestId("cart-line").filter({ hasText: iron.name })).toBeVisible();
  expect(await prisma.customerRequest.count({ where: { productId: iron.id } })).toBe(0);
  await expectNoHorizontalScroll(page);

  const stored = await prisma.customerRequest.findMany({
    where: { OR: [{ itemName: { contains: tag } }, { productId: dryer.id }] },
    orderBy: { requestedAt: "asc" },
  });
  expect(stored.map((r) => [r.itemName, r.productId, r.quantityWanted])).toEqual([
    [`Solar fan ${tag}`, null, 2],
    [`solar FAN ${tag}`, null, null],
    [dryer.name, dryer.id, null],
  ]);

  // Sales Staff: /requests has the button and their own requests, not the list.
  await page.goto("/requests");
  await expect(page.getByRole("button", { name: "Log a request" })).toBeVisible();
  await expect(page.getByTestId("my-requests-today")).toContainText(dryer.name);
  await expect(page.getByTestId("request-group")).toHaveCount(0);

  // ---- Owner: grouped list ----
  await switchUser(page, e2eUsers.role("OWNER"), E2E_PASSWORD);
  await page.goto("/requests");
  const fan = page.getByTestId("request-group").filter({ hasText: `FAN ${tag}` });
  await expect(fan).toHaveCount(1);
  await expect(fan.getByTestId("group-times")).toHaveText("2");
  await expect(fan.getByTestId("group-quantity")).toHaveText("2");
  await expect(fan).toContainText("Not in catalogue");
  await expect(fan.getByTestId("group-status")).toHaveText("Pending");

  const dryerGroup = page.getByTestId("request-group").filter({ hasText: dryer.name });
  await expect(dryerGroup.getByTestId("group-times")).toHaveText("1");
  await expect(dryerGroup).toContainText("In catalogue");
  await expect(dryerGroup).toContainText("Out of stock");

  // Expand to see the individual requests.
  await fan.getByText("Show 2 requests").click();
  await expect(fan.getByTestId("request-row")).toHaveCount(2);
  await expect(fan.getByTestId("request-row").first()).toContainText("logged by Sam Sales");
  await expectNoHorizontalScroll(page);
  await page.screenshot({ path: `${SCREENSHOTS}/requests-${project}.png`, fullPage: true });

  // Reply to the whole group: Not available.
  await fan
    .getByRole("button", { name: `Reply to all open requests for Solar fan ${tag}` })
    .click();
  const reply = page.getByRole("dialog", { name: "Reply" });
  await reply.getByRole("radio", { name: "Not available" }).check();
  await reply.getByLabel("Message *").fill("Our supplier has none");
  await reply.getByRole("button", { name: "Send reply" }).click();
  await expect(reply).toBeHidden({ timeout: SERVER_ACTION_TIMEOUT });
  await expect(fan.getByTestId("group-status")).toHaveText("Not available");
  await expect(fan.getByTestId("request-reply").first()).toContainText("Our supplier has none");
  expect(
    await prisma.auditLog.count({
      where: {
        entityType: "CustomerRequest",
        action: "UPDATE",
        entityId: { in: stored.slice(0, 2).map((r) => r.id) },
      },
    }),
  ).toBe(2);

  // Only open requests, not in the catalogue: the fan group is gone, the dryer isn't there.
  await page.goto("/requests?status=OPEN&catalogue=out");
  await expect(page.getByTestId("request-group").filter({ hasText: `FAN ${tag}` })).toHaveCount(0);
  await expect(page.getByTestId("request-group").filter({ hasText: dryer.name })).toHaveCount(0);

  // The product page's Requests tab shows the dryer's request.
  await page.goto(`/products/${dryer.id}?tab=requests`);
  const tabRows = page
    .getByTestId(project === "mobile-360" ? "request-card" : "request-row")
    .filter({ visible: true });
  await expect(tabRows).toHaveCount(1);
  await expect(tabRows).toContainText("Sam Sales");
});
