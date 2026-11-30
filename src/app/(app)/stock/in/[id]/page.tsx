import { ArrowLeft } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";

import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { ResponsiveList, type Column } from "@/components/ui/responsive-list";
import { guardRoute } from "@/lib/route-guard.server";
import { UNIT_LABELS } from "@/lib/units";
import { getFormatters } from "@/server/queries/settings";
import { getStockIn, type StockInDetailLine } from "@/server/queries/stock-in";

export const metadata: Metadata = { title: "Stock-in · Joy Palma Imports" };

/**
 * One stock-in (UI spec §4.10): header, lines and totals. Unit and line
 * costs are only loaded for roles with product.cost.view (getStockIn).
 */
export default async function StockInDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const { user } = await guardRoute(`/stock/in/${id}`);
  const [stockIn, format] = await Promise.all([getStockIn(id, user.role), getFormatters()]);
  if (!stockIn) notFound();

  const money = (value: number | undefined) => (value === undefined ? "" : format.money(value));
  const columns: Column<StockInDetailLine>[] = [
    {
      id: "product",
      header: "Product",
      primary: true,
      cell: (l) => (
        <Link
          href={`/products/${l.productId}`}
          className="inline-flex min-h-11 items-center font-medium text-primary underline-offset-4 hover:underline sm:min-h-0"
        >
          {l.productName}
        </Link>
      ),
    },
    {
      id: "quantity",
      header: "Quantity",
      align: "right",
      primary: true,
      cell: (l) => `${l.quantity.toLocaleString("en-GB")} × ${UNIT_LABELS[l.unit].toLowerCase()}`,
    },
    { id: "sku", header: "SKU", cell: (l) => <span className="tabular-nums">{l.sku}</span> },
    ...(stockIn.showCost
      ? [
          {
            id: "unitCost",
            header: "Unit cost",
            align: "right" as const,
            cell: (l: StockInDetailLine) => money(l.unitCost),
          },
          {
            id: "lineCost",
            header: "Line cost",
            align: "right" as const,
            cell: (l: StockInDetailLine) => money(l.lineCost),
          },
        ]
      : []),
  ];

  return (
    <div className="flex max-w-4xl flex-col gap-4">
      <div>
        <Button asChild variant="ghost" className="-ml-3">
          <Link href="/stock/in">
            <ArrowLeft aria-hidden="true" />
            Stock-in history
          </Link>
        </Button>
      </div>
      <Card>
        <CardContent className="flex flex-col gap-3">
          <h2 className="text-lg font-semibold tabular-nums" data-testid="stockin-reference">
            {stockIn.reference}
          </h2>
          <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm sm:grid-cols-[auto_1fr_auto_1fr]">
            <dt className="text-muted-foreground">Received</dt>
            <dd>{format.dateTime(stockIn.receivedAt)}</dd>
            <dt className="text-muted-foreground">Received by</dt>
            <dd>{stockIn.receivedByName}</dd>
            <dt className="text-muted-foreground">Supplier</dt>
            <dd className="break-words">{stockIn.supplier ?? "—"}</dd>
            <dt className="text-muted-foreground">Recorded</dt>
            <dd>{format.dateTime(stockIn.createdAt)}</dd>
            {stockIn.note && (
              <>
                <dt className="text-muted-foreground">Note</dt>
                <dd className="break-words whitespace-pre-line sm:col-span-3">{stockIn.note}</dd>
              </>
            )}
          </dl>
        </CardContent>
      </Card>

      <ResponsiveList
        rows={stockIn.lines}
        columns={columns}
        empty="No lines."
        testId="stockin-item"
      />

      <Card className="py-3">
        <CardContent>
          <dl className="flex gap-6 text-sm">
            <div>
              <dt className="text-muted-foreground">Total units</dt>
              <dd className="text-lg font-semibold tabular-nums" data-testid="detail-total-units">
                {stockIn.totalUnits.toLocaleString("en-GB")}
              </dd>
            </div>
            {stockIn.totalCost !== undefined && (
              <div>
                <dt className="text-muted-foreground">Total cost</dt>
                <dd className="text-lg font-semibold tabular-nums" data-testid="detail-total-cost">
                  {format.money(stockIn.totalCost)}
                </dd>
              </div>
            )}
          </dl>
        </CardContent>
      </Card>
    </div>
  );
}
