import type { PrismaClient } from "@prisma/client";

import { logAudit } from "@/lib/audit";
import { type Access, assertCan } from "@/lib/permissions";
import type { VoidSaleData } from "@/lib/validators/sale-history";
import { ActionError } from "@/server/action-runner";
import { InventoryError } from "@/server/services/errors";
import { voidSale } from "@/server/services/sales";

/**
 * Void a sale (UI spec §4.5, DATABASE_MODEL §6.2) in one transaction:
 * sale.void (Owner/Manager) → voidSale service (lock the sale, must be
 * COMPLETED, mark VOIDED with who/when/why, return every line's stock with a
 * SALE_VOID movement) → audit row. A sale that is already voided is refused,
 * so stock can never be returned twice. Nothing is deleted.
 */

/** Who does it: their role and effective permissions (role + overrides). */
export type VoidActor = Access & { id: string; ipAddress?: string | null };

const MESSAGES: Partial<Record<InventoryError["code"], { message: string; field?: string }>> = {
  SALE_NOT_FOUND: { message: "This sale doesn't exist" },
  SALE_ALREADY_VOIDED: { message: "This sale has already been voided" },
  REASON_REQUIRED: { message: "Enter a reason for voiding this sale", field: "reason" },
};

export async function voidSaleAs(
  db: PrismaClient,
  actor: VoidActor,
  data: VoidSaleData,
  { now = new Date() }: { now?: Date } = {},
) {
  assertCan(actor, "sale.void");

  return db.$transaction(async (tx) => {
    let sale;
    try {
      sale = await voidSale(tx, {
        saleId: data.saleId,
        reason: data.reason,
        voidedById: actor.id,
        voidedAt: now,
      });
    } catch (error) {
      const known = error instanceof InventoryError ? MESSAGES[error.code] : undefined;
      if (known && error instanceof InventoryError) {
        throw new ActionError(error.code, known.message, known.field);
      }
      throw error;
    }

    const items = await tx.saleItem.findMany({
      where: { saleId: sale.id },
      orderBy: { id: "asc" },
      select: { productId: true, productName: true, quantity: true },
    });

    await logAudit(tx, {
      userId: actor.id,
      action: "VOID",
      entityType: "Sale",
      entityId: sale.id,
      before: { receiptNumber: sale.receiptNumber, status: "COMPLETED" },
      after: {
        receiptNumber: sale.receiptNumber,
        status: sale.status,
        voidedAt: now.toISOString(),
        voidReason: sale.voidReason,
        total: sale.total,
        stockReturned: items.map((i) => ({
          productId: i.productId,
          productName: i.productName,
          quantity: i.quantity,
        })),
      },
      ipAddress: actor.ipAddress,
    });

    return sale;
  });
}
