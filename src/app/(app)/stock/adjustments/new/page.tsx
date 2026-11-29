import type { Metadata } from "next";

import { PagePlaceholder } from "@/components/layout/page-placeholder";
import { prisma } from "@/lib/db";
import { guardRoute } from "@/lib/route-guard.server";

export const metadata: Metadata = { title: "Adjust stock · Joy Palma Imports" };

/** Stock adjustment (UI spec §4.11), Owner and Manager (stock.adjust). Built in Phase 5. */
export default async function NewAdjustmentPage({
  searchParams,
}: {
  searchParams: Promise<{ productId?: string | string[] }>;
}) {
  await guardRoute("/stock/adjustments/new");
  const raw = (await searchParams).productId;
  const productId = Array.isArray(raw) ? raw[0] : raw;
  const product = productId
    ? await prisma.product.findUnique({
        where: { id: productId },
        select: { name: true, sku: true, quantityInStock: true },
      })
    : null;

  return (
    <PagePlaceholder
      heading="Adjust stock"
      description={
        product
          ? `Correct the stock of ${product.name} (${product.sku}, ${product.quantityInStock} in stock) for damage, loss, theft or a recount, with a reason.`
          : "Correct stock for damage, loss, theft or a recount, with a reason."
      }
      plannedFor="Phase 5"
    />
  );
}
