"use server";

import { revalidatePath } from "next/cache";

import { prisma } from "@/lib/db";
import { productFormSchema } from "@/lib/validators/product-form";
import {
  logRequestSchema,
  markRepliesReadSchema,
  replyRequestSchema,
  requestIdsSchema,
  requestInStockSchema,
  type LogRequestValues,
  type MarkRepliesReadValues,
  type ReplyRequestValues,
  type RequestInStockValues,
} from "@/lib/validators/request";
import { ActionError, runAction } from "@/server/action-runner";
import { createProductAs } from "@/server/products/manage-products";
import { textFields, uploadedImage, withEmptyDefaults } from "@/server/products/product-form-data";
import { getSettings } from "@/server/queries/settings";
import {
  logRequestAs,
  markInStockInTransaction,
  markRepliesReadAs,
  replyToRequestsAs,
  requestsInStockAs,
} from "@/server/requests/manage-requests";

/**
 * Customer requests (UI spec §4.12) through the shared runner:
 * requirePermission → Zod → transaction + audit
 * (server/requests/manage-requests.ts) → revalidatePath.
 */

/** Everything: replies move the "Requests" menu badge and the dashboard alert / replies box. */
const revalidate = () => revalidatePath("/", "layout");

/** Log what a customer asked for (request.create — Sales Staff included). */
export async function logRequestAction(input: LogRequestValues) {
  return runAction({
    permission: "request.create",
    schema: logRequestSchema,
    input,
    revalidate,
    body: async (actor, data) => {
      const { request, product } = await logRequestAs(prisma, actor, data);
      return {
        requestId: request.id,
        itemName: request.itemName,
        // For "This item is in stock (N) — record a sale instead?" after saving.
        inStock: product && !product.isArchived ? product.quantityInStock : null,
      };
    },
  });
}

/** Reply with a status and a short message (request.manage — Owner, Manager). */
export async function replyToRequestsAction(input: ReplyRequestValues) {
  return runAction({
    permission: "request.manage",
    schema: replyRequestSchema,
    input,
    revalidate,
    body: async (actor, data) => replyToRequestsAs(prisma, actor, data),
  });
}

/** "Now in stock" for requests linked to a product: Restock + automatic message. */
export async function requestsInStockAction(input: RequestInStockValues) {
  return runAction({
    permission: "request.manage",
    schema: requestInStockSchema,
    input,
    revalidate,
    body: async (actor, data) => {
      const { timeZone, currencySymbol } = await getSettings();
      const result = await requestsInStockAs(prisma, actor, data, {
        timeZone,
        symbol: currencySymbol,
      });
      return { productId: result.product.id, message: result.message };
    },
  });
}

/**
 * "Now in stock" for a new item: registers the product (the product form and
 * its rules — product.edit, so never Sales Staff) with its starting quantity,
 * links the requests and sends the automatic message, in one transaction.
 */
export async function registerFromRequestAction(formData: FormData) {
  const requestIds = requestIdsSchema.safeParse(
    formData.getAll("requestIds").filter((v) => typeof v === "string"),
  );
  return runAction({
    permission: "request.manage",
    schema: productFormSchema,
    input: withEmptyDefaults(textFields(formData)),
    revalidate,
    body: async (actor, data) => {
      if (!requestIds.success) throw new ActionError("REQUEST_NOT_FOUND", "Choose a request");
      if ((data.startingQuantity ?? 0) < 1) {
        throw new ActionError(
          "NONE_IN_STOCK",
          "Enter how many arrived (at least 1)",
          "startingQuantity",
        );
      }
      const imageUrl = await uploadedImage(formData);
      const { timeZone, currencySymbol } = await getSettings();
      const product = await createProductAs(prisma, actor, data, imageUrl, {
        timeZone,
        then: (tx, created) =>
          markInStockInTransaction(tx, actor, requestIds.data, created, {
            symbol: currencySymbol,
          }),
      });
      return { productId: product.id, name: product.name, message: product.extra };
    },
  });
}

/** The requester saw their replies (their own requests only — enforced on the server). */
export async function markRepliesReadAction(input: MarkRepliesReadValues) {
  return runAction({
    permission: "request.create",
    schema: markRepliesReadSchema,
    input,
    // Nothing to refresh now: the highlight stays until the next visit.
    revalidate: () => {},
    body: async (actor, data) => ({
      marked: await markRepliesReadAs(prisma, actor, data.requestIds),
    }),
  });
}
