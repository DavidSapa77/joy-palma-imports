/**
 * Performance dataset (Task 10.2): fills the TEST database with about two
 * years of a busy shop — 300 products, ~50,000 sale lines (~20,000 sales,
 * ~3% voided), monthly stock-ins, a consistent stock ledger, a few hundred
 * customer requests and an audit trail — so pages can be timed against a
 * production build (scripts/perf-check.ts).
 *
 *   pnpm perf:seed
 *
 * Refuses to run unless DATABASE_URL points at the test database (it deletes
 * everything there first). The next `pnpm test:integration` / `pnpm test:e2e`
 * resets that database again.
 */
import { randomUUID } from "node:crypto";

import { PrismaClient, type PaymentMethod, type Prisma } from "@prisma/client";

import { hashPassword } from "@/lib/password";

export const PERF_OWNER = { email: "perf-owner@test.local", password: "Perf-Owner-Pass-1" };
export const PERF_SALES = { email: "perf-sales1@test.local", password: "Perf-Sales-Pass-1" };
export const PERF_VIEWER = { email: "perf-viewer@test.local", password: "Perf-Viewer-Pass-1" };

const DAYS = 730;
const PRODUCTS = 300;
// Some generated lines are skipped (they would oversell), so aim a little higher.
const TARGET_LINES = 53_500;
const DAY_MS = 86_400_000;

/** Small deterministic PRNG, so runs are comparable. */
function rng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

async function chunked<T>(rows: T[], size: number, insert: (part: T[]) => Promise<unknown>) {
  for (let i = 0; i < rows.length; i += size) await insert(rows.slice(i, i + size));
}

async function main() {
  const url = process.env.DATABASE_URL ?? "";
  if (
    !url ||
    url !== process.env.TEST_DATABASE_URL ||
    !/_test(\?|$)/.test(new URL(url).pathname + "")
  ) {
    throw new Error(
      "perf:seed only runs against the test database (DATABASE_URL = TEST_DATABASE_URL, *_test)",
    );
  }
  const prisma = new PrismaClient();
  const random = rng(20261203);
  const pick = <T>(xs: readonly T[]) => xs[Math.floor(random() * xs.length)]!;
  const now = Date.now();
  const start = now - DAYS * DAY_MS;

  console.log("Clearing the test database…");
  await prisma.$executeRawUnsafe(
    `TRUNCATE "AuditLog","StockMovement","SaleItem","Sale","StockInItem","StockIn","StockAdjustment",
     "PriceHistory","CustomerRequest","UserPermissionOverride","Product","Category","LoginAttempt",
     "Counter","User","Setting" RESTART IDENTITY CASCADE`,
  );

  // --- Users ----------------------------------------------------------------
  const hash = async (p: string) => hashPassword(p);
  const users = [
    {
      id: randomUUID(),
      name: "Perf Owner",
      email: PERF_OWNER.email,
      role: "OWNER" as const,
      passwordHash: await hash(PERF_OWNER.password),
    },
    {
      id: randomUUID(),
      name: "Perf Manager",
      email: "perf-manager@test.local",
      role: "MANAGER" as const,
      passwordHash: "x",
    },
    {
      id: randomUUID(),
      name: "Perf Sales 1",
      email: PERF_SALES.email,
      role: "SALES" as const,
      passwordHash: await hash(PERF_SALES.password),
    },
    {
      id: randomUUID(),
      name: "Perf Sales 2",
      email: "perf-sales2@test.local",
      role: "SALES" as const,
      passwordHash: "x",
    },
    {
      id: randomUUID(),
      name: "Perf Sales 3",
      email: "perf-sales3@test.local",
      role: "SALES" as const,
      passwordHash: "x",
    },
    {
      id: randomUUID(),
      name: "Perf Viewer",
      email: PERF_VIEWER.email,
      role: "VIEWER" as const,
      passwordHash: await hash(PERF_VIEWER.password),
    },
  ];
  await prisma.user.createMany({ data: users.map((u) => ({ ...u, mustChangePassword: false })) });
  const [owner, manager, ...rest] = users;
  const sellers = [owner!, manager!, ...rest.filter((u) => u.role === "SALES")];
  await prisma.setting.create({ data: { id: 1, businessName: "Perf Imports" } });

  // --- Catalogue --------------------------------------------------------------
  const categories = [
    "Kitchen",
    "Electronics",
    "Beauty",
    "Clothing",
    "Food",
    "Home",
    "Kids",
    "Tools",
  ].map((name) => ({ id: randomUUID(), name }));
  await prisma.category.createMany({ data: categories });
  const products = Array.from({ length: PRODUCTS }, (_, i) => {
    const cost = 500 + Math.floor(random() * 40_000);
    return {
      id: randomUUID(),
      sku: `PRF-${String(i + 1).padStart(5, "0")}`,
      name: `Perf product ${String(i + 1).padStart(3, "0")} ${pick(["lamp", "kettle", "dress", "rice", "fan", "phone case", "pan", "shirt"])}`,
      categoryId: pick(categories).id,
      sellingPrice: Math.round((cost * (1.2 + random() * 0.8)) / 50) * 50,
      costPrice: 0, // no cost price (client decision, Dec 2026)
      createdById: owner!.id,
      createdAt: new Date(start - DAY_MS),
      // Popularity: a long tail, a few best sellers; some seasonal.
      weight: Math.pow(random(), 3) * 10 + 0.05,
      peakMonth: random() < 0.3 ? Math.floor(random() * 12) : -1,
    };
  });

  // --- Events (stock-ins monthly, sales daily), in time order ----------------
  type Event =
    | { at: number; kind: "in"; lines: { p: (typeof products)[number]; qty: number }[] }
    | {
        at: number;
        kind: "sale";
        lines: { p: (typeof products)[number]; qty: number }[];
        voidAfter: number | null;
      };
  const events: Event[] = [];
  for (let m = 0; m <= 24; m++) {
    events.push({
      at: start + m * 30 * DAY_MS + 3_600_000,
      kind: "in",
      lines: products.map((p) => ({ p, qty: Math.ceil(p.weight * 90) + 30 })),
    });
  }
  const totalWeight = products.reduce((s, p) => s + p.weight, 0);
  const pickProduct = (month: number) => {
    let r = random() * totalWeight * 1.3;
    for (const p of products) {
      r -= p.weight * (p.peakMonth === month ? 3 : 1);
      if (r <= 0) return p;
    }
    return products[0]!;
  };
  let lineCount = 0;
  while (lineCount < TARGET_LINES) {
    const at = start + Math.floor(random() * DAYS * DAY_MS);
    const month = new Date(at).getUTCMonth();
    const n = 1 + Math.floor(random() * random() * 5);
    const chosen = new Map<string, { p: (typeof products)[number]; qty: number }>();
    while (chosen.size < n) {
      const p = pickProduct(month);
      chosen.set(p.id, { p, qty: 1 + Math.floor(random() * random() * 4) });
    }
    events.push({
      at,
      kind: "sale",
      lines: [...chosen.values()],
      voidAfter: random() < 0.03 ? at + Math.floor(random() * DAY_MS) : null,
    });
    lineCount += chosen.size;
  }
  events.sort((a, b) => a.at - b.at);

  // --- Build rows, keeping a running stock per product -----------------------
  const stock = new Map(products.map((p) => [p.id, 0]));
  const stockIns: Prisma.StockInCreateManyInput[] = [];
  const stockInItems: Prisma.StockInItemCreateManyInput[] = [];
  const sales: Prisma.SaleCreateManyInput[] = [];
  const saleItems: Prisma.SaleItemCreateManyInput[] = [];
  const movements: Prisma.StockMovementCreateManyInput[] = [];
  const audits: Prisma.AuditLogCreateManyInput[] = [];
  const receiptCounter = new Map<number, number>();
  let stockInNo = 0;
  const payments: PaymentMethod[] = [
    "CASH",
    "CASH",
    "CASH",
    "MOBILE_MONEY",
    "MOBILE_MONEY",
    "BANK_TRANSFER",
    "CARD",
  ];

  const voids: {
    at: number;
    saleId: string;
    lines: { p: (typeof products)[number]; qty: number }[];
    receipt: string;
    total: number;
  }[] = [];
  const flushVoidsUntil = (t: number) => {
    voids.sort((a, b) => a.at - b.at);
    while (voids.length && voids[0]!.at <= t) {
      const v = voids.shift()!;
      for (const l of v.lines) {
        const after = stock.get(l.p.id)! + l.qty;
        stock.set(l.p.id, after);
        movements.push({
          id: randomUUID(),
          productId: l.p.id,
          type: "SALE_VOID",
          quantityChange: l.qty,
          balanceAfter: after,
          referenceId: v.saleId,
          occurredAt: new Date(v.at),
          userId: manager!.id,
        });
      }
      audits.push({
        id: randomUUID(),
        userId: manager!.id,
        action: "VOID",
        entityType: "Sale",
        entityId: v.saleId,
        before: { receiptNumber: v.receipt, status: "COMPLETED" },
        after: {
          receiptNumber: v.receipt,
          status: "VOIDED",
          voidReason: "Customer returned it",
          total: v.total,
        },
        createdAt: new Date(v.at),
      });
    }
  };

  for (const e of events) {
    flushVoidsUntil(e.at);
    if (e.kind === "in") {
      const id = randomUUID();
      const year = new Date(e.at).getUTCFullYear();
      const reference = `SI-${year}-${String(++stockInNo).padStart(4, "0")}`;
      let totalCost = 0;
      for (const l of e.lines) {
        const after = stock.get(l.p.id)! + l.qty;
        stock.set(l.p.id, after);
        totalCost += l.qty * l.p.costPrice;
        stockInItems.push({
          id: randomUUID(),
          stockInId: id,
          productId: l.p.id,
          quantity: l.qty,
          unitCost: l.p.costPrice,
          lineCost: l.qty * l.p.costPrice,
        });
        movements.push({
          id: randomUUID(),
          productId: l.p.id,
          type: "STOCK_IN",
          quantityChange: l.qty,
          balanceAfter: after,
          referenceId: id,
          occurredAt: new Date(e.at),
          userId: manager!.id,
        });
      }
      stockIns.push({
        id,
        reference,
        receivedAt: new Date(e.at),
        supplier: pick(["Dubai General Goods", "Guangzhou Traders", "Lagos Wholesale"]),
        totalCost,
        receivedById: manager!.id,
        createdAt: new Date(e.at),
      });
      audits.push({
        id: randomUUID(),
        userId: manager!.id,
        action: "CREATE",
        entityType: "StockIn",
        entityId: id,
        after: { reference, totalCost, lines: e.lines.length },
        createdAt: new Date(e.at),
      });
      continue;
    }
    // A sale: skip lines that would oversell.
    const lines = e.lines.filter((l) => stock.get(l.p.id)! >= l.qty);
    if (lines.length === 0) continue;
    const id = randomUUID();
    const year = new Date(e.at).getUTCFullYear();
    const no = (receiptCounter.get(year) ?? 0) + 1;
    receiptCounter.set(year, no);
    const receipt = `R-${year}-${String(no).padStart(6, "0")}`;
    const seller = pick(sellers);
    let subtotal = 0;
    let totalCost = 0;
    for (const l of lines) {
      const after = stock.get(l.p.id)! - l.qty;
      stock.set(l.p.id, after);
      subtotal += l.qty * l.p.sellingPrice;
      totalCost += l.qty * l.p.costPrice;
      saleItems.push({
        id: randomUUID(),
        saleId: id,
        productId: l.p.id,
        productName: l.p.name,
        quantity: l.qty,
        unitPrice: l.p.sellingPrice,
        unitCost: l.p.costPrice,
        lineTotal: l.qty * l.p.sellingPrice,
        lineCost: l.qty * l.p.costPrice,
      });
      movements.push({
        id: randomUUID(),
        productId: l.p.id,
        type: "SALE",
        quantityChange: -l.qty,
        balanceAfter: after,
        referenceId: id,
        occurredAt: new Date(e.at),
        userId: seller.id,
      });
    }
    const discount = random() < 0.05 ? Math.min(subtotal, Math.round(subtotal * 0.05)) : 0;
    const voided = e.voidAfter !== null;
    sales.push({
      id,
      receiptNumber: receipt,
      soldAt: new Date(e.at),
      status: voided ? "VOIDED" : "COMPLETED",
      subtotal,
      discount,
      total: subtotal - discount,
      totalCost,
      paymentMethod: pick(payments),
      soldById: seller.id,
      ...(voided
        ? {
            voidedAt: new Date(e.voidAfter!),
            voidedById: manager!.id,
            voidReason: "Customer returned it",
          }
        : {}),
      createdAt: new Date(e.at),
    });
    audits.push({
      id: randomUUID(),
      userId: seller.id,
      action: "CREATE",
      entityType: "Sale",
      entityId: id,
      after: { receiptNumber: receipt, total: subtotal - discount },
      createdAt: new Date(e.at),
    });
    if (voided)
      voids.push({ at: e.voidAfter!, saleId: id, lines, receipt, total: subtotal - discount });
  }
  flushVoidsUntil(Number.MAX_SAFE_INTEGER);

  // Sign-ins: a few a day.
  for (let d = 0; d < DAYS; d++) {
    for (const u of sellers.slice(0, 3)) {
      audits.push({
        id: randomUUID(),
        userId: u.id,
        action: "LOGIN",
        entityType: "User",
        entityId: u.id,
        createdAt: new Date(start + d * DAY_MS + 8 * 3_600_000),
      });
    }
  }

  console.log(
    `Writing ${products.length} products, ${sales.length} sales (${saleItems.length} lines), ${stockIns.length} stock-ins, ${movements.length} movements, ${audits.length} audit rows…`,
  );
  await prisma.product.createMany({
    data: products.map(({ weight: _w, peakMonth: _m, ...p }) => ({
      ...p,
      quantityInStock: stock.get(p.id)!,
    })),
  });
  await chunked(stockIns, 1000, (d) => prisma.stockIn.createMany({ data: d }));
  await chunked(stockInItems, 5000, (d) => prisma.stockInItem.createMany({ data: d }));
  await chunked(sales, 5000, (d) => prisma.sale.createMany({ data: d }));
  await chunked(saleItems, 5000, (d) => prisma.saleItem.createMany({ data: d }));
  await chunked(movements, 5000, (d) => prisma.stockMovement.createMany({ data: d }));
  await chunked(audits, 5000, (d) => prisma.auditLog.createMany({ data: d }));
  for (const [year, value] of receiptCounter) {
    await prisma.counter.create({ data: { key: `receipt:${year}`, value } });
  }
  await prisma.counter.create({ data: { key: "sku", value: PRODUCTS } });

  // Customer requests: a few hundred, some for products, some free text.
  const requests: Prisma.CustomerRequestCreateManyInput[] = Array.from({ length: 400 }, () => {
    const product = random() < 0.4 ? pick(products) : null;
    return {
      id: randomUUID(),
      productId: product?.id ?? null,
      itemName:
        product?.name ??
        pick([
          "Air fryer",
          "Solar fan",
          "Rice cooker 10L",
          "Wig",
          "Baby stroller",
          "Gas cylinder",
          "Laptop bag",
        ]),
      quantityWanted: random() < 0.6 ? 1 + Math.floor(random() * 5) : null,
      status: random() < 0.7 ? "PENDING" : pick(["IN_STOCK", "NOT_AVAILABLE"] as const),
      requestedAt: new Date(start + Math.floor(random() * DAYS * DAY_MS)),
      loggedById: pick(sellers).id,
    };
  });
  await prisma.customerRequest.createMany({ data: requests });

  await prisma.$executeRawUnsafe("ANALYZE");
  console.log("Done.");
  await prisma.$disconnect();
}

main().catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});
