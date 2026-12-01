import type { RequestStatus } from "@prisma/client";
import type { ReactNode } from "react";
import Link from "next/link";

import { StockBadge } from "@/components/products/stock-badge";
import { Pager, ResponsiveList, type Column } from "@/components/ui/responsive-list";
import { Badge } from "@/components/ui/badge";
import { Card } from "@/components/ui/card";
import type { Formatters } from "@/lib/formatters";
import { formatMarginPercent, marginPercent } from "@/lib/product-rules";
import { MOVEMENT_LABELS } from "@/lib/stock-adjustment-rules";
import { cn } from "@/lib/utils";
import type {
  MovementsPage,
  PriceHistoryRow,
  ProductPageAccess,
  ProductStats,
  RequestRow,
  SaleLineRow,
} from "@/server/queries/product-detail";
import type { ProductDetail } from "@/server/queries/products";

/**
 * Server-rendered parts of the product page (UI spec §4.8). Each list is a
 * table from 640px up and a card list on phones. Columns a role may not see
 * are not rendered — and their data was never loaded (server/queries/product-detail.ts).
 */

// ---------------------------------------------------------------------------
// Stat cards

export function ProductStatCards({
  product,
  stats,
  format,
}: {
  product: ProductDetail;
  stats: ProductStats;
  format: Formatters;
}) {
  return (
    <dl className="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-6" data-testid="stat-cards">
      <Stat label="In stock" testId="stat-stock">
        <StockBadge row={product} />
      </Stat>
      <Stat label="Selling price" testId="stat-price">
        {format.money(product.sellingPrice)}
      </Stat>
      {product.costPrice !== undefined && (
        <Stat
          label="Cost & margin"
          testId="stat-cost"
          note={`Margin ${formatMarginPercent(marginPercent(product.sellingPrice, product.costPrice))}`}
        >
          {format.money(product.costPrice)}
        </Stat>
      )}
      <Stat label="Units sold (30 days)" testId="stat-sold">
        {stats.unitsSold30d.toLocaleString("en-GB")}
      </Stat>
      <Stat
        label="Days of stock left"
        testId="stat-days-left"
        note={stats.daysOfStockLeft === null ? "No sales in 30 days" : "At the 30-day sales rate"}
      >
        {stats.daysOfStockLeft === null ? "—" : stats.daysOfStockLeft.toLocaleString("en-GB")}
      </Stat>
      <Stat label="Last sold" testId="stat-last-sold">
        {stats.lastSoldAt ? format.date(stats.lastSoldAt) : "Never"}
      </Stat>
    </dl>
  );
}

function Stat({
  label,
  children,
  note,
  testId,
}: {
  label: string;
  children: ReactNode;
  note?: string;
  testId: string;
}) {
  return (
    <Card className="gap-1 px-4 py-3" data-testid={testId}>
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="text-lg font-semibold tabular-nums" data-testid={`${testId}-value`}>
        {children}
      </dd>
      {note && <dd className="text-xs text-muted-foreground">{note}</dd>}
    </Card>
  );
}

const signed = (n: number) => (n > 0 ? `+${n}` : String(n));

/** A receipt number linking to the sale (only rendered for roles that can open it). */
function ReceiptLink({ saleId, label }: { saleId?: string; label?: string }) {
  if (!label) return "";
  if (!saleId) return label;
  return (
    <Link
      href={`/sales/${encodeURIComponent(saleId)}`}
      className="inline-flex min-h-11 items-center font-medium text-primary tabular-nums underline-offset-4 hover:underline sm:min-h-0"
    >
      {label}
    </Link>
  );
}

// ---------------------------------------------------------------------------
// Sales tab: recent lines

export function RecentSalesList({
  rows,
  access,
  format,
}: {
  rows: SaleLineRow[];
  access: ProductPageAccess;
  format: Formatters;
}) {
  const money = (v: number | undefined) => (v === undefined ? "" : format.money(v));
  const columns: Column<SaleLineRow>[] = [
    { id: "date", header: "Date", cell: (r) => format.dateTime(r.soldAt), primary: true },
    ...(access.saleDetails
      ? [
          {
            id: "receipt",
            header: "Receipt",
            cell: (r: SaleLineRow) => <ReceiptLink saleId={r.saleId} label={r.receiptNumber} />,
          },
        ]
      : []),
    { id: "qty", header: "Qty", cell: (r) => r.quantity.toLocaleString("en-GB"), align: "right" },
    ...(access.saleAmounts
      ? [
          {
            id: "unitPrice",
            header: "Unit price",
            cell: (r: SaleLineRow) => money(r.unitPrice),
            align: "right" as const,
          },
          {
            id: "lineTotal",
            header: "Line total",
            cell: (r: SaleLineRow) => money(r.lineTotal),
            align: "right" as const,
          },
        ]
      : []),
    ...(access.profit
      ? [
          {
            id: "profit",
            header: "Profit",
            cell: (r: SaleLineRow) => money(r.lineProfit),
            align: "right" as const,
          },
        ]
      : []),
    ...(access.saleDetails
      ? [{ id: "soldBy", header: "Sold by", cell: (r: SaleLineRow) => r.soldByName ?? "" }]
      : []),
  ];
  return (
    <div className="flex flex-col gap-2">
      <h3 className="text-sm font-semibold">Recent sales</h3>
      <ResponsiveList rows={rows} columns={columns} empty="No sales yet." testId="sale-line" />
      {access.profit && rows.length > 0 && (
        <p className="text-xs text-muted-foreground">
          Profit per line is before any discount on the whole sale.
        </p>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Stock movements tab

export { MOVEMENT_LABELS } from "@/lib/stock-adjustment-rules";

export function MovementsList({
  data,
  format,
  pageHref,
}: {
  data: MovementsPage;
  format: Formatters;
  pageHref: (page: number) => string;
}) {
  const columns: Column<MovementsPage["rows"][number]>[] = [
    { id: "date", header: "Date", cell: (r) => format.dateTime(r.occurredAt), primary: true },
    { id: "type", header: "Type", cell: (r) => MOVEMENT_LABELS[r.type], primary: true },
    {
      id: "change",
      header: "Change",
      align: "right",
      cell: (r) => (
        <span className={cn("font-medium", r.quantityChange < 0 ? "text-danger" : "text-success")}>
          {signed(r.quantityChange)}
        </span>
      ),
    },
    { id: "balance", header: "Balance after", cell: (r) => r.balanceAfter, align: "right" },
    {
      id: "reference",
      header: "Reference",
      cell: (r) => (r.saleId ? <ReceiptLink saleId={r.saleId} label={r.reference} /> : r.reference),
    },
    { id: "user", header: "By", cell: (r) => r.userName },
  ];
  return (
    <div className="flex flex-col gap-3">
      <p className="text-sm text-muted-foreground" data-testid="movement-count">
        {data.total === 0
          ? "No stock movements yet."
          : `${data.total.toLocaleString("en-GB")} movement${data.total === 1 ? "" : "s"}, newest first`}
      </p>
      {data.total > 0 && (
        <ResponsiveList rows={data.rows} columns={columns} empty="" testId="movement" />
      )}
      <Pager page={data.page} pageCount={data.pageCount} href={pageHref} label="Movement pages" />
    </div>
  );
}

// ---------------------------------------------------------------------------
// Price history tab

export function PriceHistoryList({
  rows,
  showCost,
  format,
}: {
  rows: PriceHistoryRow[];
  showCost: boolean;
  format: Formatters;
}) {
  const change = (from: number, to: number) => (
    <span className="whitespace-nowrap">
      {format.money(from)} → {format.money(to)}
    </span>
  );
  const columns: Column<PriceHistoryRow>[] = [
    { id: "date", header: "Date", cell: (r) => format.dateTime(r.changedAt), primary: true },
    {
      id: "selling",
      header: "Selling price",
      cell: (r) =>
        r.oldSellingPrice === r.newSellingPrice ? (
          <span className="text-muted-foreground">{format.money(r.newSellingPrice)}</span>
        ) : (
          change(r.oldSellingPrice, r.newSellingPrice)
        ),
    },
    ...(showCost
      ? [
          {
            id: "cost",
            header: "Cost price",
            cell: (r: PriceHistoryRow) =>
              r.oldCostPrice === undefined || r.newCostPrice === undefined ? (
                ""
              ) : r.oldCostPrice === r.newCostPrice ? (
                <span className="text-muted-foreground">{format.money(r.newCostPrice)}</span>
              ) : (
                change(r.oldCostPrice, r.newCostPrice)
              ),
          },
        ]
      : []),
    { id: "by", header: "Changed by", cell: (r) => r.changedByName },
    {
      id: "note",
      header: "Note",
      cell: (r) => r.note ?? <span className="text-muted-foreground">—</span>,
    },
  ];
  return (
    <ResponsiveList
      rows={rows}
      columns={columns}
      empty="The price hasn't changed since the product was added."
      testId="price-change"
    />
  );
}

// ---------------------------------------------------------------------------
// Requests tab

const REQUEST_STATUS: Record<
  RequestStatus,
  { label: string; variant: "warning" | "success" | "secondary" }
> = {
  OPEN: { label: "Open", variant: "warning" },
  FULFILLED: { label: "Fulfilled", variant: "success" },
  DISMISSED: { label: "Dismissed", variant: "secondary" },
};

export function RequestsList({ rows, format }: { rows: RequestRow[]; format: Formatters }) {
  const columns: Column<RequestRow>[] = [
    { id: "date", header: "Date", cell: (r) => format.dateTime(r.requestedAt), primary: true },
    {
      id: "status",
      header: "Status",
      primary: true,
      cell: (r) => (
        <Badge variant={REQUEST_STATUS[r.status].variant}>{REQUEST_STATUS[r.status].label}</Badge>
      ),
    },
    {
      id: "qty",
      header: "Qty wanted",
      align: "right",
      cell: (r) => r.quantityWanted ?? <span className="text-muted-foreground">—</span>,
    },
    {
      id: "note",
      header: "Note",
      cell: (r) => r.note ?? <span className="text-muted-foreground">—</span>,
    },
    { id: "by", header: "Logged by", cell: (r) => r.loggedByName },
  ];
  return (
    <ResponsiveList
      rows={rows}
      columns={columns}
      empty="No customer has asked for this product yet."
      testId="request"
    />
  );
}
