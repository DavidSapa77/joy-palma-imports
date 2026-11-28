import { Prisma, type PrismaClient } from "@prisma/client";

import { logAudit } from "@/lib/audit";
import type { TransactionClient } from "@/lib/counters";
import { ActionError } from "@/server/action-runner";

/**
 * Product categories (PRD F2; Owner only per PRD §4.1). Names are unique
 * case-insensitively: checked here for a friendly message, and enforced by
 * the "Category_name_lower_key" index if two saves race. Categories are
 * archived, never deleted; archived categories stay on the products that use
 * them.
 */

export type Actor = { id: string; ipAddress?: string | null };

const SELECT = { id: true, name: true, isActive: true } as const;

const nameTaken = () =>
  new ActionError("NAME_TAKEN", "A category with this name already exists", "name");

async function assertNameFree(tx: TransactionClient, name: string, exceptId?: string) {
  const clash = await tx.category.findFirst({
    where: {
      name: { equals: name, mode: "insensitive" },
      ...(exceptId ? { id: { not: exceptId } } : {}),
    },
    select: { id: true },
  });
  if (clash) throw nameTaken();
}

async function lockCategory(tx: TransactionClient, categoryId: string) {
  const rows = await tx.$queryRaw<{ id: string }[]>`
    SELECT "id" FROM "Category" WHERE "id" = ${categoryId} FOR UPDATE`;
  if (rows.length === 0) {
    throw new ActionError("CATEGORY_NOT_FOUND", "That category no longer exists");
  }
  return tx.category.findUniqueOrThrow({ where: { id: categoryId }, select: SELECT });
}

/** The unique indexes on name and lower(name) turn a lost race into P2002. */
async function mapUniqueViolation<T>(work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
      throw nameTaken();
    }
    throw error;
  }
}

export function createCategory(db: PrismaClient, actor: Actor, name: string) {
  return mapUniqueViolation(() =>
    db.$transaction(async (tx) => {
      await assertNameFree(tx, name);
      const category = await tx.category.create({ data: { name }, select: SELECT });
      await logAudit(tx, {
        userId: actor.id,
        action: "CREATE",
        entityType: "Category",
        entityId: category.id,
        after: category,
        ipAddress: actor.ipAddress,
      });
      return category;
    }),
  );
}

export function renameCategory(db: PrismaClient, actor: Actor, categoryId: string, name: string) {
  return mapUniqueViolation(() =>
    db.$transaction(async (tx) => {
      const before = await lockCategory(tx, categoryId);
      if (before.name === name) return before;
      await assertNameFree(tx, name, categoryId);
      const after = await tx.category.update({
        where: { id: categoryId },
        data: { name },
        select: SELECT,
      });
      await logAudit(tx, {
        userId: actor.id,
        action: "UPDATE",
        entityType: "Category",
        entityId: categoryId,
        before: { name: before.name },
        after: { name: after.name },
        ipAddress: actor.ipAddress,
      });
      return after;
    }),
  );
}

/** Archive (isActive = false) or restore. Products keep their category either way. */
export function setCategoryArchived(
  db: PrismaClient,
  actor: Actor,
  categoryId: string,
  archived: boolean,
) {
  return db.$transaction(async (tx) => {
    const before = await lockCategory(tx, categoryId);
    if (before.isActive === !archived) return before;
    const after = await tx.category.update({
      where: { id: categoryId },
      data: { isActive: !archived },
      select: SELECT,
    });
    await logAudit(tx, {
      userId: actor.id,
      action: archived ? "ARCHIVE" : "RESTORE",
      entityType: "Category",
      entityId: categoryId,
      before: { isActive: before.isActive },
      after: { isActive: after.isActive },
      ipAddress: actor.ipAddress,
    });
    return after;
  });
}
