import type { PrismaClient } from "@prisma/client";

import { logAudit } from "@/lib/audit";
import { DEFAULT_TIME_ZONE } from "@/lib/dates";
import { type Access, assertCan, can, ForbiddenError } from "@/lib/permissions";
import { checkDiscount, isSalePaymentMethod, resolveSoldAt } from "@/lib/sale-rules";
import { PAYMENT_METHOD_MESSAGE, type CreateSaleData } from "@/lib/validators/sale";
import { ActionError, type LineError } from "@/server/action-runner";
import { InventoryError } from "@/server/services/errors";
import { mergeSaleLines, recordSale } from "@/server/services/sales";
import { lockProducts } from "@/server/services/stock";

/**
 * Record a sale (UI spec §4.4, DATABASE_MODEL §6.1) in one transaction:
 * rules → lock products (SELECT … FOR UPDATE) → check every line →
 * recordSale (Sale + items with price/cost snapshots from the locked rows,
 * receipt number, stock, StockMovement rows) → audit row.
 *
 * Enforced here, whatever the browser sends (PRD §4.1):
 * - sale.create to sell; a discount above 0 needs sale.discount (≤ subtotal);
 * - a date/time other than now needs sale.backdate, never in the future;
 * - the same product on two lines is merged;
 * - archived products and more than is in stock are refused, line by line,
 *   naming the product and how many are available;
 * - unit price and cost always come from the database.
 */

/** Who does it: their role and effective permissions (role + overrides). */
export type SaleActor = Access & { id: string; ipAddress?: string | null };

export async function createSaleAs(
  db: PrismaClient,
  actor: SaleActor,
  data: CreateSaleData,
  { now = new Date(), timeZone = DEFAULT_TIME_ZONE }: { now?: Date; timeZone?: string } = {},
) {
  assertCan(actor, "sale.create");
  // Cash and MoMo only (client decision). The form schema already says so; this
  // also covers any other caller.
  if (!isSalePaymentMethod(data.paymentMethod)) {
    throw new ActionError("PAYMENT_METHOD", PAYMENT_METHOD_MESSAGE, "paymentMethod");
  }
  if (data.discount > 0 && !can(actor, "sale.discount")) {
    throw new ForbiddenError(
      "sale.discount",
      "MISSING_PERMISSION",
      "Only an owner or manager can give a discount",
    );
  }

  const when = resolveSoldAt(actor, data.soldAt, { now, timeZone });
  if (!when.ok) {
    if (when.code === "BACKDATE_FORBIDDEN") {
      throw new ForbiddenError("sale.backdate", "MISSING_PERMISSION", when.message);
    }
    throw new ActionError(when.code, when.message, "soldAt");
  }

  let lines;
  try {
    lines = mergeSaleLines(data.lines);
  } catch (error) {
    if (error instanceof InventoryError) throw new ActionError(error.code, error.message, "lines");
    throw error;
  }

  return db.$transaction(async (tx) => {
    // Locked here so every line is checked against the same rows recordSale
    // will use (it re-locks them in this transaction, a no-op).
    const ids = lines.map((l) => l.productId);
    let products;
    try {
      products = await lockProducts(tx, ids);
    } catch (error) {
      if (error instanceof InventoryError && error.code === "PRODUCT_NOT_FOUND") {
        const message = "This product no longer exists. Remove it and search again.";
        throw new ActionError(error.code, message, "lines", [
          { productId: error.productId ?? "", message, available: 0 },
        ]);
      }
      throw error;
    }

    const problems: (LineError & { archived: boolean })[] = [];
    let subtotal = 0;
    for (const { productId, quantity } of lines) {
      const product = products.get(productId)!;
      subtotal += product.sellingPrice * quantity;
      if (product.isArchived) {
        problems.push({
          productId,
          message: `"${product.name}" is archived and can't be sold`,
          available: 0,
          archived: true,
        });
      } else if (product.quantityInStock < quantity) {
        problems.push({
          productId,
          message:
            product.quantityInStock === 0
              ? `"${product.name}" is out of stock now`
              : `Only ${product.quantityInStock} of "${product.name}" left now`,
          available: product.quantityInStock,
          archived: false,
        });
      }
    }
    if (problems.length > 0) {
      const code = problems.every((p) => p.archived) ? "PRODUCT_ARCHIVED" : "INSUFFICIENT_STOCK";
      throw new ActionError(
        code,
        problems.map((p) => p.message).join(". "),
        "lines",
        problems.map(({ productId, message, available }) => ({ productId, message, available })),
      );
    }

    const discountCheck = checkDiscount(actor, data.discount, subtotal);
    if (!discountCheck.ok) {
      throw new ActionError(discountCheck.code, discountCheck.message, "discount");
    }

    let sale;
    try {
      sale = await recordSale(tx, {
        items: lines,
        discount: data.discount,
        paymentMethod: data.paymentMethod,
        customerName: data.customerName,
        customerPhone: data.customerPhone,
        note: data.note,
        soldById: actor.id,
        soldAt: when.soldAt,
        timeZone,
      });
    } catch (error) {
      if (error instanceof InventoryError)
        throw new ActionError(error.code, error.message, "lines");
      throw error;
    }

    await logAudit(tx, {
      userId: actor.id,
      action: "CREATE",
      entityType: "Sale",
      entityId: sale.id,
      after: {
        receiptNumber: sale.receiptNumber,
        soldAt: sale.soldAt.toISOString(),
        backdated: when.backdated,
        subtotal: sale.subtotal,
        discount: sale.discount,
        total: sale.total,
        paymentMethod: sale.paymentMethod,
        customerName: sale.customerName,
        customerPhone: sale.customerPhone,
        note: sale.note,
        lines: sale.items.map((i) => ({
          productId: i.productId,
          productName: i.productName,
          quantity: i.quantity,
          unitPrice: i.unitPrice,
          lineTotal: i.lineTotal,
        })),
      },
      ipAddress: actor.ipAddress,
    });

    return { sale, backdated: when.backdated };
  });
}
