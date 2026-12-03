import type { PrismaClient } from "@prisma/client";

import { logAudit } from "@/lib/audit";
import { DEFAULT_TIME_ZONE } from "@/lib/dates";
import { type Access, assertCan, ForbiddenError } from "@/lib/permissions";
import { DuplicateLineError, mergeStockInLines, resolveReceivedAt } from "@/lib/stock-in-rules";
import type { StockInFormData } from "@/lib/validators/stock-in";
import { ActionError } from "@/server/action-runner";
import { InventoryError } from "@/server/services/errors";
import { lockProducts } from "@/server/services/stock";
import { receiveStock } from "@/server/services/stock-in";

/**
 * Receive a shipment (UI spec §4.10, DATABASE_MODEL §6.3) in one transaction:
 * rules → lock products → receiveStock (StockIn + items, stock, StockMovement
 * rows, optional cost update with PriceHistory) → audit rows.
 *
 * Enforced here, whatever the browser sends (PRD §4.1):
 * - stock.in to record it; stock.in.updateCost to let it update cost prices;
 * - back-dating only with the sale.backdate rule, never a future date;
 * - active products only;
 * - the same product on two lines is merged (same cost) or refused.
 */

/** Who does it: their role and effective permissions (role + overrides). */
export type StockInActor = Access & { id: string; ipAddress?: string | null };

export type CostChange = { productId: string; from: number; to: number };

export async function receiveStockAs(
  db: PrismaClient,
  actor: StockInActor,
  data: StockInFormData,
  { now = new Date(), timeZone = DEFAULT_TIME_ZONE }: { now?: Date; timeZone?: string } = {},
) {
  assertCan(actor, "stock.in");
  if (data.updateCostPrice) assertCan(actor, "stock.in.updateCost");

  const when = resolveReceivedAt(actor, data.date, { now, timeZone });
  if (!when.ok) {
    if (when.code === "BACKDATE_FORBIDDEN") {
      throw new ForbiddenError("sale.backdate", "MISSING_PERMISSION", when.message);
    }
    throw new ActionError(when.code, when.message, "date");
  }

  let lines;
  try {
    lines = mergeStockInLines(data.lines);
  } catch (error) {
    if (error instanceof DuplicateLineError) {
      throw new ActionError("DUPLICATE_PRODUCT", error.message, "lines");
    }
    throw error;
  }

  return db.$transaction(async (tx) => {
    // Locked here first so the "before" cost prices are exact; receiveStock re-locks (same transaction).
    const products = await lockOrExplain(
      () =>
        lockProducts(
          tx,
          lines.map((l) => l.productId),
        ),
      "That product no longer exists. Reload the page and choose it again.",
    );
    const archived = [...products.values()].find((p) => p.isArchived);
    if (archived) {
      throw new ActionError(
        "PRODUCT_ARCHIVED",
        `"${archived.name}" is archived. Restore it before receiving stock.`,
        "lines",
      );
    }
    const costBefore = new Map([...products.values()].map((p) => [p.id, p.costPrice]));

    const stockIn = await lockOrExplain(() =>
      receiveStock(tx, {
        items: lines,
        updateCostPrice: data.updateCostPrice,
        receivedById: actor.id,
        receivedAt: when.receivedAt,
        supplier: data.supplier,
        note: data.note,
        timeZone,
      }),
    );

    const costChanges: CostChange[] = data.updateCostPrice
      ? lines
          .filter((l) => costBefore.get(l.productId) !== l.unitCost)
          .map((l) => ({
            productId: l.productId,
            from: costBefore.get(l.productId)!,
            to: l.unitCost,
          }))
      : [];

    await logAudit(tx, {
      userId: actor.id,
      action: "CREATE",
      entityType: "StockIn",
      entityId: stockIn.id,
      after: {
        reference: stockIn.reference,
        receivedAt: stockIn.receivedAt.toISOString(),
        backdated: when.backdated,
        supplier: stockIn.supplier,
        note: stockIn.note,
        totalCost: stockIn.totalCost,
        updateCostPrice: data.updateCostPrice,
        lines: lines.map((l) => ({ ...l, lineCost: l.quantity * l.unitCost })),
      },
      ipAddress: actor.ipAddress,
    });
    // A cost price changed by a stock-in also shows on the product's own audit trail.
    for (const change of costChanges) {
      await logAudit(tx, {
        userId: actor.id,
        action: "UPDATE",
        entityType: "Product",
        entityId: change.productId,
        before: { costPrice: change.from },
        after: { costPrice: change.to, stockInId: stockIn.id, stockInReference: stockIn.reference },
        ipAddress: actor.ipAddress,
      });
    }

    return { stockIn, costChanges };
  });
}

/** Business-rule errors from the inventory services become messages for the form. */
async function lockOrExplain<T>(work: () => Promise<T>, notFound?: string): Promise<T> {
  try {
    return await work();
  } catch (error) {
    if (error instanceof InventoryError) {
      throw new ActionError(
        error.code,
        error.code === "PRODUCT_NOT_FOUND" && notFound ? notFound : error.message,
        "lines",
      );
    }
    throw error;
  }
}
