import { Package, Pencil } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";

import { MonthlyUnitsChart } from "@/components/products/monthly-units-chart";
import { ProductActionsMenu } from "@/components/products/product-actions";
import {
  MovementsList,
  PriceHistoryList,
  ProductStatCards,
  RecentSalesList,
  RequestsList,
} from "@/components/products/product-detail-sections";
import { ProductTabs, type ProductTab } from "@/components/products/product-tabs";
import { RestockButton } from "@/components/stock/restock-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { accessOf, can } from "@/lib/permissions";
import { guardRoute } from "@/lib/route-guard.server";
import { UNIT_LABELS } from "@/lib/units";
import { getProductPage } from "@/server/queries/product-detail";
import { getFormatters, getSettings } from "@/server/queries/settings";

export const metadata: Metadata = { title: "Product · Joy Palma Imports" };

type SearchParams = Promise<{ tab?: string | string[]; mpage?: string | string[] }>;
const first = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);

/**
 * Product page (UI spec §4.8): header with role-based actions, stat cards,
 * and tabs for sales, stock movements, price history and requests. What a
 * role may not see (cost, profit, other people's sales, stock history) is
 * filtered out by getProductPage on the server.
 */
export default async function ProductPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: SearchParams;
}) {
  const { id } = await params;
  const query = await searchParams;
  const { user } = await guardRoute(`/products/${id}`);
  const [settings, format] = await Promise.all([getSettings(), getFormatters()]);
  const movementsPage = Number.parseInt(first(query.mpage) ?? "1", 10);
  const data = await getProductPage(id, {
    ...accessOf(user),
    defaultLowStockThreshold: settings.defaultLowStockThreshold,
    timeZone: settings.timeZone,
    movementsPage: Number.isSafeInteger(movementsPage) && movementsPage > 0 ? movementsPage : 1,
  });
  if (!data) notFound();
  const { product, access } = data;
  const unitLabel = UNIT_LABELS[product.unit].toLowerCase();

  const tabs: ProductTab[] = [
    {
      value: "sales",
      label: "Sales",
      content: (
        <div className="flex flex-col gap-4">
          <Card>
            <CardContent className="flex flex-col gap-2">
              <h3 className="text-sm font-semibold">Units sold per month · last 12 months</h3>
              <MonthlyUnitsChart data={data.monthly} unitLabel={unitLabel} />
            </CardContent>
          </Card>
          <RecentSalesList rows={data.sales} access={access} format={format} />
        </div>
      ),
    },
    ...(data.movements
      ? [
          {
            value: "movements",
            label: "Stock movements",
            content: (
              <MovementsList
                data={data.movements}
                format={format}
                pageHref={(p) => `/products/${product.id}?tab=movements&mpage=${p}`}
              />
            ),
          },
        ]
      : []),
    {
      value: "prices",
      label: "Price history",
      content: <PriceHistoryList rows={data.priceHistory} showCost={access.cost} format={format} />,
    },
    ...(data.requests
      ? [
          {
            value: "requests",
            label: "Requests",
            content: <RequestsList rows={data.requests} format={format} />,
          },
        ]
      : []),
  ];

  return (
    <div className="flex flex-col gap-4">
      <Card>
        <CardContent className="flex items-start gap-3">
          <div className="flex size-14 shrink-0 items-center justify-center overflow-hidden rounded-lg border bg-secondary text-muted-foreground sm:size-16">
            {product.imageUrl ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={product.imageUrl} alt="" className="size-full object-cover" />
            ) : (
              <Package className="size-6" aria-hidden="true" />
            )}
          </div>
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-lg font-semibold break-words" data-testid="product-title">
                {product.name}
              </h2>
              {product.isArchived && <Badge variant="secondary">Archived</Badge>}
            </div>
            <p className="text-sm text-muted-foreground" data-testid="product-meta">
              <span className="tabular-nums">{product.sku}</span> ·{" "}
              {product.categoryName ?? "No category"} · {UNIT_LABELS[product.unit]}
            </p>
            {product.description && (
              <p className="mt-2 text-sm whitespace-pre-line text-muted-foreground">
                {product.description}
              </p>
            )}
          </div>
          <div className="flex shrink-0 items-center gap-2">
            {can(user, "product.edit") && (
              <Button asChild variant="outline" className="hidden md:inline-flex">
                <Link href={`/products/${product.id}/edit`}>
                  <Pencil aria-hidden="true" />
                  Edit
                </Link>
              </Button>
            )}
            {can(user, "stock.in") && !product.isArchived && (
              <RestockButton
                variant="default"
                size="default"
                product={{
                  id: product.id,
                  name: product.name,
                  sku: product.sku,
                  unit: product.unit,
                  quantityInStock: product.quantityInStock,
                  sellingPrice: product.sellingPrice,
                }}
              />
            )}
            <ProductActionsMenu product={product} />
          </div>
        </CardContent>
      </Card>

      <ProductStatCards product={product} stats={data.stats} format={format} />

      <ProductTabs tabs={tabs} initial={first(query.tab) ?? "sales"} />
    </div>
  );
}
