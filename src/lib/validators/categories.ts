import { z } from "zod";

/** Admin → Categories forms. Inner runs of spaces collapse to one. */
const name = z
  .string()
  .trim()
  .transform((v) => v.replace(/\s+/g, " "))
  .pipe(z.string().min(1, "Enter a category name").max(60, "Use at most 60 characters"));

const categoryId = z.string().min(1).max(64);

export const createCategorySchema = z.object({ name });
export const renameCategorySchema = z.object({ categoryId, name });
export const categoryIdSchema = z.object({ categoryId });

export type CreateCategoryInput = z.input<typeof createCategorySchema>;
export type RenameCategoryInput = z.input<typeof renameCategorySchema>;
export type CategoryIdInput = z.input<typeof categoryIdSchema>;
