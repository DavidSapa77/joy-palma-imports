import { randomUUID } from "node:crypto";

import { PrismaClient, type Role } from "@prisma/client";
import type { Session } from "next-auth";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { getTestDatabaseUrl } from "./test-env";
import { roleAccess } from "@/lib/permissions";

/**
 * Report CSV export (GET /reports/<report>/export, Task 8.3) against the test
 * database with a mocked session: the CSV each role gets, profit and cost
 * columns only with permission, Staff Activity refused to the Viewer and
 * Sales Staff on the server, formula-injection safety.
 *
 * Fixture in March 2019 (no other test writes 2019 data). Prices / costs:
 *   Mug 2000 / 1200 · "=SUM(1,2) <run>" 1000 / 400
 *   5 Mar, Sales Staff: Mug 3                        total  6000
 *   10 Mar, Manager:    Mug 1, =SUM 2, discount 500  total  3500
 */

const testUrl = getTestDatabaseUrl();
process.env.DATABASE_URL = testUrl;

const mocks = vi.hoisted(() => ({
  session: null as Session | null,
  hideProfitFromViewer: false,
}));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/auth", () => ({ auth: vi.fn(async () => mocks.session), clientIp: () => null }));
vi.mock("next/cache", () => ({
  unstable_cache:
    <A extends unknown[], R>(fn: (...args: A) => Promise<R>) =>
    (...args: A) =>
      fn(...args),
  revalidateTag: vi.fn(),
  revalidatePath: vi.fn(),
}));
// No real role has revenue reports without profit, so the Viewer can be made one.
vi.mock("@/lib/permissions", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/permissions")>();
  return {
    ...actual,
    can: (...[access, permission]: Parameters<typeof actual.can>) =>
      mocks.hideProfitFromViewer &&
      access?.role === "VIEWER" &&
      (permission === "report.profit" || permission === "product.cost.view")
        ? false
        : actual.can(access, permission),
  };
});

const { GET } = await import("@/app/(app)/reports/[report]/export/route");
const { loadReport } = await import("@/server/reports/load-report");
const { parseReportParams, reportBySlug } = await import("@/lib/reports");
const { ForbiddenError } = await import("@/lib/permissions");
const { createProduct } = await import("@/server/services/products");
const { receiveStock } = await import("@/server/services/stock-in");
const { recordSale } = await import("@/server/services/sales");

const run = randomUUID().slice(0, 8);
const MARCH = "period=custom&from=2019-03-01&to=2019-03-31";
let prisma: PrismaClient;
const users = {} as Record<Role, { id: string; name: string; email: string }>;
let mugName = "";
let sumName = "";

function signInAs(role: Role) {
  const user = users[role];
  mocks.session = {
    expires: new Date(Date.now() + 3_600_000).toISOString(),
    user: {
      id: user.id,
      name: user.name,
      email: user.email,
      ...roleAccess(role),
      mustChangePassword: false,
    },
  };
}

async function exportCsv(report: string, query = MARCH) {
  const response = await GET(new Request(`http://localhost/reports/${report}/export?${query}`), {
    params: Promise.resolve({ report }),
  });
  const text = await response.text();
  return {
    status: response.status,
    disposition: response.headers.get("Content-Disposition"),
    type: response.headers.get("Content-Type"),
    lines: text.replace("﻿", "").trimEnd().split("\r\n"),
  };
}
const fixtureLines = (lines: string[]) => lines.filter((l) => l.includes(run));

beforeAll(async () => {
  prisma = new PrismaClient({ datasourceUrl: testUrl });
  for (const role of ["OWNER", "MANAGER", "SALES", "VIEWER"] as const) {
    const user = await prisma.user.create({
      data: {
        name: `RX ${run} ${role}`,
        email: `rx-${role.toLowerCase()}-${run}@test.local`,
        passwordHash: "x",
        role,
        mustChangePassword: false,
      },
    });
    users[role] = user;
  }
  mugName = `RX ${run} Mug`;
  sumName = `=SUM(1,2) ${run}`;
  await prisma.$transaction(async (tx) => {
    const mug = await createProduct(tx, {
      name: mugName,
      sellingPrice: 2000,
      costPrice: 1200,
      createdById: users.OWNER.id,
    });
    const sum = await createProduct(tx, {
      name: sumName,
      sellingPrice: 1000,
      costPrice: 400,
      createdById: users.OWNER.id,
    });
    await receiveStock(tx, {
      items: [
        { productId: mug.id, quantity: 20, unitCost: 1200 },
        { productId: sum.id, quantity: 10, unitCost: 400 },
      ],
      updateCostPrice: false,
      receivedById: users.OWNER.id,
      receivedAt: new Date("2019-03-01T09:00:00Z"),
    });
    await recordSale(tx, {
      items: [{ productId: mug.id, quantity: 3 }],
      soldById: users.SALES.id,
      soldAt: new Date("2019-03-05T10:00:00Z"),
    });
    await recordSale(tx, {
      items: [
        { productId: mug.id, quantity: 1 },
        { productId: sum.id, quantity: 2 },
      ],
      discount: 500,
      soldById: users.MANAGER.id,
      soldAt: new Date("2019-03-10T10:00:00Z"),
    });
  });
});

afterAll(async () => {
  await prisma.$disconnect();
});

beforeEach(() => {
  mocks.session = null;
  mocks.hideProfitFromViewer = false;
});

describe("report CSV export", () => {
  it("Owner: best sellers with profit (before discounts), safe against formulas", async () => {
    signInAs("OWNER");
    const csv = await exportCsv("best-sellers");
    expect(csv.status).toBe(200);
    expect(csv.type).toBe("text/csv; charset=utf-8");
    expect(csv.disposition).toBe('attachment; filename="best-sellers-2019-03-01_2019-03-31.csv"');
    expect(csv.lines[0]).toBe(
      'Rank,Product,SKU,Category,Units sold,"Revenue (GHS, before discounts)","Profit (GHS, before discounts)",Margin %,Share of revenue %',
    );
    expect(csv.lines.slice(1)).toEqual([
      expect.stringMatching(new RegExp(`^1,RX ${run} Mug,JPI-\\d+,,4,80\\.00,32\\.00,40,80$`)),
      expect.stringMatching(
        new RegExp(`^2,"'=SUM\\(1,2\\) ${run}",JPI-\\d+,,2,20\\.00,12\\.00,60,20$`),
      ),
    ]);
  });

  it("a role without report.profit / product.cost.view gets no profit or cost columns", async () => {
    signInAs("VIEWER");
    mocks.hideProfitFromViewer = true;
    const best = await exportCsv("best-sellers");
    expect(best.status).toBe(200);
    expect(best.lines[0]).toBe(
      'Rank,Product,SKU,Category,Units sold,"Revenue (GHS, before discounts)",Share of revenue %',
    );
    expect(best.lines[1]).toMatch(new RegExp(`^1,RX ${run} Mug,JPI-\\d+,,4,80\\.00,80$`));

    const monthly = await exportCsv("monthly-summary");
    expect(monthly.lines).toEqual([
      'Month,Sales,Units,"Revenue (GHS, after discounts)",Discounts (GHS)',
      "2019-03,2,6,95.00,5.00",
      "Total,2,6,95.00,5.00",
    ]);
    const categories = await exportCsv("categories");
    expect(categories.lines[0]).not.toMatch(/profit|margin/i);
    const slow = await exportCsv("slow-movers", `${MARCH}`);
    expect(slow.lines[0]).not.toMatch(/cost/i);
    for (const csv of [best, monthly, categories, slow]) {
      expect(csv.lines.join("\n")).not.toMatch(/COGS|Profit|Margin|at cost/);
    }
  });

  it("Owner: monthly summary after discounts with COGS and profit", async () => {
    signInAs("OWNER");
    expect((await exportCsv("monthly-summary")).lines).toEqual([
      'Month,Sales,Units,"Revenue (GHS, after discounts)",Discounts (GHS),COGS (GHS),"Gross profit (GHS, after discounts)",Margin %',
      "2019-03,2,6,95.00,5.00,56.00,39.00,41.1",
      "Total,2,6,95.00,5.00,56.00,39.00,41.1",
    ]);
  });

  it("Staff Activity: Owner and Manager only — 403 for the Viewer and Sales Staff", async () => {
    signInAs("MANAGER");
    const csv = await exportCsv("staff-activity");
    expect(csv.status).toBe(200);
    expect(fixtureLines(csv.lines)).toEqual([
      `RX ${run} SALES,Sales Staff,Yes,1,3,60.00,0,0.00,0`, // highest revenue first
      `RX ${run} MANAGER,Manager,Yes,1,3,35.00,0,0.00,0`,
      `RX ${run} OWNER,Owner,Yes,0,0,0.00,0,0.00,0`,
    ]);
    for (const role of ["VIEWER", "SALES"] as const) {
      signInAs(role);
      expect((await exportCsv("staff-activity")).status).toBe(403);
    }
  });

  it("refuses Sales Staff every report, signed-out users, and unknown reports", async () => {
    signInAs("SALES");
    for (const report of ["best-sellers", "restock-suggestions", "most-requested"]) {
      expect((await exportCsv(report)).status).toBe(403);
    }
    // The Daily report is for the Owner and Manager.
    signInAs("VIEWER");
    expect((await exportCsv("daily")).status).toBe(403);
    mocks.session = null;
    expect((await exportCsv("best-sellers")).status).toBe(401);
    signInAs("OWNER");
    expect((await exportCsv("profit-and-loss")).status).toBe(404);
  });

  it("ignores a bad period instead of failing", async () => {
    signInAs("OWNER");
    const csv = await exportCsv("best-sellers", "period=custom&from=2019-02-30&to=nope");
    expect(csv.status).toBe(200);
    expect(csv.disposition).toMatch(/^attachment; filename="best-sellers-\d{4}-\d{2}-01_/);
  });

  it("the Staff Activity data itself is refused on the server, not just the page", async () => {
    const report = reportBySlug("staff-activity")!;
    const params = parseReportParams(report, {}, { today: "2019-03-31" });
    for (const role of ["VIEWER", "SALES"] as const) {
      await expect(
        loadReport(report, params, {
          ...roleAccess(role),
          timeZone: "Africa/Accra",
          today: "2019-03-31",
          leadTimeDays: 90,
        }),
      ).rejects.toBeInstanceOf(ForbiddenError);
    }
  });
});
