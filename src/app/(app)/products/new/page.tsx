import type { Metadata } from "next";

import { PagePlaceholder } from "@/components/layout/page-placeholder";
import { guardRoute } from "@/lib/route-guard.server";

export const metadata: Metadata = { title: "Add product · Joy Palma Imports" };

export default async function NewProductPage() {
  await guardRoute("/products/new");
  return (
    <PagePlaceholder
      heading="Add product"
      description="Name, SKU, category, unit, selling price, cost price and low-stock threshold. After saving you can receive the first stock."
      plannedFor="Task 4.2"
    />
  );
}
