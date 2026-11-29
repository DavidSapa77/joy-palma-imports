import type { Metadata } from "next";

import { ProductForm } from "@/components/products/product-form";
import { guardRoute } from "@/lib/route-guard.server";
import { listCategoryOptions } from "@/server/queries/categories";
import { suggestNextSku } from "@/server/queries/products";
import { getSettings } from "@/server/queries/settings";

export const metadata: Metadata = { title: "Add product · Joy Palma Imports" };

/** Add product (UI spec §4.9): Owner and Manager (product.edit). */
export default async function NewProductPage() {
  await guardRoute("/products/new");
  const [settings, categories, suggestedSku] = await Promise.all([
    getSettings(),
    listCategoryOptions(),
    suggestNextSku(),
  ]);
  return (
    <div className="flex flex-col gap-4">
      <h2 className="text-lg font-semibold">Add product</h2>
      <ProductForm
        mode="create"
        product={null}
        categories={categories.filter((c) => c.isActive)}
        suggestedSku={suggestedSku}
        defaultLowStockThreshold={settings.defaultLowStockThreshold}
      />
    </div>
  );
}
