import { redirect } from "next/navigation";

import { guardRoute } from "@/lib/route-guard.server";

/**
 * Old deep link (Owner, Manager: stock.adjust): opens the Adjust stock dialog
 * on the adjustments page, with ?productId=… pre-selected.
 */
export default async function NewAdjustmentPage({
  searchParams,
}: {
  searchParams: Promise<{ productId?: string | string[] }>;
}): Promise<never> {
  await guardRoute("/stock/adjustments/new");
  const raw = (await searchParams).productId;
  const productId = (Array.isArray(raw) ? raw[0] : raw) ?? "";
  redirect(`/stock/adjustments?adjust=${encodeURIComponent(productId)}`);
}
