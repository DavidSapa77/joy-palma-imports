"use server";

import { revalidatePath } from "next/cache";

import { prisma } from "@/lib/db";
import {
  logRequestSchema,
  setRequestStatusSchema,
  type LogRequestValues,
  type SetRequestStatusValues,
} from "@/lib/validators/request";
import { runAction } from "@/server/action-runner";
import { logRequestAs, setRequestStatusAs } from "@/server/requests/manage-requests";

/**
 * Customer requests (UI spec §4.12) through the shared runner:
 * requirePermission → Zod → transaction + audit
 * (server/requests/manage-requests.ts) → revalidatePath.
 */

const revalidate = () => {
  revalidatePath("/requests");
  revalidatePath("/sales/new");
  revalidatePath("/products", "layout");
  revalidatePath("/dashboard");
};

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

/** Mark requests Fulfilled / Dismissed, or reopen them (request.manage — Owner, Manager). */
export async function setRequestStatusAction(input: SetRequestStatusValues) {
  return runAction({
    permission: "request.manage",
    schema: setRequestStatusSchema,
    input,
    revalidate,
    body: async (actor, data) => setRequestStatusAs(prisma, actor, data),
  });
}
