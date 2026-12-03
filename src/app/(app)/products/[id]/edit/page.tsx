import type { Metadata } from "next";
import { notFound } from "next/navigation";

import { ProductForm } from "@/components/products/product-form";
import { guardRoute } from "@/lib/route-guard.server";
import { listCategoryOptions } from "@/server/queries/categories";
import { getProduct } from "@/server/queries/products";
import { getSettings } from "@/server/queries/settings";
import { accessOf } from "@/lib/permissions";

export const metadata: Metadata = { title: "Edit product · Joy Palma Imports" };

/**
 * Edit product (UI spec §4.9): Owner and Manager (product.edit). Prices are
 * editable for the Owner only; the Manager sees them read-only.
 */
export default async function EditProductPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const { user } = await guardRoute(`/products/${id}/edit`);
  const settings = await getSettings();
  const [product, categories] = await Promise.all([
    getProduct(id, {
      ...accessOf(user),
      defaultLowStockThreshold: settings.defaultLowStockThreshold,
    }),
    listCategoryOptions(),
  ]);
  if (!product) notFound();

  return (
    <div className="flex flex-col gap-4">
      <div>
        <h2 className="text-lg font-semibold">Edit {product.name}</h2>
        <p className="text-sm text-muted-foreground tabular-nums">{product.sku}</p>
      </div>
      <ProductForm
        mode="edit"
        product={product}
        categories={categories.filter((c) => c.isActive || c.id === product.categoryId)}
        suggestedSku=""
        defaultLowStockThreshold={settings.defaultLowStockThreshold}
      />
    </div>
  );
}
