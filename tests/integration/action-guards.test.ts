import { randomUUID } from "node:crypto";

import { PrismaClient } from "@prisma/client";
import type { Session } from "next-auth";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import { TEST_TIME_ZONE, pinTestTimeZone } from "./business-zone";
import { getTestDatabaseUrl } from "./test-env";

/**
 * Task 10.1: a plain Sales Staff member calls every restricted server action
 * (and the report export) directly — as a crafted request would, skipping the
 * UI. Each is refused and nothing is written. Once the Owner gives the
 * matching permission (Task 9.3) the same calls work — except the Owner-only
 * ones (users and permissions, settings), which stay refused.
 */

const testUrl = getTestDatabaseUrl();
process.env.DATABASE_URL = testUrl;

const mocks = vi.hoisted(() => ({ session: null as Session | null }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/auth", () => ({
  auth: vi.fn(async () => mocks.session),
  clientIp: () => "203.0.113.40",
}));
vi.mock("next/headers", () => ({ headers: async () => new Headers() }));
vi.mock("next/cache", () => ({
  unstable_cache:
    <A extends unknown[], R>(fn: (...args: A) => Promise<R>) =>
    (...args: A) =>
      fn(...args),
  revalidateTag: vi.fn(),
  revalidatePath: vi.fn(),
}));

const { roleAccess } = await import("@/lib/permissions");
const { hashPassword } = await import("@/lib/password");
const { businessToday } = await import("@/lib/stock-in-rules");
const { loadUserAccess } = await import("@/server/auth/user-access");
const { savePermissionChanges } = await import("@/server/users/permission-overrides");
const { createProduct } = await import("@/server/services/products");
const { receiveStock } = await import("@/server/services/stock-in");
const { recordSale } = await import("@/server/services/sales");
const productActions = await import("@/server/actions/products");
const { receiveStockAction } = await import("@/server/actions/stock-in");
const { adjustStockAction } = await import("@/server/actions/stock-adjustment");
const { voidSaleAction } = await import("@/server/actions/sales");
const userActions = await import("@/server/actions/users");
const { saveSettingsAction } = await import("@/server/actions/settings");
const { createCategoryAction } = await import("@/server/actions/categories");
const { setRequestStatusAction } = await import("@/server/actions/requests");
const reportExport = await import("@/app/(app)/reports/[report]/export/route");

let prisma: PrismaClient;
const run = randomUUID().slice(0, 8);
// A zone where it's midday now, so "today" can't change during the run.
const TZ = TEST_TIME_ZONE;
pinTestTimeZone(testUrl);
const ids = {} as Record<"owner" | "ama" | "kofi" | "product" | "sale" | "request", string>;

async function signInAsAma() {
  const user = await prisma.user.findUniqueOrThrow({ where: { id: ids.ama } });
  const access = await loadUserAccess(prisma, user);
  mocks.session = {
    expires: new Date(Date.now() + 3_600_000).toISOString(),
    user: {
      id: user.id,
      name: user.name,
      email: user.email,
      role: access.role,
      permissions: access.permissions,
      mustChangePassword: false,
    },
  };
}

function productForm(costPrice: string) {
  const form = new FormData();
  for (const [key, value] of Object.entries({
    productId: ids.product,
    name: `Guard kettle ${run}`,
    sku: `GRD-${run}`,
    suggestedSku: "",
    categoryId: "",
    unit: "PIECE",
    sellingPrice: "60.00", // already the price after "change the selling price"
    costPrice,
    lowStockThreshold: "",
    description: "",
  })) {
    form.set(key, value);
  }
  return form;
}

function settingsForm() {
  const form = new FormData();
  for (const [key, value] of Object.entries({
    businessName: `Hacked ${run}`,
    logoUrl: "",
    address: "",
    phone: "",
    email: "",
    currencyCode: "GHS",
    currencySymbol: "₵",
    timeZone: TZ,
    defaultLowStockThreshold: "5",
    importLeadTimeDays: "90",
    receiptFooter: "",
  })) {
    form.set(key, value);
  }
  return form;
}

type Outcome = { ok: boolean };
const exportCsv = async (): Promise<Outcome> => {
  const res = await reportExport.GET(new Request("http://localhost/reports/best-sellers/export"), {
    params: Promise.resolve({ report: "best-sellers" }),
  });
  return { ok: res.status === 200 };
};

/** Every restricted call, with the permissions it needs. */
const CALLS: {
  name: string;
  needs: string[];
  ownerOnly?: boolean;
  call: () => Promise<Outcome>;
}[] = [
  {
    name: "change the selling price",
    needs: ["product.price.change"],
    call: () =>
      productActions.changeProductPriceAction({
        productId: ids.product,
        sellingPrice: "60.00",
        costPrice: "30.00",
        note: "",
      }),
  },
  {
    name: "change the cost price on the edit form",
    needs: ["product.edit", "product.cost.change"],
    call: () => productActions.updateProductAction(productForm("31.00")),
  },
  {
    name: "receive stock",
    needs: ["stock.in"],
    call: () =>
      receiveStockAction({
        date: businessToday(new Date(), TZ),
        supplier: "",
        note: "",
        updateCostPrice: false,
        lines: [{ productId: ids.product, quantity: "2", unitCost: "30.00" }],
      }),
  },
  {
    name: "adjust stock",
    needs: ["stock.adjust"],
    call: () =>
      adjustStockAction({
        productId: ids.product,
        mode: "add",
        quantity: "1",
        reason: "RECOUNT",
        note: "",
      }),
  },
  {
    name: "void a sale",
    needs: ["sale.void"],
    call: () => voidSaleAction({ saleId: ids.sale, reason: "Not allowed" }),
  },
  {
    name: "add a category",
    needs: ["category.manage"],
    call: () => createCategoryAction({ name: `Guard category ${run}` }),
  },
  {
    name: "export a report",
    needs: ["report.revenue", "report.export"],
    call: exportCsv,
  },
  {
    name: "mark a request fulfilled",
    needs: ["request.manage"],
    call: () => setRequestStatusAction({ requestIds: [ids.request], status: "FULFILLED" }),
  },
  {
    name: "add a user",
    needs: ["user.manage"],
    ownerOnly: true,
    call: () =>
      userActions.createUserAction({
        name: "Intruder",
        email: `intruder-${run}@test.local`,
        role: "OWNER",
      }),
  },
  {
    name: "deactivate a user",
    needs: ["user.manage"],
    ownerOnly: true,
    call: () => userActions.deactivateUserAction({ userId: ids.kofi }),
  },
  {
    name: "give themselves permissions",
    needs: ["user.manage"],
    ownerOnly: true,
    call: () =>
      userActions.savePermissionsAction({
        userId: ids.ama,
        changes: [{ permission: "audit.view", enabled: true, until: "" }],
      }),
  },
  {
    name: "give Manager permissions",
    needs: ["user.manage"],
    ownerOnly: true,
    call: () =>
      userActions.giveManagerPermissionsAction({ userId: ids.kofi, until: "2099-01-01T00:00" }),
  },
  {
    name: "change business settings",
    needs: ["settings.manage"],
    ownerOnly: true,
    call: () => saveSettingsAction(settingsForm()),
  },
];

/** Everything those calls could change. */
async function snapshot() {
  const [product, sale, request, kofi, setting, counts] = await Promise.all([
    prisma.product.findUniqueOrThrow({
      where: { id: ids.product },
      select: { sellingPrice: true, costPrice: true, quantityInStock: true, updatedAt: true },
    }),
    prisma.sale.findUniqueOrThrow({ where: { id: ids.sale }, select: { status: true } }),
    prisma.customerRequest.findUniqueOrThrow({
      where: { id: ids.request },
      select: { status: true },
    }),
    prisma.user.findUniqueOrThrow({
      where: { id: ids.kofi },
      select: { isActive: true, role: true },
    }),
    prisma.setting.findUnique({ where: { id: 1 }, select: { businessName: true } }),
    Promise.all([
      prisma.auditLog.count(),
      prisma.stockMovement.count(),
      prisma.stockIn.count(),
      prisma.stockAdjustment.count(),
      prisma.priceHistory.count(),
      prisma.category.count(),
      prisma.user.count(),
      prisma.userPermissionOverride.count({ where: { userId: { in: [ids.ama, ids.kofi] } } }),
    ]),
  ]);
  return { product, sale, request, kofi, setting, counts };
}

beforeAll(async () => {
  prisma = new PrismaClient({ datasourceUrl: testUrl });
  const make = (key: string, role: "OWNER" | "SALES") =>
    hashPassword("Guard-Pass-123").then((passwordHash) =>
      prisma.user.create({
        data: {
          name: `${key} ${run}`,
          email: `guard-${key}-${run}@test.local`,
          role,
          passwordHash,
          mustChangePassword: false,
        },
      }),
    );
  ids.owner = (await make("owner", "OWNER")).id;
  ids.ama = (await make("ama", "SALES")).id;
  ids.kofi = (await make("kofi", "SALES")).id;

  await prisma.$transaction(async (tx) => {
    const product = await createProduct(tx, {
      name: `Guard kettle ${run}`,
      sku: `GRD-${run}`,
      sellingPrice: 5_000,
      costPrice: 3_000,
      createdById: ids.owner,
    });
    ids.product = product.id;
    await receiveStock(tx, {
      items: [{ productId: product.id, quantity: 10, unitCost: 3_000 }],
      updateCostPrice: false,
      receivedById: ids.owner,
    });
    const sale = await recordSale(tx, {
      items: [{ productId: product.id, quantity: 1 }],
      soldById: ids.ama,
      paymentMethod: "CASH",
    });
    ids.sale = sale.id;
    const request = await tx.customerRequest.create({
      data: { itemName: `Guard fan ${run}`, loggedById: ids.ama },
    });
    ids.request = request.id;
  });
});

afterAll(async () => {
  await prisma.product.update({ where: { id: ids.product }, data: { isArchived: true } });
  await prisma.$disconnect();
});

describe("a plain Sales Staff member calling restricted actions directly", () => {
  it.each(CALLS.map((c) => [c.name, c]))(
    "is refused: %s — and nothing is written",
    async (_, c) => {
      await signInAsAma();
      const before = await snapshot();
      const result = await c.call();
      expect(result.ok).toBe(false);
      if ("error" in result) expect(result.error).toBe("You don't have permission to do that");
      expect(await snapshot()).toEqual(before);
    },
  );
});

describe("after the Owner gives the matching permission", () => {
  const owner = () => ({ id: ids.owner, ...roleAccess("OWNER"), ipAddress: null });

  it("Owner-only permissions can't be given at all", async () => {
    for (const permission of ["user.manage", "settings.manage"] as const) {
      await expect(
        savePermissionChanges(
          prisma,
          owner(),
          { userId: ids.ama, changes: [{ permission, enabled: true, until: "" }] },
          { timeZone: TZ },
        ),
      ).rejects.toMatchObject({ code: "NOT_GRANTABLE" });
    }
  });

  it.each(CALLS.filter((c) => !c.ownerOnly).map((c) => [c.name, c]))("works: %s", async (_, c) => {
    await savePermissionChanges(
      prisma,
      owner(),
      {
        userId: ids.ama,
        changes: c.needs.map((permission) => ({
          permission: permission as (typeof c.needs)[number] &
            Parameters<typeof savePermissionChanges>[2]["changes"][number]["permission"],
          enabled: true,
          until: "",
        })),
      },
      { timeZone: TZ },
    );
    await signInAsAma();
    expect(await c.call()).toMatchObject({ ok: true });
  });

  it.each(CALLS.filter((c) => c.ownerOnly).map((c) => [c.name, c]))(
    "still refused (Owner only): %s",
    async (_, c) => {
      await signInAsAma();
      const before = await snapshot();
      expect((await c.call()).ok).toBe(false);
      expect(await snapshot()).toEqual(before);
    },
  );

  it("the granted calls really happened", async () => {
    const after = await snapshot();
    expect(after.product.sellingPrice).toBe(6_000);
    expect(after.product.costPrice).toBe(3_100);
    expect(after.sale.status).toBe("VOIDED");
    expect(after.request.status).toBe("FULFILLED");
    expect(await prisma.category.count({ where: { name: `Guard category ${run}` } })).toBe(1);
  });
});
