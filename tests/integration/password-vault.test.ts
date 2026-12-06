import { randomBytes, randomUUID } from "node:crypto";

import { PrismaClient, type Role } from "@prisma/client";
import type { Session } from "next-auth";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { getTestDatabaseUrl } from "./test-env";
import { roleAccess } from "@/lib/permissions";

/**
 * Owner can view staff passwords (Activity 7b), against the test database
 * with a mocked session: what is stored (never for an Owner), Show password
 * (Owner only, re-enter own password, rate-limited, audited without the
 * password), the feature off without a key, and no password anywhere else.
 */

const testUrl = getTestDatabaseUrl();
process.env.DATABASE_URL = testUrl;

const mocks = vi.hoisted(() => ({ session: null as Session | null, ip: "203.0.113.50" }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/auth", () => ({
  auth: vi.fn(async () => mocks.session),
  clientIp: () => mocks.ip,
}));
vi.mock("next/cache", () => ({
  unstable_cache:
    <A extends unknown[], R>(fn: (...args: A) => Promise<R>) =>
    (...args: A) =>
      fn(...args),
  revalidateTag: vi.fn(),
  revalidatePath: vi.fn(),
}));
vi.mock("next/headers", () => ({ headers: async () => new Headers() }));

const actions = await import("@/server/actions/users");
const { listUsers } = await import("@/server/queries/users");
const { makeFormatters } = await import("@/lib/formatters");
const { hashPassword } = await import("@/lib/password");
const { decryptPassword, getVaultKey } = await import("@/lib/password-vault");
const { authenticate, LOGIN_MAX_FAILURES } = await import("@/server/auth/authenticate");
const { changeOwnPassword } = await import("@/server/auth/change-password");

const OWNER_PASSWORD = "Owner-Own-Pass-1";
const run = randomUUID().slice(0, 8);
let prisma: PrismaClient;
let ownerHash: string;
let ipCounter = 0;
const email = (label: string) => `vault-${label}-${run}-${randomUUID().slice(0, 6)}@test.local`;
/** A fresh IP per test, so the rate-limit counters never interfere. */
const freshIp = () => `198.51.${run.length}.${++ipCounter}`;

async function makeUser(role: Role) {
  return prisma.user.create({
    data: {
      name: `Vault ${role} ${run}`,
      email: email(role.toLowerCase()),
      passwordHash: ownerHash,
      role,
    },
  });
}

function actAs(user: { id: string; name: string; email: string; role: Role }, role = user.role) {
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

/** The Owner adds a Sales user with a known password; returns the new id. */
async function addStaff(password: string, role: Role = "SALES") {
  const result = await actions.createUserAction({
    name: `Staff ${run}`,
    email: email("staff"),
    role,
    password,
  });
  if (!result.ok) throw new Error(result.error);
  return result.userId;
}

const vaultOf = async (id: string) =>
  (await prisma.user.findUniqueOrThrow({ where: { id }, select: { passwordVault: true } }))
    .passwordVault;

beforeAll(async () => {
  prisma = new PrismaClient({ datasourceUrl: testUrl });
  ownerHash = await hashPassword(OWNER_PASSWORD);
});

afterAll(async () => {
  await prisma.$disconnect();
});

beforeEach(() => {
  process.env.PASSWORD_VAULT_KEY = randomBytes(32).toString("base64");
  mocks.session = null;
  mocks.ip = freshIp();
});

describe("what is stored", () => {
  it("staff: an encrypted copy on create and on reset, readable with the key; sign-in unchanged", async () => {
    const owner = await makeUser("OWNER");
    actAs(owner);
    const id = await addStaff("Staff-First-Pass");
    const key = getVaultKey()!;

    const stored = await vaultOf(id);
    expect(stored).toMatch(/^v1\./);
    expect(stored).not.toContain("Staff-First-Pass");
    expect(decryptPassword(stored!, id, key)).toBe("Staff-First-Pass");

    expect(
      await actions.resetPasswordAction({ userId: id, password: "Staff-Second-Pass" }),
    ).toMatchObject({ ok: true });
    expect(decryptPassword((await vaultOf(id))!, id, key)).toBe("Staff-Second-Pass");

    // Sign-in still uses the bcrypt hash.
    const user = await prisma.user.findUniqueOrThrow({ where: { id } });
    expect(
      await authenticate(prisma, {
        email: user.email,
        password: "Staff-Second-Pass",
        ipAddress: freshIp(),
      }),
    ).toMatchObject({ ok: true });
  });

  it("an Owner's password is never stored: create, reset, own change, promotion — and the database refuses it", async () => {
    const owner = await makeUser("OWNER");
    actAs(owner);
    const newOwner = await addStaff("New-Owner-Pass-1", "OWNER");
    expect(await vaultOf(newOwner)).toBeNull();
    expect(
      await actions.resetPasswordAction({ userId: newOwner, password: "New-Owner-Pass-2" }),
    ).toMatchObject({ ok: true });
    expect(await vaultOf(newOwner)).toBeNull();

    // A manager with a stored copy who is made Owner loses it.
    const manager = await addStaff("Manager-Pass-1", "MANAGER");
    expect(await vaultOf(manager)).not.toBeNull();
    const row = await prisma.user.findUniqueOrThrow({ where: { id: manager } });
    expect(
      await actions.updateUserAction({ userId: manager, name: row.name, role: "OWNER" }),
    ).toEqual({ ok: true });
    expect(await vaultOf(manager)).toBeNull();

    // The Owner's own change on the Account page stores nothing.
    expect(
      await changeOwnPassword(prisma, {
        userId: owner.id,
        currentPassword: OWNER_PASSWORD,
        newPassword: "Owner-Changed-Pass",
        confirmPassword: "Owner-Changed-Pass",
      }),
    ).toEqual({ ok: true });
    expect(await vaultOf(owner.id)).toBeNull();

    await expect(
      prisma.user.update({ where: { id: owner.id }, data: { passwordVault: "v1.x.y.z" } }),
    ).rejects.toThrow(/user_owner_no_password_vault/);
  });

  it("without a key nothing is stored, and a reset clears an older copy", async () => {
    const owner = await makeUser("OWNER");
    actAs(owner);
    const id = await addStaff("Staff-Kept-Pass-1");
    expect(await vaultOf(id)).not.toBeNull();

    delete process.env.PASSWORD_VAULT_KEY;
    expect(
      await actions.resetPasswordAction({ userId: id, password: "Staff-Keyless-1" }),
    ).toMatchObject({ ok: true });
    expect(await vaultOf(id)).toBeNull(); // never the old password
    const other = await addStaff("Staff-Keyless-2");
    expect(await vaultOf(other)).toBeNull();
  });
});

describe("Show password", () => {
  it("Owner re-enters her password, gets it back; one audit row without the password", async () => {
    const owner = await makeUser("OWNER");
    actAs(owner);
    const id = await addStaff("Shown-To-Owner-1");

    const result = await actions.showPasswordAction({ userId: id, ownerPassword: OWNER_PASSWORD });
    expect(result).toEqual({ ok: true, name: `Staff ${run}`, password: "Shown-To-Owner-1" });

    const audits = await prisma.auditLog.findMany({
      where: { entityId: id, action: "PASSWORD_VIEW" },
    });
    expect(audits).toHaveLength(1);
    expect(audits[0]).toMatchObject({ userId: owner.id, entityType: "User", ipAddress: mocks.ip });
    expect(JSON.stringify(audits)).not.toContain("Shown-To-Owner-1");
  });

  it.each(["MANAGER", "SALES", "VIEWER"] as const)("%s is refused on the server", async (role) => {
    const owner = await makeUser("OWNER");
    actAs(owner);
    const id = await addStaff("Not-For-You-1");
    const actor = await makeUser(role);
    actAs(actor);
    const result = await actions.showPasswordAction({ userId: id, ownerPassword: OWNER_PASSWORD });
    expect(result).toEqual({ ok: false, error: "You don't have permission to do that" });
    // A stale session that still says OWNER doesn't help: the database role is checked.
    actAs(actor, "OWNER");
    const stale = await actions.showPasswordAction({ userId: id, ownerPassword: OWNER_PASSWORD });
    expect(stale.ok).toBe(false);
    expect(JSON.stringify([result, stale])).not.toContain("Not-For-You-1");
    expect(await prisma.auditLog.count({ where: { entityId: id, action: "PASSWORD_VIEW" } })).toBe(
      0,
    );
  });

  it("a wrong Owner password is refused, then rate-limited like sign-in (without locking sign-in)", async () => {
    const owner = await makeUser("OWNER");
    actAs(owner);
    const id = await addStaff("Rate-Limited-1");

    for (let i = 0; i < LOGIN_MAX_FAILURES; i++) {
      const wrong = await actions.showPasswordAction({ userId: id, ownerPassword: `guess-${i}` });
      expect(wrong).toEqual({
        ok: false,
        error: "That isn't your password",
        fieldErrors: { ownerPassword: "That isn't your password" },
      });
    }
    // Now even the right password is blocked for a while.
    const blocked = await actions.showPasswordAction({ userId: id, ownerPassword: OWNER_PASSWORD });
    expect(blocked).toMatchObject({
      ok: false,
      fieldErrors: { ownerPassword: expect.stringMatching(/Too many wrong passwords/) },
    });
    expect(JSON.stringify(blocked)).not.toContain("Rate-Limited-1");
    expect(await prisma.auditLog.count({ where: { entityId: id, action: "PASSWORD_VIEW" } })).toBe(
      0,
    );

    // Signing in is a separate counter.
    expect(
      await authenticate(prisma, {
        email: owner.email,
        password: OWNER_PASSWORD,
        ipAddress: mocks.ip,
      }),
    ).toMatchObject({ ok: true });
    // From another IP the Owner can still confirm.
    mocks.ip = freshIp();
    expect(
      await actions.showPasswordAction({ userId: id, ownerPassword: OWNER_PASSWORD }),
    ).toMatchObject({ ok: true });
  });

  it("not stored, unreadable with another key, Owner targets, and the feature off: clear messages", async () => {
    const owner = await makeUser("OWNER");
    actAs(owner);
    const legacy = await makeUser("SALES"); // created before Activity 7b
    expect(
      await actions.showPasswordAction({ userId: legacy.id, ownerPassword: OWNER_PASSWORD }),
    ).toEqual({
      ok: false,
      error: "Password not stored — reset it once to make it viewable.",
    });

    const id = await addStaff("Old-Key-Pass-1");
    process.env.PASSWORD_VAULT_KEY = randomBytes(32).toString("base64"); // key changed
    expect(
      await actions.showPasswordAction({ userId: id, ownerPassword: OWNER_PASSWORD }),
    ).toMatchObject({
      ok: false,
      error: expect.stringMatching(/can't be read with the current key/),
    });

    const otherOwner = await makeUser("OWNER");
    expect(
      await actions.showPasswordAction({ userId: otherOwner.id, ownerPassword: OWNER_PASSWORD }),
    ).toMatchObject({
      ok: false,
      error: "An Owner's password is never stored.",
    });

    delete process.env.PASSWORD_VAULT_KEY;
    expect(await actions.showPasswordAction({ userId: id, ownerPassword: OWNER_PASSWORD })).toEqual(
      {
        ok: false,
        error: "Showing passwords is turned off: PASSWORD_VAULT_KEY is not set on the server.",
      },
    );
  });

  it("the password appears nowhere else: users list, other action results, audit rows", async () => {
    const owner = await makeUser("OWNER");
    actAs(owner);
    const secret = `Only-In-Dialog-${run}`;
    const created = await actions.createUserAction({
      name: `Hidden ${run}`,
      email: email("hidden"),
      role: "SALES",
      password: secret,
    });
    if (!created.ok) throw new Error(created.error);
    const reset = await actions.resetPasswordAction({
      userId: created.userId,
      password: `${secret}-2`,
    });
    const stored = (await vaultOf(created.userId))!;

    const users = await listUsers(
      roleAccess("OWNER"),
      makeFormatters({ timeZone: "Africa/Accra" }),
    );
    const row = users.find((u) => u.id === created.userId);
    expect(row).toMatchObject({ passwordStored: true });
    expect(row).not.toHaveProperty("passwordVault");
    const audits = await prisma.auditLog.findMany({ where: { entityId: created.userId } });
    const everything = JSON.stringify([created, reset, users, audits]);
    for (const leak of [secret, `${secret}-2`, stored]) expect(everything).not.toContain(leak);
  });
});
