import { randomUUID } from "node:crypto";

import { PrismaClient, type Role } from "@prisma/client";
import type { Session } from "next-auth";
import type { JWT } from "next-auth/jwt";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { getTestDatabaseUrl } from "./test-env";

/**
 * Per-user permission overrides (Task 9.3) against the test database: the
 * Owner gives or removes single permissions; effective permissions follow
 * everywhere (actions, queries, menus, route guards) and reach the session at
 * its next re-check.
 */

const testUrl = getTestDatabaseUrl();
process.env.DATABASE_URL = testUrl;

const mocks = vi.hoisted(() => ({ session: null as Session | null }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/auth", () => ({
  auth: vi.fn(async () => mocks.session),
  clientIp: () => "203.0.113.30",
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

const { can, ForbiddenError, roleAccess, roleCan, PERMISSIONS } = await import("@/lib/permissions");
const { canAccessPath } = await import("@/lib/routes");
const { navFor, flattenNav } = await import("@/lib/navigation");
const { createRequirePermission } = await import("@/lib/permissions.server");
const { loadUserAccess } = await import("@/server/auth/user-access");
const { refreshSessionToken, USER_RECHECK_MS } = await import("@/server/auth/refresh-token");
const { authenticate } = await import("@/server/auth/authenticate");
const { hashPassword } = await import("@/lib/password");
const overrides = await import("@/server/users/permission-overrides");
const actions = await import("@/server/actions/users");
const { voidSaleAs } = await import("@/server/sales/void-sale");
const { recordSale } = await import("@/server/services/sales");
const { receiveStock } = await import("@/server/services/stock-in");
const { getBestSellers } = await import("@/server/queries/reports");
const { getPeriodRange } = await import("@/lib/dates");

let prisma: PrismaClient;
const run = randomUUID().slice(0, 8);
const TZ = "Africa/Accra";
const PASSWORD = "Override-Pass-42";
const users = {} as Record<
  "owner" | "manager" | "ama" | "kofi" | "viewer",
  { id: string; role: Role; name: string; email: string }
>;

/** The Owner as an override actor. */
const owner = () => ({ id: users.owner.id, ...roleAccess("OWNER"), ipAddress: "203.0.113.30" });
const settings = { timeZone: TZ };

/** "yyyy-MM-ddTHH:mm" in Accra (UTC+0) for an instant. */
const local = (d: Date) => d.toISOString().slice(0, 16);
const inHours = (h: number, from = new Date()) => new Date(from.getTime() + h * 3_600_000);

function signInAs(
  u: { id: string; name: string; email: string },
  access: { role: Role; permissions: readonly (typeof PERMISSIONS)[number][] },
) {
  mocks.session = {
    expires: new Date(Date.now() + 3_600_000).toISOString(),
    user: { id: u.id, name: u.name, email: u.email, ...access, mustChangePassword: false },
  };
}

async function makeUser(key: keyof typeof users, role: Role) {
  const name = `${key} ${run}`;
  const email = `perm-${key}-${run}@test.local`;
  const u = await prisma.user.create({
    data: {
      name,
      email,
      role,
      passwordHash: await hashPassword(PASSWORD),
      mustChangePassword: false,
    },
  });
  users[key] = { id: u.id, role, name, email };
}

const accessOf = (key: keyof typeof users, now = new Date()) =>
  loadUserAccess(prisma, users[key], now);

beforeAll(async () => {
  prisma = new PrismaClient({ datasourceUrl: testUrl });
  await makeUser("owner", "OWNER");
  await makeUser("manager", "MANAGER");
  await makeUser("ama", "SALES");
  await makeUser("kofi", "SALES");
  await makeUser("viewer", "VIEWER");
});

afterAll(async () => {
  await prisma.$disconnect();
});

beforeEach(() => {
  mocks.session = null;
});

describe("giving and removing permissions", () => {
  it("an extra until a time: in force now, gone after it, with a readable audit row", async () => {
    const until = inHours(30);
    const result = await overrides.savePermissionChanges(
      prisma,
      owner(),
      {
        userId: users.ama.id,
        changes: [{ permission: "sale.void", enabled: true, until: local(until) }],
      },
      settings,
    );
    expect(result).toEqual({ changed: 1 });

    const now = await accessOf("ama");
    expect(can(now, "sale.void")).toBe(true);
    expect(now.permissionsUntil).toBe(new Date(`${local(until)}:00Z`).getTime());
    const later = await accessOf("ama", inHours(31));
    expect(can(later, "sale.void")).toBe(false); // expired by itself

    const audit = await prisma.auditLog.findFirstOrThrow({
      where: { entityId: users.ama.id, userId: users.owner.id },
      orderBy: { createdAt: "desc" },
    });
    expect(audit).toMatchObject({
      action: "UPDATE",
      entityType: "User",
      before: { permission: "sale.void", access: "role default", until: null },
      after: { permission: "sale.void", access: "extra" },
    });

    // Saving the same thing again changes nothing (no new row).
    expect(
      await overrides.savePermissionChanges(
        prisma,
        owner(),
        {
          userId: users.ama.id,
          changes: [{ permission: "sale.void", enabled: true, until: local(until) }],
        },
        settings,
      ),
    ).toEqual({ changed: 0 });
  });

  it("removing a role permission takes it away; switching it back ends the row (not deleted)", async () => {
    await overrides.savePermissionChanges(
      prisma,
      owner(),
      {
        userId: users.viewer.id,
        changes: [{ permission: "report.revenue", enabled: false, until: "" }],
      },
      settings,
    );
    expect(can(await accessOf("viewer"), "report.revenue")).toBe(false);
    expect(can(await accessOf("viewer"), "report.profit")).toBe(true);

    await overrides.savePermissionChanges(
      prisma,
      owner(),
      {
        userId: users.viewer.id,
        changes: [{ permission: "report.revenue", enabled: true, until: "" }],
      },
      settings,
    );
    expect(can(await accessOf("viewer"), "report.revenue")).toBe(true);
    const row = await prisma.userPermissionOverride.findUniqueOrThrow({
      where: { userId_permission: { userId: users.viewer.id, permission: "report.revenue" } },
    });
    expect(row.effect).toBe("REVOKE");
    expect(row.expiresAt!.getTime()).toBeLessThanOrEqual(Date.now()); // ended, kept
  });

  it("refuses bad end times", async () => {
    const give = (until: string) =>
      overrides.savePermissionChanges(
        prisma,
        owner(),
        { userId: users.kofi.id, changes: [{ permission: "stock.in", enabled: true, until }] },
        settings,
      );
    await expect(give(local(inHours(-1)))).rejects.toMatchObject({
      code: "UNTIL_IN_PAST",
      field: "stock.in",
    });
    await expect(give("2026-02-30T10:00")).rejects.toMatchObject({ code: "INVALID_UNTIL" });
    await expect(give(local(inHours(24 * 400)))).rejects.toMatchObject({ code: "UNTIL_TOO_LATE" });
    expect(can(await accessOf("kofi"), "stock.in")).toBe(false);
  });
});

describe("what can never happen (server)", () => {
  it("owner-only permissions can't be given to anyone", async () => {
    for (const permission of ["user.manage", "settings.manage"] as const) {
      await expect(
        overrides.savePermissionChanges(
          prisma,
          owner(),
          { userId: users.manager.id, changes: [{ permission, enabled: true, until: "" }] },
          settings,
        ),
      ).rejects.toMatchObject({ code: "NOT_GRANTABLE" });
    }
    // Even written straight into the table, they don't count.
    await prisma.userPermissionOverride.create({
      data: {
        userId: users.manager.id,
        permission: "user.manage",
        effect: "GRANT",
        grantedById: users.owner.id,
      },
    });
    expect(can(await accessOf("manager"), "user.manage")).toBe(false);
    await prisma.userPermissionOverride.update({
      where: { userId_permission: { userId: users.manager.id, permission: "user.manage" } },
      data: { expiresAt: new Date() },
    });
  });

  it("an Owner's permissions can't be changed (so neither can your own)", async () => {
    const other = await prisma.user.create({
      data: {
        name: `owner2 ${run}`,
        email: `perm-owner2-${run}@test.local`,
        role: "OWNER",
        passwordHash: "x",
        mustChangePassword: false,
      },
    });
    await expect(
      overrides.savePermissionChanges(
        prisma,
        owner(),
        { userId: other.id, changes: [{ permission: "sale.void", enabled: false, until: "" }] },
        settings,
      ),
    ).rejects.toMatchObject({ code: "OWNER_PERMISSIONS" });
    await expect(overrides.resetPermissions(prisma, owner(), users.owner.id)).rejects.toMatchObject(
      {
        code: "SELF_PERMISSIONS",
      },
    );
  });

  it("only the Owner manages permissions — not a Manager, not a SALES user given everything", async () => {
    const manager = { id: users.manager.id, ...(await accessOf("manager")), ipAddress: null };
    await expect(
      overrides.savePermissionChanges(
        prisma,
        manager,
        { userId: users.kofi.id, changes: [{ permission: "sale.void", enabled: true, until: "" }] },
        settings,
      ),
    ).rejects.toBeInstanceOf(ForbiddenError);

    signInAs(users.manager, await accessOf("manager"));
    expect(
      await actions.savePermissionsAction({
        userId: users.kofi.id,
        changes: [{ permission: "sale.void", enabled: true, until: "" }],
      }),
    ).toMatchObject({ ok: false, error: "You don't have permission to do that" });
    expect(await actions.resetPermissionsAction({ userId: users.kofi.id })).toMatchObject({
      ok: false,
    });
    expect(can(await accessOf("kofi"), "sale.void")).toBe(false);

    signInAs(users.owner, roleAccess("OWNER"));
    expect(
      await actions.savePermissionsAction({
        userId: users.kofi.id,
        changes: [{ permission: "audit.view", enabled: true, until: "" }],
      }),
    ).toEqual({ ok: true, changed: 1 });
    expect(can(await accessOf("kofi"), "audit.view")).toBe(true);
    await actions.resetPermissionsAction({ userId: users.kofi.id });
  });
});

describe("Give Manager permissions until … / Reset to role defaults", () => {
  it("gives a SALES user exactly what they lack, then resets them", async () => {
    const until = inHours(20);
    const { given } = await overrides.giveManagerPermissions(
      prisma,
      owner(),
      { userId: users.kofi.id, until: local(until) },
      settings,
    );
    expect(given).toEqual(PERMISSIONS.filter((p) => roleCan("MANAGER", p) && !roleCan("SALES", p)));
    const kofi = await accessOf("kofi");
    for (const p of PERMISSIONS) {
      if (roleCan("MANAGER", p)) expect(can(kofi, p), p).toBe(true);
    }
    expect(can(kofi, "sale.viewOwnToday")).toBe(true); // keeps the role's own
    expect(can(kofi, "user.manage")).toBe(false);

    const summary = (await overrides.overrideSummaries(prisma)).get(users.kofi.id);
    expect(summary).toMatchObject({ count: given.length });
    expect(summary!.until?.getTime()).toBe(new Date(`${local(until)}:00Z`).getTime());

    expect(await overrides.resetPermissions(prisma, owner(), users.kofi.id)).toEqual({
      ended: given.length,
    });
    expect((await accessOf("kofi")).permissions).toEqual(roleAccess("SALES").permissions);
    expect((await overrides.overrideSummaries(prisma)).has(users.kofi.id)).toBe(false);

    const rows = await prisma.auditLog.findMany({
      where: { entityId: users.kofi.id, userId: users.owner.id },
      orderBy: { createdAt: "asc" },
      select: { after: true },
    });
    expect(rows.map((r) => r.after)).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ grantedRole: "MANAGER" }),
        { permissionsReset: true, role: "SALES" },
      ]),
    );
  });
});

describe("effective permissions everywhere", () => {
  let saleId: string;

  beforeAll(async () => {
    const product = await prisma.product.create({
      data: {
        sku: `PO-${run}`,
        name: `Override kettle ${run}`,
        sellingPrice: 5_000,
        costPrice: 3_000,
        createdById: users.owner.id,
      },
    });
    // Stock arrives through a real stock-in, so the ledger matches (other tests check every product).
    await prisma.$transaction((tx) =>
      receiveStock(tx, {
        items: [{ productId: product.id, quantity: 5, unitCost: 3_000 }],
        updateCostPrice: false,
        receivedById: users.owner.id,
      }),
    );
    const sale = await prisma.$transaction((tx) =>
      recordSale(tx, {
        items: [{ productId: product.id, quantity: 1 }],
        soldById: users.ama.id,
        timeZone: TZ,
        paymentMethod: "CASH",
      }),
    );
    saleId = sale.id;
  });

  it("a SALES user given 'Void sales' and reports can void a sale and see reports; without, can't", async () => {
    const range = getPeriodRange("thisMonth", TZ);
    const ctx = async () => ({ ...(await accessOf("ama")), timeZone: TZ });
    const amaActor = async () => ({
      id: users.ama.id,
      ...(await accessOf("ama")),
      ipAddress: null,
    });

    await overrides.resetPermissions(prisma, owner(), users.ama.id);
    await expect(getBestSellers(range, {}, await ctx())).rejects.toBeInstanceOf(ForbiddenError);
    await expect(
      voidSaleAs(prisma, await amaActor(), { saleId, reason: "test" }),
    ).rejects.toBeInstanceOf(ForbiddenError);

    await overrides.savePermissionChanges(
      prisma,
      owner(),
      {
        userId: users.ama.id,
        changes: [
          { permission: "sale.void", enabled: true, until: "" },
          { permission: "report.revenue", enabled: true, until: "" },
        ],
      },
      settings,
    );
    const rows = await getBestSellers(range, {}, await ctx());
    expect(Array.isArray(rows)).toBe(true);
    // Profit stays hidden: report.profit and cost view weren't given.
    expect(rows.every((r) => !("profit" in r) || r.profit === undefined)).toBe(true);
    const voided = await voidSaleAs(prisma, await amaActor(), {
      saleId,
      reason: "Customer changed mind",
    });
    expect(voided.status).toBe("VOIDED");
  });

  it("a Viewer with reports removed is refused on the server", async () => {
    await overrides.savePermissionChanges(
      prisma,
      owner(),
      {
        userId: users.viewer.id,
        changes: [{ permission: "report.revenue", enabled: false, until: "" }],
      },
      settings,
    );
    const ctx = { ...(await accessOf("viewer")), timeZone: TZ };
    await expect(getBestSellers(getPeriodRange("thisMonth", TZ), {}, ctx)).rejects.toBeInstanceOf(
      ForbiddenError,
    );
    await overrides.resetPermissions(prisma, owner(), users.viewer.id);
  });

  it("menus and route guards follow the overrides", async () => {
    await overrides.giveManagerPermissions(
      prisma,
      owner(),
      { userId: users.kofi.id, until: local(inHours(5)) },
      settings,
    );
    const kofi = await accessOf("kofi");
    expect(canAccessPath(kofi, "/reports")).toBe(true);
    expect(canAccessPath(kofi, "/stock/in/new")).toBe(true);
    expect(canAccessPath(kofi, "/admin/audit")).toBe(true);
    expect(canAccessPath(kofi, "/admin/users")).toBe(false);
    const labels = flattenNav(navFor(kofi)).map((l) => l.label);
    expect(labels).toEqual(expect.arrayContaining(["Reports", "Stock-In", "Audit Log"]));

    await overrides.resetPermissions(prisma, owner(), users.kofi.id);
    const back = await accessOf("kofi");
    expect(canAccessPath(back, "/reports")).toBe(false);
    expect(flattenNav(navFor(back)).map((l) => l.label)).not.toContain("Reports");

    // requirePermission reads the session's permissions.
    const s = (permissions: typeof kofi.permissions): Session => ({
      expires: new Date(Date.now() + 3_600_000).toISOString(),
      user: {
        id: users.kofi.id,
        name: "k",
        email: "k@x",
        role: "SALES",
        permissions,
        mustChangePassword: false,
      },
    });
    await expect(
      createRequirePermission(async () => s(kofi.permissions))("sale.void"),
    ).resolves.toBeTruthy();
    await expect(
      createRequirePermission(async () => s(back.permissions))("sale.void"),
    ).rejects.toBeInstanceOf(ForbiddenError);
  });
});

describe("the session picks up changes", () => {
  it("sign-in carries the effective permissions", async () => {
    await overrides.savePermissionChanges(
      prisma,
      owner(),
      { userId: users.kofi.id, changes: [{ permission: "stock.view", enabled: true, until: "" }] },
      settings,
    );
    const result = await authenticate(prisma, {
      email: users.kofi.email,
      password: PASSWORD,
      ipAddress: "203.0.113.31",
    });
    expect(result.ok && result.user.permissions).toContain("stock.view");
    await overrides.resetPermissions(prisma, owner(), users.kofi.id);
  });

  it("within the refresh window: re-read after a minute, and right when an extra ends", async () => {
    const t0 = Date.now();
    const token: JWT = {
      id: users.ama.id,
      name: users.ama.name,
      email: users.ama.email,
      ...roleAccess("SALES"),
      permissionsUntil: null,
      mustChangePassword: false,
      checkedAt: t0,
    };
    await overrides.resetPermissions(prisma, owner(), users.ama.id).catch(() => undefined);
    const ends = inHours(2, new Date(t0));
    await overrides.savePermissionChanges(
      prisma,
      owner(),
      {
        userId: users.ama.id,
        changes: [{ permission: "sale.discount", enabled: true, until: local(ends) }],
      },
      settings,
    );

    // Not due yet: the token is kept as it is (changes apply at the next re-check).
    expect(await refreshSessionToken(prisma, token, { now: t0 + 1_000 })).toBe(token);
    // After the re-check interval the extra arrives, with its end time.
    const fresh = (await refreshSessionToken(prisma, token, { now: t0 + USER_RECHECK_MS + 1 }))!;
    expect(fresh.permissions).toContain("sale.discount");
    const endsAt = new Date(`${local(ends)}:00Z`).getTime();
    expect(fresh.permissionsUntil).toBe(endsAt);
    // At the end time it is re-read immediately, even inside the interval.
    const expired = (await refreshSessionToken(
      prisma,
      { ...fresh, checkedAt: endsAt - 1 },
      { now: endsAt },
    ))!;
    expect(expired.permissions).not.toContain("sale.discount");
    expect(expired.permissionsUntil).toBeNull();
  });
});
