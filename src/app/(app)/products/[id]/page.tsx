import { Package, Pencil } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";

import { PagePlaceholder } from "@/components/layout/page-placeholder";
import { ProductActionsMenu } from "@/components/products/product-actions";
import { StockBadge } from "@/components/products/product-list";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { can } from "@/lib/permissions";
import { formatMarginPercent, marginPercent } from "@/lib/product-rules";
import { guardRoute } from "@/lib/route-guard.server";
import { UNIT_LABELS } from "@/lib/units";
import { getProduct } from "@/server/queries/products";
import { getFormatters, getSettings } from "@/server/queries/settings";

export const metadata: Metadata = { title: "Product · Joy Palma Imports" };

/**
 * Product page (UI spec §4.8). For now: header, key figures and actions; the
 * stat cards and tabs (sales, movements, price history, requests) come in Task 4.3.
 */
export default async function ProductPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const { user } = await guardRoute(`/products/${id}`);
  const settings = await getSettings();
  const product = await getProduct(id, {
    role: user.role,
    defaultLowStockThreshold: settings.defaultLowStockThreshold,
  });
  if (!product) notFound();
  const format = await getFormatters();

  return (
    <div className="flex flex-col gap-4">
      <Card>
        <CardContent className="flex flex-col gap-4">
          <div className="flex items-start gap-3">
            <div className="flex size-14 shrink-0 items-center justify-center overflow-hidden rounded-lg border bg-secondary text-muted-foreground">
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
              <p className="text-sm text-muted-foreground tabular-nums">
                {product.sku} · {product.categoryName ?? "No category"} ·{" "}
                {UNIT_LABELS[product.unit]}
              </p>
            </div>
            <div className="flex shrink-0 items-center gap-1">
              {can(user.role, "product.edit") && (
                <Button asChild variant="outline" className="hidden sm:inline-flex">
                  <Link href={`/products/${product.id}/edit`}>
                    <Pencil aria-hidden="true" />
                    Edit
                  </Link>
                </Button>
              )}
              <ProductActionsMenu product={product} />
            </div>
          </div>

          <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <Figure label="In stock">
              <StockBadge row={product} />
            </Figure>
            <Figure label="Price">
              <span data-testid="product-detail-price">{format.money(product.sellingPrice)}</span>
            </Figure>
            {product.costPrice !== undefined && (
              <>
                <Figure label="Cost">
                  <span data-testid="product-detail-cost">{format.money(product.costPrice)}</span>
                </Figure>
                <Figure label="Margin">
                  {formatMarginPercent(marginPercent(product.sellingPrice, product.costPrice))}
                </Figure>
              </>
            )}
          </dl>
          {product.description && (
            <p className="text-sm whitespace-pre-line text-muted-foreground">
              {product.description}
            </p>
          )}
        </CardContent>
      </Card>

      <PagePlaceholder
        heading="Sales, stock movements and price history"
        description="Units sold per month, the stock ledger, price changes and customer requests for this product."
        plannedFor="Task 4.3"
      />
    </div>
  );
}

function Figure({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="rounded-lg border p-3">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="mt-1 font-semibold tabular-nums">{children}</dd>
    </div>
  );
}
