import type { Metadata } from "next";

import { StockInForm } from "@/components/stock/stock-in-form";
import { can } from "@/lib/permissions";
import { guardRoute } from "@/lib/route-guard.server";
import { businessToday } from "@/lib/stock-in-rules";
import { listCategoryOptions } from "@/server/queries/categories";
import { suggestNextSku } from "@/server/queries/products";
import { getSettings } from "@/server/queries/settings";
import { listStockInProductOptions, listSuppliers } from "@/server/queries/stock-in";

export const metadata: Metadata = { title: "Receive stock · Joy Palma Imports" };

/**
 * Stock-in form (UI spec §4.10), Owner and Manager (stock.in).
 * ?productId=… (product page, "Receive initial stock now?") pre-fills the first line.
 */
export default async function NewStockInPage({
  searchParams,
}: {
  searchParams: Promise<{ productId?: string | string[] }>;
}) {
  const { user } = await guardRoute("/stock/in/new");
  const raw = (await searchParams).productId;
  const productId = (Array.isArray(raw) ? raw[0] : raw) ?? null;
  const canCreateProduct = can(user.role, "product.edit");
  const [settings, products, suppliers, categories, suggestedSku] = await Promise.all([
    getSettings(),
    listStockInProductOptions(user.role),
    listSuppliers(),
    canCreateProduct ? listCategoryOptions() : Promise.resolve([]),
    canCreateProduct ? suggestNextSku() : Promise.resolve(""),
  ]);

  return (
    <div className="flex max-w-5xl flex-col gap-4">
      <div>
        <h2 className="text-lg font-semibold">Receive stock</h2>
        <p className="text-sm text-muted-foreground">
          Record a shipment: the products, how many arrived and what each unit cost.
        </p>
      </div>
      <StockInForm
        products={products}
        initialProductId={productId}
        today={businessToday(new Date(), settings.timeZone)}
        suppliers={suppliers}
        categories={categories.filter((c) => c.isActive)}
        suggestedSku={suggestedSku}
        defaultLowStockThreshold={settings.defaultLowStockThreshold}
      />
    </div>
  );
}
