import { randomUUID } from "node:crypto";

import { PrismaClient, type Role } from "@prisma/client";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import { TEST_TIME_ZONE, pinTestTimeZone } from "./business-zone";
import { getTestDatabaseUrl } from "./test-env";
import { roleAccess } from "@/lib/permissions";

/**
 * Audit Log page query (Task 9.1, UI spec §4.16) against the test database:
 * audit.view for Owner and Manager only, filters, search, paging, summaries
 * and diffs of rows written by the real flows — with no secrets in them.
 */

const testUrl = getTestDatabaseUrl();
process.env.DATABASE_URL = testUrl;

vi.mock("server-only", () => ({}));
vi.mock("@/lib/auth", () => ({ auth: vi.fn(async () => null), clientIp: () => "203.0.113.11" }));
vi.mock("next/headers", () => ({ headers: async () => new Headers() }));
vi.mock("next/cache", () => ({
  unstable_cache:
    <A extends unknown[], R>(fn: (...args: A) => Promise<R>) =>
    (...args: A) =>
      fn(...args),
  revalidateTag: vi.fn(),
  revalidatePath: vi.fn(),
}));

const { ForbiddenError } = await import("@/lib/permissions");
const { logAudit } = await import("@/lib/audit");
const { makeFormatters } = await import("@/lib/formatters");
const { businessToday } = await import("@/lib/stock-in-rules");
const { parseAuditListParams } = await import("@/lib/validators/audit");
const { listAuditLog, listAuditUsers, AUDIT_PAGE_SIZE } = await import("@/server/queries/audit");
const { changeProductPrices } = await import("@/server/products/manage-products");
const { createUser, resetUserPassword } = await import("@/server/users/manage-users");
const { authenticate } = await import("@/server/auth/authenticate");

let prisma: PrismaClient;
const run = randomUUID().slice(0, 8);
const users = {} as Record<Role, string>;
// A zone where it's midday now, so "today" can't change during the run.
const TZ = TEST_TIME_ZONE;
pinTestTimeZone(testUrl);
const format = makeFormatters({ currencySymbol: "₵", timeZone: TZ });
const today = () => businessToday(new Date(), TZ);

const list = (role: Role, raw: Record<string, string> = {}) =>
  listAuditLog(parseAuditListParams(raw, { today: today() }), {
    ...roleAccess(role),
    timeZone: TZ,
    today: today(),
    format,
  });

let productId: string;
const productName = `Audit rice cooker ${run}`;

beforeAll(async () => {
  prisma = new PrismaClient({ datasourceUrl: testUrl });
  for (const role of ["OWNER", "MANAGER", "SALES", "VIEWER"] as const) {
    users[role] = (
      await prisma.user.create({
        data: {
          name: `Audit ${role} ${run}`,
          email: `audit-${role.toLowerCase()}-${run}@test.local`,
          passwordHash: "x",
          role,
          mustChangePassword: false,
        },
      })
    ).id;
  }
  await logAudit(prisma, {
    userId: users.OWNER,
    action: "LOGIN",
    entityType: "User",
    entityId: users.OWNER,
  });
  productId = (
    await prisma.product.create({
      data: {
        sku: `AUD-${run}`,
        name: productName,
        sellingPrice: 35000,
        costPrice: 25000,
        createdById: users.OWNER,
      },
    })
  ).id;
});

afterAll(async () => {
  await prisma.$disconnect();
});

describe("who may read it", () => {
  it.each(["SALES", "VIEWER"] as const)("refuses %s on the server", async (role) => {
    await expect(list(role)).rejects.toBeInstanceOf(ForbiddenError);
    await expect(listAuditUsers(roleAccess(role))).rejects.toBeInstanceOf(ForbiddenError);
  });

  it.each(["OWNER", "MANAGER"] as const)("lets %s read it", async (role) => {
    const page = await list(role);
    expect(page.total).toBeGreaterThan(0);
    expect((await listAuditUsers(roleAccess(role))).some((u) => u.id === users.SALES)).toBe(true);
  });
});

describe("a price change", () => {
  it("shows up with a readable summary, a diff and a product link", async () => {
    await changeProductPrices(
      prisma,
      { id: users.OWNER, ...roleAccess("OWNER"), ipAddress: "203.0.113.20" },
      { productId, sellingPrice: 38000, costPrice: 25000, note: "New supplier" },
    );
    const { rows, total } = await list("OWNER", { q: productName, entity: "Product" });
    expect(total).toBe(1);
    expect(rows[0]).toMatchObject({
      userName: `Audit OWNER ${run}`,
      action: "UPDATE",
      entityLabel: "Product",
      entityName: productName,
      href: `/products/${productId}`,
      summary: `Changed selling price of ${productName} from ₵350.00 to ₵380.00`,
      ipAddress: "203.0.113.20",
      diff: [
        { key: "sellingPrice", label: "Selling price", before: "₵350.00", after: "₵380.00" },
        { key: "note", label: "Note", before: "—", after: "New supplier" },
      ],
    });
  });
});

describe("user changes and sign-ins never show secrets", () => {
  it("create, reset and failed sign-in: readable, and no password or hash anywhere", async () => {
    const email = `audit-new-${run}@test.local`;
    const { user, temporaryPassword } = await createUser(
      prisma,
      { id: users.OWNER },
      { name: `Ama ${run}`, email, role: "SALES" },
    );
    const reset = await resetUserPassword(prisma, { id: users.OWNER }, user.id);
    await authenticate(prisma, { email, password: "definitely-wrong", ipAddress: "203.0.113.21" });
    const { passwordHash } = await prisma.user.findUniqueOrThrow({ where: { id: user.id } });

    const owner = await list("OWNER", { q: email });
    expect(owner.rows.map((r) => r.summary)).toEqual([
      `Failed sign-in for ${email} (wrong password)`,
      `Reset the password of Ama ${run}`,
      `Added user Ama ${run} (Sales Staff)`,
    ]);
    expect(owner.rows.map((r) => r.href)).toEqual(["/admin/users", "/admin/users", "/admin/users"]);

    const rendered = JSON.stringify(owner.rows);
    for (const secret of [
      temporaryPassword,
      reset.temporaryPassword,
      passwordHash,
      "definitely-wrong",
    ]) {
      expect(rendered).not.toContain(secret);
    }
    expect(rendered).not.toContain("$2");
    expect(rendered).not.toContain("[redacted]");

    // A Manager sees the same entries but no link to Admin → Users.
    const manager = await list("MANAGER", { q: email });
    expect(manager.rows.map((r) => r.href)).toEqual([null, null, null]);
  });

  it("drops secret fields even if a row was written with them", async () => {
    await logAudit(prisma, {
      userId: users.OWNER,
      action: "UPDATE",
      entityType: "User",
      entityId: users.SALES,
      before: { name: `Audit SALES ${run}`, passwordHash: "$2b$10$abcdefghijklmnopqrstuv" },
      after: { name: `Sam ${run}`, password: "plain-text-secret" },
    });
    // Search matches current names (the user is still "Audit SALES …").
    const { rows } = await list("OWNER", {
      q: `Audit SALES ${run}`,
      user: users.OWNER,
      action: "UPDATE",
    });
    expect(rows[0]?.summary).toBe(`Renamed user Audit SALES ${run} to Sam ${run}`);
    expect(rows[0]?.diff).toEqual([
      { key: "name", label: "Name", before: `Audit SALES ${run}`, after: `Sam ${run}` },
    ]);
    expect(JSON.stringify(rows)).not.toMatch(/plain-text-secret|\$2b\$|redacted/);
  });
});

describe("filters and paging", () => {
  const failedEmail = (n: number) => `pager-${run}-${n}@test.local`;

  beforeAll(async () => {
    // 27 failed sign-ins with unknown emails (no user), oldest first.
    for (let n = 1; n <= AUDIT_PAGE_SIZE + 2; n += 1) {
      await logAudit(prisma, {
        action: "LOGIN_FAILED",
        entityType: "User",
        after: { email: failedEmail(n), reason: "UNKNOWN_EMAIL" },
        ipAddress: "198.51.100.7",
      });
    }
    await logAudit(prisma, {
      userId: users.MANAGER,
      action: "LOGIN",
      entityType: "User",
      entityId: users.MANAGER,
    });
  });

  it("finds failed sign-ins by the typed email and pages them, newest first", async () => {
    const first = await list("OWNER", { q: `pager-${run}` });
    expect(first).toMatchObject({ total: AUDIT_PAGE_SIZE + 2, page: 1, pageCount: 2 });
    expect(first.rows).toHaveLength(AUDIT_PAGE_SIZE);
    expect(first.rows[0]).toMatchObject({
      userName: null,
      summary: `Failed sign-in for ${failedEmail(AUDIT_PAGE_SIZE + 2)} (unknown email)`,
      href: null,
      diff: [],
    });
    const second = await list("OWNER", { q: `pager-${run}`, page: "2" });
    expect(second.rows.map((r) => r.summary)).toEqual([
      `Failed sign-in for ${failedEmail(2)} (unknown email)`,
      `Failed sign-in for ${failedEmail(1)} (unknown email)`,
    ]);
    // A page past the end shows the last page.
    expect((await list("OWNER", { q: `pager-${run}`, page: "99" })).page).toBe(2);
  });

  it("filters by user, 'nobody signed in', action and record type", async () => {
    const byManager = await list("OWNER", { user: users.MANAGER });
    expect(byManager.rows.every((r) => r.userName === `Audit MANAGER ${run}`)).toBe(true);
    expect(byManager.rows.map((r) => r.summary)).toContain("Signed in");

    const nobody = await list("OWNER", { user: "none", q: `pager-${run}` });
    expect(nobody.total).toBe(AUDIT_PAGE_SIZE + 2);
    expect((await list("OWNER", { user: users.OWNER, q: `pager-${run}` })).total).toBe(0);

    const logins = await list("OWNER", { action: "LOGIN", user: users.MANAGER });
    expect(logins.rows.every((r) => r.action === "LOGIN")).toBe(true);
    expect((await list("OWNER", { entity: "Sale", q: `pager-${run}` })).total).toBe(0);
    expect((await list("OWNER", { q: "198.51.100.7" })).total).toBeGreaterThanOrEqual(
      AUDIT_PAGE_SIZE + 2,
    );
  });

  it("filters by date (shared parser; a bad date shows everything)", async () => {
    const t = today();
    expect((await list("OWNER", { from: t, to: t, q: `pager-${run}` })).total).toBe(
      AUDIT_PAGE_SIZE + 2,
    );
    expect((await list("OWNER", { to: "2020-01-01", q: `pager-${run}` })).total).toBe(0);
    expect((await list("OWNER", { from: "2026-02-30", q: `pager-${run}` })).total).toBe(
      AUDIT_PAGE_SIZE + 2,
    );
  });
});
