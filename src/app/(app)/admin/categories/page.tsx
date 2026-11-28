import type { Metadata } from "next";

import { CategoriesManager } from "@/components/categories/categories-manager";
import { guardRoute } from "@/lib/route-guard.server";
import { listCategories } from "@/server/queries/categories";

export const metadata: Metadata = { title: "Categories · Joy Palma Imports" };

export default async function CategoriesPage() {
  await guardRoute("/admin/categories");
  return <CategoriesManager categories={await listCategories()} />;
}
