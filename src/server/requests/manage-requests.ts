import type { PrismaClient } from "@prisma/client";

import { logAudit } from "@/lib/audit";
import { type Access, assertCan } from "@/lib/permissions";
import { cleanItemName } from "@/lib/request-rules";
import type { LogRequestData, SetRequestStatusData } from "@/lib/validators/request";
import { ActionError } from "@/server/action-runner";

/**
 * Customer requests (PRD F5, UI spec §4.12), each in one transaction with its
 * audit row.
 *
 * - logRequestAs (request.create — Sales Staff included): a chosen product
 *   (any status, archived too) is linked and its name copied from the
 *   database; otherwise the typed text is stored, trimmed.
 * - setRequestStatusAs (request.manage — Owner, Manager): mark requests
 *   Fulfilled / Dismissed, or reopen them; one audit row per changed request.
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

export async function setRequestStatusAs(
  db: PrismaClient,
  actor: RequestActor,
  data: SetRequestStatusData,
) {
  assertCan(actor, "request.manage");
  const ids = [...new Set(data.requestIds)];

  return db.$transaction(async (tx) => {
    const requests = await tx.customerRequest.findMany({
      where: { id: { in: ids } },
      select: { id: true, itemName: true, status: true },
    });
    if (requests.length !== ids.length) {
      throw new ActionError("REQUEST_NOT_FOUND", "Some of these requests no longer exist");
    }

    const changing = requests.filter((r) => r.status !== data.status);
    if (changing.length > 0) {
      await tx.customerRequest.updateMany({
        where: { id: { in: changing.map((r) => r.id) } },
        data: { status: data.status },
      });
      for (const r of changing) {
        await logAudit(tx, {
          userId: actor.id,
          action: "UPDATE",
          entityType: "CustomerRequest",
          entityId: r.id,
          before: { itemName: r.itemName, status: r.status },
          after: { itemName: r.itemName, status: data.status },
          ipAddress: actor.ipAddress,
        });
      }
    }
    return { changed: changing.length, total: requests.length };
  });
}
