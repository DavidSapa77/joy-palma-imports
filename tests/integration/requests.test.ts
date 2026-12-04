import { randomUUID } from "node:crypto";

import { PrismaClient, type Role } from "@prisma/client";
import type { Session } from "next-auth";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { TEST_TIME_ZONE, pinTestTimeZone } from "./business-zone";
import { getTestDatabaseUrl } from "./test-env";
import { roleAccess } from "@/lib/permissions";

/**
 * Customer requests (Task 7.1, UI spec §4.12) against the test database:
 * logging (trimmed names, linked products of any status), grouping and
 * counts, who may log / list / manage (server-enforced), audited status
 * changes.
 */

const testUrl = getTestDatabaseUrl();
process.env.DATABASE_URL = testUrl;

const mocks = vi.hoisted(() => ({ session: null as Session | null }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/auth", () => ({
  auth: vi.fn(async () => mocks.session),
  clientIp: () => "203.0.113.9",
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

const { ForbiddenError } = await import("@/lib/permissions");
const { businessToday } = await import("@/lib/stock-in-rules");
const { parseRequestListParams } = await import("@/lib/validators/request");
const { logRequestAction, setRequestStatusAction } = await import("@/server/actions/requests");
const { listMyRequestsToday, listRequestGroups } = await import("@/server/queries/requests");

let prisma: PrismaClient;
const run = randomUUID().slice(0, 8);
// A zone where it's midday now, so "today" can't change during the run.
const TZ = TEST_TIME_ZONE;
pinTestTimeZone(testUrl);
const users = {} as Record<Role, string>;

function actAs(role: Role) {
  mocks.session = {
    expires: new Date(Date.now() + 3_600_000).toISOString(),
    user: {
      id: users[role],
      name: role,
      email: `${role}@test.local`,
      role,
      permissions: roleAccess(role).permissions,
      mustChangePassword: false,
    },
  };
}

const today = () => businessToday(new Date(), TZ);
const groupsFor = async (role: Role, raw: Record<string, string> = {}) =>
  listRequestGroups(parseRequestListParams(raw, { today: today() }), {
    ...roleAccess(role),
    timeZone: TZ,
    today: today(),
  });

/** Logs a request as `role` through the action; fails the test if it is refused. */
async function log(role: Role, values: Parameters<typeof logRequestAction>[0]) {
  actAs(role);
  const result = await logRequestAction(values);
  if (!result.ok) throw new Error(`log refused: ${result.error}`);
  return result;
}

async function rejection(promise: Promise<unknown>) {
  try {
    await promise;
  } catch (error) {
    return error;
  }
  throw new Error("Expected a rejection");
}

beforeAll(async () => {
  prisma = new PrismaClient({ datasourceUrl: testUrl });
  for (const role of ["OWNER", "MANAGER", "SALES", "VIEWER"] as const) {
    users[role] = (
      await prisma.user.create({
        data: {
          name: `${role} ${run}`,
          email: `rq-${role.toLowerCase()}-${run}@test.local`,
          passwordHash: "x",
          role,
          mustChangePassword: false,
        },
      })
    ).id;
  }
});

afterAll(async () => {
  await prisma.$disconnect();
});

beforeEach(() => {
  mocks.session = null;
});

describe("logging a request", () => {
  it("Sales Staff log free text (stored trimmed) with an audit row", async () => {
    const result = await log("SALES", {
      itemName: `   Solar  fan ${run}  `,
      quantityWanted: 2,
      note: " white ",
    });
    expect(result.itemName).toBe(`Solar fan ${run}`);
    const stored = await prisma.customerRequest.findUniqueOrThrow({
      where: { id: result.requestId },
    });
    expect(stored).toMatchObject({
      itemName: `Solar fan ${run}`,
      productId: null,
      quantityWanted: 2,
      note: "white",
      status: "OPEN",
      loggedById: users.SALES,
    });
    const audit = await prisma.auditLog.findFirstOrThrow({
      where: { entityType: "CustomerRequest", entityId: result.requestId, action: "CREATE" },
    });
    expect(audit).toMatchObject({ userId: users.SALES, ipAddress: "203.0.113.9" });
  });

  it("a chosen product is linked and named from the database, archived ones too", async () => {
    const product = await prisma.product.create({
      data: {
        name: `Kettle ${run}`,
        sku: `RQ-${run}-1`,
        sellingPrice: 15_000,
        costPrice: 9_000,
        isArchived: true,
        createdById: users.OWNER,
      },
    });
    const result = await log("SALES", { productId: product.id, itemName: "something else" });
    expect(result).toMatchObject({ itemName: `Kettle ${run}`, inStock: null });
    expect(
      await prisma.customerRequest.findUniqueOrThrow({ where: { id: result.requestId } }),
    ).toMatchObject({ productId: product.id, itemName: `Kettle ${run}` });
  });

  it("reports stock for an in-stock product (for 'record a sale instead?')", async () => {
    const product = await prisma.product.create({
      data: {
        name: `Iron ${run}`,
        sku: `RQ-${run}-2`,
        sellingPrice: 20_000,
        costPrice: 12_000,
        quantityInStock: 7,
        createdById: users.OWNER,
      },
    });
    // Stock only ever comes from movements (the ledger checks in other tests rely on it).
    await prisma.stockMovement.create({
      data: {
        productId: product.id,
        type: "STOCK_IN",
        quantityChange: 7,
        balanceAfter: 7,
        referenceId: `seed-${run}-iron`,
        userId: users.OWNER,
        occurredAt: new Date(),
      },
    });
    expect(await log("OWNER", { productId: product.id })).toMatchObject({ inStock: 7 });
  });

  it("refuses an empty item, an unknown product and roles without request.create", async () => {
    actAs("SALES");
    expect(await logRequestAction({ itemName: "   " })).toMatchObject({
      ok: false,
      fieldErrors: { itemName: "What did the customer ask for?" },
    });
    expect(await logRequestAction({ productId: `missing-${run}` })).toMatchObject({ ok: false });
    actAs("VIEWER");
    expect(await logRequestAction({ itemName: `Viewer item ${run}` })).toMatchObject({
      ok: false,
      error: "You don't have permission to do that",
    });
    mocks.session = null;
    expect(await logRequestAction({ itemName: `Anon item ${run}` })).toMatchObject({ ok: false });
    expect(
      await prisma.customerRequest.count({ where: { itemName: { contains: `item ${run}` } } }),
    ).toBe(0);
  });

  it("'My requests today' shows the user's own requests only", async () => {
    await log("SALES", { itemName: `Mine ${run}` });
    await log("MANAGER", { itemName: `Not mine ${run}` });
    const mine = await listMyRequestsToday(users.SALES, { timeZone: TZ });
    expect(mine.map((r) => r.itemName)).toContain(`Mine ${run}`);
    expect(mine.map((r) => r.itemName)).not.toContain(`Not mine ${run}`);
  });
});

describe("grouped list", () => {
  it('groups "Rice cooker" variants with counts, quantities and dates', async () => {
    await log("SALES", { itemName: `Rice cooker ${run}`, quantityWanted: 2 });
    await log("SALES", { itemName: ` rice Cooker ${run} `, quantityWanted: 3 });
    await log("MANAGER", { itemName: `RICE  COOKER ${run}` });

    const { groups } = await groupsFor("VIEWER");
    const group = groups.find((g) => g.key === `text:rice cooker ${run}`);
    expect(group).toMatchObject({ times: 3, quantityWanted: 5, product: null });
    expect(group!.statusCounts).toEqual({ OPEN: 3, FULFILLED: 0, DISMISSED: 0 });
    expect(group!.firstAt <= group!.lastAt).toBe(true);
    expect(group!.requests.map((r) => r.loggedByName).sort()).toEqual(
      [`MANAGER ${run}`, `SALES ${run}`, `SALES ${run}`].sort(),
    );
  });

  it("filters by catalogue, status and date", async () => {
    const product = await prisma.product.create({
      data: {
        name: `Blender ${run}`,
        sku: `RQ-${run}-3`,
        sellingPrice: 32_000,
        costPrice: 21_000,
        createdById: users.OWNER,
      },
    });
    await log("SALES", { productId: product.id });
    await log("SALES", { itemName: `Air fryer ${run}` });
    const keys = async (raw: Record<string, string>) =>
      (await groupsFor("OWNER", raw)).groups.map((g) => g.key);

    expect(await keys({ catalogue: "in" })).toContain(`product:${product.id}`);
    expect(await keys({ catalogue: "in" })).not.toContain(`text:air fryer ${run}`);
    expect(await keys({ catalogue: "out" })).toContain(`text:air fryer ${run}`);
    expect(await keys({ catalogue: "out" })).not.toContain(`product:${product.id}`);
    expect(await keys({ status: "DISMISSED" })).not.toContain(`text:air fryer ${run}`);
    expect(await keys({ from: today(), to: today() })).toContain(`text:air fryer ${run}`);
    expect(await keys({ to: "2020-01-01" })).not.toContain(`text:air fryer ${run}`);
    // One item's group (links from the Most Requested report).
    expect(await keys({ item: `text:air fryer ${run}` })).toEqual([`text:air fryer ${run}`]);
    expect(await keys({ item: `product:${product.id}` })).toEqual([`product:${product.id}`]);
    expect(await keys({ item: "text:nothing like this" })).toEqual([]);
    // A bad date is ignored, not a crash.
    expect(await keys({ from: "2026-02-30" })).toContain(`text:air fryer ${run}`);
  });

  it("Sales Staff can't read the list (server)", async () => {
    expect(await rejection(groupsFor("SALES"))).toBeInstanceOf(ForbiddenError);
  });
});

describe("status changes", () => {
  it("Owner/Manager mark a group fulfilled, dismiss one, reopen; every change is audited", async () => {
    const a = await log("SALES", { itemName: `Gas cylinder ${run}` });
    const b = await log("SALES", { itemName: `gas cylinder ${run}` });

    actAs("OWNER");
    expect(
      await setRequestStatusAction({ requestIds: [a.requestId, b.requestId], status: "FULFILLED" }),
    ).toMatchObject({ ok: true, changed: 2, total: 2 });
    actAs("MANAGER");
    expect(
      await setRequestStatusAction({ requestIds: [b.requestId], status: "DISMISSED" }),
    ).toMatchObject({ ok: true, changed: 1 });
    // Already in that status: nothing changes, nothing is audited.
    expect(
      await setRequestStatusAction({ requestIds: [b.requestId], status: "DISMISSED" }),
    ).toMatchObject({ ok: true, changed: 0 });
    expect(
      await setRequestStatusAction({ requestIds: [a.requestId], status: "OPEN" }),
    ).toMatchObject({ ok: true, changed: 1 });

    const group = (await groupsFor("OWNER")).groups.find(
      (g) => g.key === `text:gas cylinder ${run}`,
    );
    expect(group?.statusCounts).toEqual({ OPEN: 1, FULFILLED: 0, DISMISSED: 1 });

    const audits = await prisma.auditLog.findMany({
      where: {
        entityType: "CustomerRequest",
        entityId: { in: [a.requestId, b.requestId] },
        action: "UPDATE",
      },
    });
    // Rows written in one transaction share a timestamp, so compare them unordered.
    type Snapshot = { itemName: string; status: string };
    const rows = audits
      .map((x) => {
        const before = x.before as Snapshot;
        const after = x.after as Snapshot;
        return `${x.entityId} ${x.userId} ${before.status}>${after.status} ${after.itemName}`;
      })
      .sort();
    expect(rows).toEqual(
      [
        `${a.requestId} ${users.OWNER} OPEN>FULFILLED Gas cylinder ${run}`,
        `${b.requestId} ${users.OWNER} OPEN>FULFILLED gas cylinder ${run}`,
        `${b.requestId} ${users.MANAGER} FULFILLED>DISMISSED gas cylinder ${run}`,
        `${a.requestId} ${users.MANAGER} FULFILLED>OPEN Gas cylinder ${run}`,
      ].sort(),
    );
  });

  it("Sales Staff and Viewers can't change statuses (server); unknown ids are refused", async () => {
    const r = await log("SALES", { itemName: `Fan ${run}` });
    for (const role of ["SALES", "VIEWER"] as const) {
      actAs(role);
      expect(
        await setRequestStatusAction({ requestIds: [r.requestId], status: "FULFILLED" }),
      ).toMatchObject({ ok: false, error: "You don't have permission to do that" });
    }
    actAs("OWNER");
    expect(
      await setRequestStatusAction({
        requestIds: [r.requestId, `missing-${run}`],
        status: "FULFILLED",
      }),
    ).toMatchObject({ ok: false });
    expect(
      (await prisma.customerRequest.findUniqueOrThrow({ where: { id: r.requestId } })).status,
    ).toBe("OPEN");
  });
});
