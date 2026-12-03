import type { Metadata } from "next";

import { ProductList } from "@/components/products/product-list";
import { guardRoute } from "@/lib/route-guard.server";
import { parseProductListParams, type SearchParamsInput } from "@/lib/validators/products";
import { listCategoryOptions } from "@/server/queries/categories";
import { hasAnyProducts, listProducts } from "@/server/queries/products";
import { getSettings } from "@/server/queries/settings";
import { accessOf } from "@/lib/permissions";

export const metadata: Metadata = { title: "Products · Joy Palma Imports" };

/** Products list (UI spec §4.7). Filters live in the URL; paging happens in the database. */
export default async function ProductsPage({
  searchParams,
}: {
  searchParams: Promise<SearchParamsInput>;
}) {
  const { user } = await guardRoute("/products");
  const params = parseProductListParams(await searchParams);
  const settings = await getSettings();

  const [result, categories, anyProducts] = await Promise.all([
    listProducts(params, {
      ...accessOf(user),
      defaultLowStockThreshold: settings.defaultLowStockThreshold,
    }),
    listCategoryOptions(),
    hasAnyProducts(),
  ]);

  return (
    <ProductList
      params={{ ...params, page: result.page }}
      result={result}
      categories={categories}
      hasAnyProducts={anyProducts}
    />
  );
}
