import type { Metadata } from "next";

import { NewSaleForm } from "@/components/sales/new-sale-form";
import { guardRoute } from "@/lib/route-guard.server";
import { listQuickAddProductIds, listSaleProductOptions } from "@/server/queries/new-sale";
import { getSettings } from "@/server/queries/settings";

export const metadata: Metadata = { title: "New Sale · Joy Palma Imports" };

/** New Sale (UI spec §4.4) — Owner, Manager and Sales Staff (sale.create). */
export default async function NewSalePage() {
  await guardRoute("/sales/new");
  const now = new Date();
  const settings = await getSettings();
  const [products, quickAddIds] = await Promise.all([
    listSaleProductOptions(settings.defaultLowStockThreshold),
    listQuickAddProductIds(now),
  ]);

  return (
    <NewSaleForm products={products} quickAddIds={quickAddIds} serverNow={now.toISOString()} />
  );
}
