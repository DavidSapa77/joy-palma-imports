import { execSync } from "node:child_process";

import { PrismaClient } from "@prisma/client";

import { hashPassword } from "@/lib/password";
import { createProduct } from "@/server/services/products";
import { recordSale } from "@/server/services/sales";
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
    const passwordHash = await hashPassword(E2E_PASSWORD);
    const users = [
      { email: e2eUsers.active, name: "Esi Active", isActive: true, mustChangePassword: false },
      {
        email: e2eUsers.inactive,
        name: "Ike Inactive",
        isActive: false,
        mustChangePassword: false,
      },
      ...PROJECTS.map((p) => ({
        email: e2eUsers.mustChange(p),
        name: "Nana New",
        isActive: true,
        mustChangePassword: true,
      })),
    ];
    for (const user of users) {
      const data = { ...user, passwordHash, role: "SALES" as const };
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
    await seedProducts(
      prisma,
      (await prisma.user.findUniqueOrThrow({ where: { email: e2eUsers.role("OWNER") } })).id,
    );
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
      const create = (name: string, price: number, cost: number, categoryId: string | null) =>
        createProduct(tx, {
          name,
          sellingPrice: price,
          costPrice: cost,
          categoryId,
          createdById: ownerId,
        });
      const { riceCooker, blender, kettle, radio } = e2eProducts;
      const rice = await create(riceCooker.name, riceCooker.price, riceCooker.cost, kitchen.id);
      const blend = await create(blender.name, blender.price, blender.cost, kitchen.id);
      await create(kettle.name, kettle.price, kettle.cost, null); // never received → out of stock
      const old = await create(radio.name, radio.price, radio.cost, null);
      const fillers = [];
      for (let i = 1; i <= E2E_BULK_PRODUCT_COUNT; i++) {
        fillers.push(
          await create(`E2E Spare part ${String(i).padStart(2, "0")}`, 1000, 500, bulk.id),
        );
      }

      await receiveStock(tx, {
        items: [
          { productId: rice.id, quantity: riceCooker.received, unitCost: riceCooker.cost },
          { productId: blend.id, quantity: blender.received, unitCost: blender.cost },
          { productId: old.id, quantity: 2, unitCost: radio.cost },
          ...fillers.map((p) => ({ productId: p.id, quantity: 10, unitCost: 500 })),
        ],
        updateCostPrice: false,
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
