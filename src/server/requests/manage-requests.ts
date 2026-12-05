import type { PrismaClient, RequestStatus } from "@prisma/client";

import { logAudit } from "@/lib/audit";
import type { TransactionClient } from "@/lib/counters";
import { formatMoney } from "@/lib/money";
import { type Access, assertCan } from "@/lib/permissions";
import { cleanItemName, inStockMessage } from "@/lib/request-rules";
import type {
  LogRequestData,
  ReplyRequestData,
  RequestInStockData,
} from "@/lib/validators/request";
import { ActionError } from "@/server/action-runner";
import { restockInTransaction } from "@/server/stock/restock";

/**
 * Customer requests (PRD F5, UI spec §4.12), each in one transaction with its
 * audit row.
 *
 * - logRequestAs (request.create — Sales Staff included): a chosen product
 *   (any status, archived too) is linked and its name copied from the
 *   database; otherwise the typed text is stored, trimmed.
 * - replyToRequestsAs / requestsInStockAs / markInStockInTransaction
 *   (request.manage — Owner, Manager): a reply (status + message) stored in
 *   the request's reply history, one audit row per request. "Now in stock"
 *   reuses Restock or product create and sends an automatic message.
 * - markRequestSeenAs (request.manage): off the dashboard alert.
 * - markRepliesReadAs (request.create): the requester saw their replies.
 */

/** Who does it: their role and effective permissions (role + overrides). */
export type RequestActor = Access & { id: string; ipAddress?: string | null };

export async function logRequestAs(
  db: PrismaClient,
  actor: RequestActor,
  data: LogRequestData,
  { now = new Date() }: { now?: Date } = {},
) {
  assertCan(actor, "request.create");

  return db.$transaction(async (tx) => {
    let product: { id: string; name: string; quantityInStock: number; isArchived: boolean } | null =
      null;
    if (data.productId) {
      product = await tx.product.findUnique({
        where: { id: data.productId },
        select: { id: true, name: true, quantityInStock: true, isArchived: true },
      });
      if (!product) {
        throw new ActionError(
          "PRODUCT_NOT_FOUND",
          "That product no longer exists. Type what the customer asked for instead.",
          "itemName",
        );
      }
    }
    const itemName = product ? product.name : cleanItemName(data.itemName);
    if (!itemName) {
      throw new ActionError("ITEM_REQUIRED", "What did the customer ask for?", "itemName");
    }

    const request = await tx.customerRequest.create({
      data: {
        productId: product?.id ?? null,
        itemName,
        quantityWanted: data.quantityWanted,
        note: data.note,
        requestedAt: now,
        loggedById: actor.id,
      },
    });

    await logAudit(tx, {
      userId: actor.id,
      action: "CREATE",
      entityType: "CustomerRequest",
      entityId: request.id,
      after: {
        itemName: request.itemName,
        productId: request.productId,
        quantityWanted: request.quantityWanted,
        note: request.note,
        status: request.status,
      },
      ipAddress: actor.ipAddress,
    });

    return { request, product };
  });
}

/** Owner/Manager reply to one or more requests: status + message (+ expected date), with history and audit. */
export async function replyToRequestsAs(
  db: PrismaClient,
  actor: RequestActor,
  data: ReplyRequestData,
  { now = new Date() }: { now?: Date } = {},
) {
  assertCan(actor, "request.manage");
  return db.$transaction(async (tx) => {
    const requests = await loadForReply(tx, data.requestIds);
    const expectedDate = data.expectedDate ? new Date(`${data.expectedDate}T00:00:00Z`) : null;
    for (const r of requests) {
      await addReply(tx, actor, r, {
        status: data.status,
        message: data.message,
        expectedDate,
        automatic: false,
        now,
      });
    }
    return { replied: requests.length };
  });
}

/**
 * "Now in stock" for requests linked to a product (or about to be linked to
 * one): reuses Restock in the same transaction, links every request to the
 * product and sends the requester the automatic message.
 */
export async function requestsInStockAs(
  db: PrismaClient,
  actor: RequestActor,
  data: RequestInStockData,
  { now = new Date(), timeZone, symbol }: { now?: Date; timeZone?: string; symbol?: string } = {},
) {
  assertCan(actor, "request.manage");
  assertCan(actor, "stock.in");
  return db.$transaction(async (tx) => {
    const restocked = await restockInTransaction(
      tx,
      actor,
      {
        productId: data.productId,
        quantity: data.quantity,
        sellingPrice: data.sellingPrice,
        note: null,
      },
      { now, timeZone },
    );
    if (restocked.product.quantityInStock < 1) {
      throw new ActionError("NONE_IN_STOCK", "Enter how many arrived", "quantity");
    }
    const message = await markInStockInTransaction(tx, actor, data.requestIds, restocked.product, {
      now,
      symbol,
    });
    return { product: restocked.product, message, priceChanged: restocked.priceChanged };
  });
}

type InStockProduct = { id: string; name: string; quantityInStock: number; sellingPrice: number };

/** Links the requests to the product, marks them "Now in stock" and adds the automatic message. */
export async function markInStockInTransaction(
  tx: TransactionClient,
  actor: RequestActor,
  requestIds: readonly string[],
  product: InStockProduct,
  { now = new Date(), symbol }: { now?: Date; symbol?: string } = {},
) {
  assertCan(actor, "request.manage");
  const requests = await loadForReply(tx, requestIds);
  const message = inStockMessage(
    product.name,
    product.quantityInStock,
    formatMoney(product.sellingPrice, { symbol }),
  );
  for (const r of requests) {
    await addReply(tx, actor, r, {
      status: "IN_STOCK",
      message,
      expectedDate: null,
      automatic: true,
      now,
      productId: product.id,
    });
  }
  return message;
}

async function loadForReply(tx: TransactionClient, ids: readonly string[]) {
  const requests = await tx.customerRequest.findMany({
    where: { id: { in: [...ids] } },
    select: { id: true, itemName: true, status: true, productId: true, seenAt: true },
  });
  if (requests.length !== new Set(ids).size) {
    throw new ActionError("REQUEST_NOT_FOUND", "Some of these requests no longer exist");
  }
  return requests;
}

async function addReply(
  tx: TransactionClient,
  actor: RequestActor,
  r: {
    id: string;
    itemName: string;
    status: RequestStatus;
    productId: string | null;
    seenAt: Date | null;
  },
  reply: {
    status: RequestStatus;
    message: string;
    expectedDate: Date | null;
    automatic: boolean;
    now: Date;
    productId?: string;
  },
) {
  const created = await tx.requestReply.create({
    data: {
      requestId: r.id,
      status: reply.status,
      message: reply.message,
      expectedDate: reply.expectedDate,
      automatic: reply.automatic,
      createdById: actor.id,
      createdAt: reply.now,
    },
  });
  await tx.customerRequest.update({
    where: { id: r.id },
    data: {
      status: reply.status,
      expectedDate: reply.expectedDate,
      lastReplyAt: reply.now,
      seenAt: r.seenAt ?? reply.now,
      ...(reply.productId ? { productId: reply.productId } : {}),
    },
  });
  await logAudit(tx, {
    userId: actor.id,
    action: "UPDATE",
    entityType: "CustomerRequest",
    entityId: r.id,
    before: { itemName: r.itemName, status: r.status, productId: r.productId },
    after: {
      itemName: r.itemName,
      status: reply.status,
      message: reply.message,
      expectedDate: reply.expectedDate?.toISOString().slice(0, 10) ?? null,
      productId: reply.productId ?? r.productId,
      replyId: created.id,
    },
    ipAddress: actor.ipAddress,
  });
}

/** An Owner/Manager opened the request: it leaves the dashboard alert. Idempotent. */
export async function markRequestSeenAs(
  db: PrismaClient,
  actor: RequestActor,
  requestId: string,
  { now = new Date() }: { now?: Date } = {},
) {
  assertCan(actor, "request.manage");
  const { count } = await db.customerRequest.updateMany({
    where: { id: requestId, seenAt: null },
    data: { seenAt: now },
  });
  return count > 0;
}

/** The requester has seen the replies to these requests (their own only). */
export async function markRepliesReadAs(
  db: PrismaClient,
  actor: RequestActor,
  requestIds: readonly string[],
  { now = new Date() }: { now?: Date } = {},
) {
  assertCan(actor, "request.create");
  const { count } = await db.customerRequest.updateMany({
    where: { id: { in: [...requestIds] }, loggedById: actor.id, lastReplyAt: { not: null } },
    data: { replyReadAt: now },
  });
  return count;
}
