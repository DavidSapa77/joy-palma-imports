import "server-only";

import { prisma } from "@/lib/db";

export type CategoryRow = {
  id: string;
  name: string;
  isActive: boolean;
  /** Products in this category that aren't archived. */
  productCount: number;
  archivedProductCount: number;
};

/** Admin → Categories: active first, then by name, with product counts. */
export async function listCategories(): Promise<CategoryRow[]> {
  const [categories, counts] = await Promise.all([
    prisma.category.findMany({
      orderBy: [{ isActive: "desc" }, { name: "asc" }],
      select: { id: true, name: true, isActive: true },
    }),
    prisma.product.groupBy({
      by: ["categoryId", "isArchived"],
      where: { categoryId: { not: null } },
      _count: { _all: true },
    }),
  ]);
  const count = (id: string, archived: boolean) =>
    counts.find((c) => c.categoryId === id && c.isArchived === archived)?._count._all ?? 0;
  return categories.map((c) => ({
    ...c,
    productCount: count(c.id, false),
    archivedProductCount: count(c.id, true),
  }));
}

export type CategoryOption = { id: string; name: string; isActive: boolean };

/** Categories for filters and selects: active first, then by name. */
export async function listCategoryOptions(): Promise<CategoryOption[]> {
  return prisma.category.findMany({
    orderBy: [{ isActive: "desc" }, { name: "asc" }],
    select: { id: true, name: true, isActive: true },
  });
}
