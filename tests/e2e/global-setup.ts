import { execSync } from "node:child_process";

import { PrismaClient } from "@prisma/client";

import { hashPassword } from "@/lib/password";
import { changePrices, createProduct } from "@/server/services/products";
import { recordSale, voidSale } from "@/server/services/sales";
import { adjustStock } from "@/server/services/stock";
import { receiveStock } from "@/server/services/stock-in";

import { getTestDatabaseUrl } from "../integration/test-env";
import { resetTestDatabase } from "../support/reset-test-db";

import {
  e2eProducts,
  E2E_BULK_PRODUCT_COUNT,
  e2eUsers,
  E2E_PASSWORD,
  PROJECTS,
  ROLE_USER_NAMES,
} from "./fixtures";

/**
 * Migrates and empties the test database (so runs never pile up data), then
 * creates the e2e users with known state and the products list fixtures.
 */
export default async function globalSetup(): Promise<void> {
  const url = getTestDatabaseUrl();
  execSync("pnpm exec prisma migrate deploy", {
    stdio: ["ignore", "ignore", "inherit"],
    env: { ...process.env, DATABASE_URL: url, DIRECT_URL: url },
  });
  await resetTestDatabase(url);

  const prisma = new PrismaClient({ datasourceUrl: url });
  try {
    // A business time zone where it's around midday now (playwright.config.ts),
    // so nothing recorded "today" becomes yesterday during the run.
    const timeZone = process.env.E2E_TIME_ZONE;
    if (!timeZone) throw new Error("E2E_TIME_ZONE is not set (playwright.config.ts sets it)");
    await prisma.setting.create({ data: { id: 1, timeZone } });
    const passwordHash = await hashPassword(E2E_PASSWORD);
    const users = [
      { email: e2eUsers.active, name: "Esi Active", isActive: true, mustChangePassword: false },
      {
        email: e2eUsers.inactive,
        name: "Ike Inactive",
        isActive: false,
        mustChangePassword: false,
      },
      // The Owner's first production sign-in: the only forced password change left.
      ...PROJECTS.map((p) => ({
        email: e2eUsers.mustChange(p),
        name: "Nana New",
        isActive: true,
        mustChangePassword: true,
        role: "OWNER" as const,
      })),
      // A staff account still flagged from before owner-managed accounts: never forced.
      ...PROJECTS.map((p) => ({
        email: e2eUsers.legacyFlagged(p),
        name: "Efua Legacy",
        isActive: true,
        mustChangePassword: true,
      })),
    ];
    for (const user of users) {
      const data = { role: "SALES" as const, ...user, passwordHash };
      await prisma.user.upsert({ where: { email: user.email }, create: data, update: data });
    }
    for (const role of ["OWNER", "MANAGER", "SALES", "VIEWER"] as const) {
      const email = e2eUsers.role(role);
      const data = {
        email,
        name: ROLE_USER_NAMES[role],
        role,
        passwordHash,
        isActive: true,
        mustChangePassword: false,
      };
      await prisma.user.upsert({ where: { email }, create: data, update: data });
    }
    const userId = async (role: "OWNER" | "SALES") =>
      (await prisma.user.findUniqueOrThrow({ where: { email: e2eUsers.role(role) } })).id;
    await seedProducts(prisma, await userId("OWNER"));
    await seedToaster(prisma, await userId("OWNER"), await userId("SALES"));
  } finally {
    await prisma.$disconnect();
  }
}

/**
 * Products for tests/e2e/products.spec.ts, created through the real services
 * (stock only changes through stock-ins and sales). Enough "bulk" products
 * that the list has a second page.
 */
async function seedProducts(prisma: PrismaClient, ownerId: string): Promise<void> {
  const kitchen = await prisma.category.create({ data: { name: e2eProducts.kitchenCategory } });
  const bulk = await prisma.category.create({ data: { name: e2eProducts.bulkCategory } });

  await prisma.$transaction(
    async (tx) => {
      const create = (name: string, price: number, categoryId: string | null) =>
        createProduct(tx, {
          name,
          sellingPrice: price,
          categoryId,
          createdById: ownerId,
        });
      const { riceCooker, blender, kettle, radio } = e2eProducts;
      const rice = await create(riceCooker.name, riceCooker.price, kitchen.id);
      const blend = await create(blender.name, blender.price, kitchen.id);
      await create(kettle.name, kettle.price, null); // never received → out of stock
      const old = await create(radio.name, radio.price, null);
      const fillers = [];
      for (let i = 1; i <= E2E_BULK_PRODUCT_COUNT; i++) {
        fillers.push(await create(`E2E Spare part ${String(i).padStart(2, "0")}`, 1000, bulk.id));
      }

      await receiveStock(tx, {
        items: [
          { productId: rice.id, quantity: riceCooker.received },
          { productId: blend.id, quantity: blender.received },
          { productId: old.id, quantity: 2 },
          ...fillers.map((p) => ({ productId: p.id, quantity: 10 })),
        ],
        receivedById: ownerId,
      });
      await recordSale(tx, {
        items: [{ productId: rice.id, quantity: riceCooker.sold }],
        soldById: ownerId,
      });
      await tx.product.update({ where: { id: old.id }, data: { isArchived: true } });
    },
    { timeout: 60_000 },
  );
}

/**
 * The toaster's history for tests/e2e/product-detail.spec.ts, recorded in
 * date order through the real services (see e2eProducts.toaster).
 */
async function seedToaster(prisma: PrismaClient, ownerId: string, salesId: string) {
  const { toaster } = e2eProducts;
  const DAY = 24 * 60 * 60 * 1000;
  const daysAgo = (n: number) => new Date(Date.now() - n * DAY);
  await prisma.$transaction(
    async (tx) => {
      const { id: productId } = await createProduct(tx, {
        name: toaster.name,
        sellingPrice: toaster.price,
        createdById: ownerId,
      });
      await receiveStock(tx, {
        items: [{ productId, quantity: toaster.received }],
        receivedById: ownerId,
        receivedAt: daysAgo(200),
      });
      const sell = (quantity: number, days: number, soldById = salesId) =>
        recordSale(tx, { items: [{ productId, quantity }], soldById, soldAt: daysAgo(days) });
      await sell(6, 150);
      await sell(4, 60);
      await sell(2, 10, ownerId);
      await changePrices(tx, {
        productId,
        newSellingPrice: toaster.newPrice,
        changedById: ownerId,
        note: toaster.priceNote,
        changedAt: daysAgo(3),
      });
      await sell(1, 2);
      await adjustStock(tx, {
        productId,
        quantityChange: -1,
        reason: "DAMAGED",
        adjustedById: ownerId,
        adjustedAt: daysAgo(1.5),
      });
      const mistake = await sell(5, 1);
      await voidSale(tx, { saleId: mistake.id, reason: "Rang up twice", voidedById: ownerId });
      await tx.customerRequest.create({
        data: {
          productId,
          itemName: toaster.name,
          quantityWanted: 2,
          note: "Wants the red one",
          loggedById: salesId,
          requestedAt: daysAgo(4),
        },
      });
    },
    { timeout: 60_000 },
  );
}
