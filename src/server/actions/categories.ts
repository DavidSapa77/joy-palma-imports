"use server";

import { revalidatePath } from "next/cache";
import type { z } from "zod";

import { prisma } from "@/lib/db";
import {
  categoryIdSchema,
  createCategorySchema,
  renameCategorySchema,
  type CategoryIdInput,
  type CreateCategoryInput,
  type RenameCategoryInput,
} from "@/lib/validators/categories";
import { runAction, type Actor } from "@/server/action-runner";
import {
  createCategory,
  renameCategory,
  setCategoryArchived,
} from "@/server/categories/manage-categories";

/**
 * Admin → Categories server actions (Owner only, `category.manage`):
 * session + requirePermission → Zod → transaction + audit → revalidatePath.
 */
function run<S extends z.ZodType, T extends object>(
  schema: S,
  input: unknown,
  body: (actor: Actor, data: z.output<S>) => Promise<T>,
) {
  return runAction({
    permission: "category.manage",
    schema,
    input,
    body,
    revalidate: () => {
      revalidatePath("/admin/categories");
      revalidatePath("/products", "layout");
    },
  });
}

export async function createCategoryAction(input: CreateCategoryInput) {
  return run(createCategorySchema, input, async (actor, { name }) => {
    const category = await createCategory(prisma, actor, name);
    return { categoryId: category.id, name: category.name };
  });
}

export async function renameCategoryAction(input: RenameCategoryInput) {
  return run(renameCategorySchema, input, async (actor, { categoryId, name }) => {
    await renameCategory(prisma, actor, categoryId, name);
    return {};
  });
}

export async function archiveCategoryAction(input: CategoryIdInput) {
  return run(categoryIdSchema, input, async (actor, { categoryId }) => {
    await setCategoryArchived(prisma, actor, categoryId, true);
    return {};
  });
}

export async function restoreCategoryAction(input: CategoryIdInput) {
  return run(categoryIdSchema, input, async (actor, { categoryId }) => {
    await setCategoryArchived(prisma, actor, categoryId, false);
    return {};
  });
}
