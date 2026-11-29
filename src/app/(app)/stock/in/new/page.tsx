import type { Metadata } from "next";

import { PagePlaceholder } from "@/components/layout/page-placeholder";
import { prisma } from "@/lib/db";
import { guardRoute } from "@/lib/route-guard.server";

export const metadata: Metadata = { title: "Receive stock · Joy Palma Imports" };

/** Stock-in form (UI spec §4.10), Owner and Manager (stock.in). Built in Task 5.1. */
export default async function NewStockInPage({
  searchParams,
}: {
  searchParams: Promise<{ productId?: string | string[] }>;
}) {
  await guardRoute("/stock/in/new");
  const raw = (await searchParams).productId;
  const productId = Array.isArray(raw) ? raw[0] : raw;
  const product = productId
    ? await prisma.product.findUnique({
        where: { id: productId },
        select: { name: true, sku: true },
      })
    : null;

  return (
    <PagePlaceholder
      heading="Receive stock"
      description={
        product
          ? `Record the first shipment of ${product.name} (${product.sku}): quantity and unit cost.`
          : "Record a shipment: products, quantities and unit costs."
      }
      plannedFor="Task 5.1"
    />
  );
}
