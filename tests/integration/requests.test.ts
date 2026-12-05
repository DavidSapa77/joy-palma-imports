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
 * counts, who may log / list / reply (server-enforced), audited replies,
 * "now in stock" (restock or register from a request), the new-request alert
 * and the requester's replies.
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
const { businessToday } = await import("@/lib/dates");
const { parseRequestListParams } = await import("@/lib/validators/request");
const {
  logRequestAction,
  markRepliesReadAction,
  registerFromRequestAction,
  replyToRequestsAction,
  requestsInStockAction,
} = await import("@/server/actions/requests");
const {
  countPendingRequests,
  listMyReplies,
  listMyRequestsToday,
  listRequestGroups,
  listUnseenRequests,
} = await import("@/server/queries/requests");
const { markRequestSeenAs } = await import("@/server/requests/manage-requests");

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
      status: "PENDING",
      seenAt: null,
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
    expect(group!.statusCounts).toEqual({
      PENDING: 3,
      REVIEWING: 0,
      COMING_SOON: 0,
      IN_STOCK: 0,
      NOT_AVAILABLE: 0,
    });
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
    expect(await keys({ status: "NOT_AVAILABLE" })).not.toContain(`text:air fryer ${run}`);
    expect(await keys({ status: "OPEN" })).toContain(`text:air fryer ${run}`);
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

async function reply(role: Role, values: Parameters<typeof replyToRequestsAction>[0]) {
  actAs(role);
  return replyToRequestsAction(values);
}

const stored = (id: string) => prisma.customerRequest.findUniqueOrThrow({ where: { id } });

describe("replies", () => {
  it("Owner/Manager reply with a status and message: history, expected date and audit rows", async () => {
    const a = await log("SALES", { itemName: `Gas cylinder ${run}` });
    const b = await log("SALES", { itemName: `gas cylinder ${run}` });

    expect(
      await reply("OWNER", {
        requestIds: [a.requestId, b.requestId],
        status: "COMING_SOON",
        message: "Arriving 12 Dec",
        expectedDate: "2026-12-12",
      }),
    ).toMatchObject({ ok: true, replied: 2 });
    expect(
      await reply("MANAGER", {
        requestIds: [b.requestId],
        status: "NOT_AVAILABLE",
        message: "The supplier stopped making it",
      }),
    ).toMatchObject({ ok: true, replied: 1 });

    const sa = await stored(a.requestId);
    expect(sa).toMatchObject({ status: "COMING_SOON" });
    expect(sa.expectedDate?.toISOString().slice(0, 10)).toBe("2026-12-12");
    // Replying counts as opening it: off the dashboard alert.
    expect(sa.seenAt).not.toBeNull();
    expect(await stored(b.requestId)).toMatchObject({
      status: "NOT_AVAILABLE",
      expectedDate: null,
    });

    const history = await prisma.requestReply.findMany({
      where: { requestId: b.requestId },
      orderBy: { createdAt: "asc" },
    });
    expect(history.map((h) => [h.status, h.message, h.createdById, h.automatic])).toEqual([
      ["COMING_SOON", "Arriving 12 Dec", users.OWNER, false],
      ["NOT_AVAILABLE", "The supplier stopped making it", users.MANAGER, false],
    ]);

    const audits = await prisma.auditLog.findMany({
      where: { entityType: "CustomerRequest", entityId: b.requestId, action: "UPDATE" },
    });
    type Snapshot = { status: string; message?: string };
    expect(
      audits
        .map((x) => {
          const before = x.before as Snapshot;
          const after = x.after as Snapshot;
          return `${x.userId} ${before.status}>${after.status} ${after.message}`;
        })
        .sort(),
    ).toEqual(
      [
        `${users.OWNER} PENDING>COMING_SOON Arriving 12 Dec`,
        `${users.MANAGER} COMING_SOON>NOT_AVAILABLE The supplier stopped making it`,
      ].sort(),
    );
  });

  it("only Owner/Manager may reply, mark in stock or register from a request (server)", async () => {
    const r = await log("SALES", { itemName: `Fan ${run}` });
    const product = await prisma.product.create({
      data: {
        name: `Fan model ${run}`,
        sku: `RQ-${run}-F`,
        sellingPrice: 30_000,
        costPrice: 18_000,
        createdById: users.OWNER,
      },
    });
    const form = () => {
      const data = new FormData();
      data.set("name", `Fan ${run}`);
      data.set("unit", "PIECE");
      data.set("sellingPrice", "300");
      data.set("costPrice", "180");
      data.set("startingQuantity", "3");
      data.append("requestIds", r.requestId);
      return data;
    };
    for (const role of ["SALES", "VIEWER"] as const) {
      expect(
        await reply(role, { requestIds: [r.requestId], status: "REVIEWING", message: "Hi" }),
      ).toMatchObject({ ok: false, error: "You don't have permission to do that" });
      expect(
        await requestsInStockAction({
          requestIds: [r.requestId],
          productId: product.id,
          quantity: "5",
          sellingPrice: "300",
        }),
      ).toMatchObject({ ok: false, error: "You don't have permission to do that" });
      expect(await registerFromRequestAction(form())).toMatchObject({
        ok: false,
        error: "You don't have permission to do that",
      });
    }
    // Unknown ids and "Now in stock" through a plain reply are refused.
    expect(
      await reply("OWNER", {
        requestIds: [r.requestId, `missing-${run}`],
        status: "REVIEWING",
        message: "Checking",
      }),
    ).toMatchObject({ ok: false });
    expect(
      await reply("OWNER", {
        requestIds: [r.requestId],
        status: "IN_STOCK" as "REVIEWING",
        message: "Here",
      }),
    ).toMatchObject({ ok: false });
    expect(await stored(r.requestId)).toMatchObject({ status: "PENDING", productId: null });
    expect(await prisma.requestReply.count({ where: { requestId: r.requestId } })).toBe(0);
    expect(await prisma.product.count({ where: { name: `Fan ${run}` } })).toBe(0);
  });

  it("the requester sees only their own replies; read once shown", async () => {
    const mine = await log("SALES", { itemName: `Torch ${run}` });
    const other = await log("MANAGER", { itemName: `Torch ${run}` });
    await reply("OWNER", {
      requestIds: [mine.requestId, other.requestId],
      status: "REVIEWING",
      message: "Looking for a supplier",
    });

    const rows = await listMyReplies(users.SALES);
    const ids = rows.map((r) => r.id);
    expect(ids).toContain(mine.requestId);
    expect(ids).not.toContain(other.requestId);
    expect(rows.find((r) => r.id === mine.requestId)).toMatchObject({
      status: "REVIEWING",
      unread: true,
      reply: { message: "Looking for a supplier", byName: `OWNER ${run}`, automatic: false },
    });

    // Marking another person's request as read does nothing.
    actAs("SALES");
    expect(
      await markRepliesReadAction({ requestIds: [mine.requestId, other.requestId] }),
    ).toMatchObject({ ok: true, marked: 1 });
    expect((await stored(other.requestId)).replyReadAt).toBeNull();
    expect((await listMyReplies(users.SALES)).find((r) => r.id === mine.requestId)?.unread).toBe(
      false,
    );
    // A newer reply is unread again.
    await reply("MANAGER", {
      requestIds: [mine.requestId],
      status: "COMING_SOON",
      message: "Ordered",
    });
    expect((await listMyReplies(users.SALES)).find((r) => r.id === mine.requestId)?.unread).toBe(
      true,
    );
  });
});

describe("now in stock", () => {
  it("register from request: creates the product with stock, links the requests, sends the message", async () => {
    const a = await log("SALES", { itemName: `Air fryer ${run}`, quantityWanted: 2 });
    const b = await log("MANAGER", { itemName: `air fryer ${run}` });
    const data = new FormData();
    data.set("name", `Air fryer ${run}`);
    data.set("unit", "PIECE");
    data.set("sellingPrice", "850");
    data.set("costPrice", "600");
    data.set("startingQuantity", "6");
    data.set("description", "4.5 L");
    data.append("requestIds", a.requestId);
    data.append("requestIds", b.requestId);

    actAs("SALES");
    expect(await registerFromRequestAction(data)).toMatchObject({ ok: false });
    actAs("OWNER");
    const result = await registerFromRequestAction(data);
    if (!result.ok) throw new Error(result.error);
    const message = `Air fryer ${run} is now in stock — 6 available at ₵850.00. You can start selling it.`;
    expect(result.message).toBe(message);

    const product = await prisma.product.findUniqueOrThrow({ where: { id: result.productId } });
    expect(product).toMatchObject({ quantityInStock: 6, sellingPrice: 85_000, costPrice: 60_000 });
    for (const id of [a.requestId, b.requestId]) {
      expect(await stored(id)).toMatchObject({ status: "IN_STOCK", productId: product.id });
    }
    const sent = await prisma.requestReply.findFirstOrThrow({ where: { requestId: a.requestId } });
    expect(sent).toMatchObject({
      status: "IN_STOCK",
      message,
      automatic: true,
      createdById: users.OWNER,
    });
    // The Sales person sees it, and the item can be sold (in the catalogue with stock).
    expect((await listMyReplies(users.SALES)).find((r) => r.id === a.requestId)).toMatchObject({
      status: "IN_STOCK",
      unread: true,
      reply: { message },
    });
    // The group is now the product's.
    const keys = (await groupsFor("OWNER")).groups.map((g) => g.key);
    expect(keys).toContain(`product:${product.id}`);
    expect(keys).not.toContain(`text:air fryer ${run}`);
  });

  it("register from request needs a quantity arriving; nothing is saved without it", async () => {
    const r = await log("SALES", { itemName: `Heater ${run}` });
    const data = new FormData();
    data.set("name", `Heater ${run}`);
    data.set("unit", "PIECE");
    data.set("sellingPrice", "500");
    data.set("costPrice", "300");
    data.append("requestIds", r.requestId);
    actAs("MANAGER");
    expect(await registerFromRequestAction(data)).toMatchObject({
      ok: false,
      fieldErrors: { startingQuantity: "Enter how many arrived (at least 1)" },
    });
    expect(await prisma.product.count({ where: { name: `Heater ${run}` } })).toBe(0);
    expect(await stored(r.requestId)).toMatchObject({ status: "PENDING" });
  });

  it("a linked product is restocked (and repriced) in the same step", async () => {
    const product = await prisma.product.create({
      data: {
        name: `Toaster ${run}`,
        sku: `RQ-${run}-T`,
        sellingPrice: 20_000,
        costPrice: 12_000,
        createdById: users.OWNER,
      },
    });
    const r = await log("SALES", { productId: product.id });
    actAs("MANAGER");
    // Nothing on the shelf and nothing arriving: refused.
    expect(
      await requestsInStockAction({
        requestIds: [r.requestId],
        productId: product.id,
        quantity: "",
        sellingPrice: "200",
      }),
    ).toMatchObject({ ok: false, fieldErrors: { quantity: "Enter how many arrived" } });
    const result = await requestsInStockAction({
      requestIds: [r.requestId],
      productId: product.id,
      quantity: "4",
      sellingPrice: "210",
    });
    expect(result).toMatchObject({
      ok: true,
      message: `Toaster ${run} is now in stock — 4 available at ₵210.00. You can start selling it.`,
    });
    expect(await prisma.product.findUniqueOrThrow({ where: { id: product.id } })).toMatchObject({
      quantityInStock: 4,
      sellingPrice: 21_000,
    });
    expect(
      await prisma.stockIn.count({ where: { items: { some: { productId: product.id } } } }),
    ).toBe(1);
    expect(await stored(r.requestId)).toMatchObject({ status: "IN_STOCK" });
  });
});

describe("new request alert", () => {
  it("lists unseen requests for Owner/Manager and clears when one is opened", async () => {
    const r = await log("SALES", { itemName: `Rice cooker alert ${run}`, quantityWanted: 2 });
    const unseen = await listUnseenRequests(roleAccess("OWNER"), 500);
    expect(unseen.rows.find((x) => x.id === r.requestId)).toMatchObject({
      itemName: `Rice cooker alert ${run}`,
      quantityWanted: 2,
      loggedByName: `SALES ${run}`,
    });
    expect(unseen.total).toBeGreaterThanOrEqual(1);
    expect(await countPendingRequests(roleAccess("MANAGER"))).toBeGreaterThanOrEqual(1);
    expect(await countPendingRequests(roleAccess("SALES"))).toBe(0);
    expect(await countPendingRequests(roleAccess("VIEWER"))).toBe(0);
    expect(await rejection(listUnseenRequests(roleAccess("SALES")))).toBeInstanceOf(ForbiddenError);
    expect(
      await rejection(
        markRequestSeenAs(prisma, { ...roleAccess("SALES"), id: users.SALES }, r.requestId),
      ),
    ).toBeInstanceOf(ForbiddenError);

    // The Manager opens it: gone from the alert (for the Owner too), still pending.
    expect(
      await markRequestSeenAs(prisma, { ...roleAccess("MANAGER"), id: users.MANAGER }, r.requestId),
    ).toBe(true);
    expect(
      await markRequestSeenAs(prisma, { ...roleAccess("OWNER"), id: users.OWNER }, r.requestId),
    ).toBe(false);
    const after = await listUnseenRequests(roleAccess("OWNER"), 500);
    expect(after.rows.map((x) => x.id)).not.toContain(r.requestId);
    expect(after.total).toBe(unseen.total - 1);
    expect(await stored(r.requestId)).toMatchObject({ status: "PENDING" });
    // ?request=<id> shows that request's group, whatever else is filtered.
    const { groups } = await groupsFor("OWNER", { request: r.requestId, status: "IN_STOCK" });
    expect(groups.map((g) => g.key)).toEqual([`text:rice cooker alert ${run}`]);
  });
});
