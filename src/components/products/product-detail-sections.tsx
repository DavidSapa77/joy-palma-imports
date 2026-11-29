import type { MovementType, RequestStatus } from "@prisma/client";
import { ChevronLeft, ChevronRight } from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";

import { StockBadge } from "@/components/products/product-list";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import type { Formatters } from "@/lib/formatters";
import { formatMarginPercent, marginPercent } from "@/lib/product-rules";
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

// ---------------------------------------------------------------------------
// Shared table/card scaffolding

type Column<Row> = {
  id: string;
  header: string;
  cell: (row: Row) => ReactNode;
  align?: "right";
  /** Shown in the phone card's top line instead of as a labelled line. */
  primary?: boolean;
};

function ResponsiveList<Row extends { id: string }>({
  rows,
  columns,
  empty,
  testId,
}: {
  rows: Row[];
  columns: Column<Row>[];
  empty: string;
  testId: string;
}) {
  if (rows.length === 0) {
    return (
      <p
        className="rounded-lg border border-dashed px-4 py-8 text-center text-sm text-muted-foreground"
        data-testid={`${testId}-empty`}
      >
        {empty}
      </p>
    );
  }
  const primary = columns.filter((c) => c.primary);
  const rest = columns.filter((c) => !c.primary);
  return (
    <>
      <Card className="hidden py-0 sm:block">
        <Table>
          <TableHeader>
            <TableRow>
              {columns.map((c) => (
                <TableHead
                  key={c.id}
                  className={cn("first:pl-4 last:pr-4", c.align === "right" && "text-right")}
                >
                  {c.header}
                </TableHead>
              ))}
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((row) => (
              <TableRow key={row.id} data-testid={`${testId}-row`}>
                {columns.map((c) => (
                  <TableCell
                    key={c.id}
                    data-column={c.id}
                    className={cn(
                      "first:pl-4 last:pr-4",
                      c.align === "right" && "text-right tabular-nums",
                    )}
                  >
                    {c.cell(row)}
                  </TableCell>
                ))}
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </Card>
      <ul className="flex flex-col gap-2 sm:hidden">
        {rows.map((row) => (
          <li key={row.id} data-testid={`${testId}-card`}>
            <Card className="gap-1.5 px-4 py-3 text-sm">
              <div className="flex items-start justify-between gap-3 font-medium">
                {primary.map((c) => (
                  <span key={c.id} data-column={c.id} className="min-w-0 last:text-right">
                    {c.cell(row)}
                  </span>
                ))}
              </div>
              <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5">
                {rest.map((c) => (
                  <div key={c.id} className="contents">
                    <dt className="text-muted-foreground">{c.header}</dt>
                    <dd data-column={c.id} className="min-w-0 text-right break-words tabular-nums">
                      {c.cell(row)}
                    </dd>
                  </div>
                ))}
              </dl>
            </Card>
          </li>
        ))}
      </ul>
    </>
  );
}

function Pager({
  page,
  pageCount,
  href,
}: {
  page: number;
  pageCount: number;
  href: (p: number) => string;
}) {
  if (pageCount <= 1) return null;
  return (
    <nav aria-label="Movement pages" className="flex items-center justify-between gap-3">
      {page > 1 ? (
        <Button asChild variant="outline">
          <Link href={href(page - 1)} scroll={false}>
            <ChevronLeft aria-hidden="true" />
            Newer
          </Link>
        </Button>
      ) : (
        <Button variant="outline" disabled>
          <ChevronLeft aria-hidden="true" />
          Newer
        </Button>
      )}
      <p className="text-sm text-muted-foreground tabular-nums">
        Page {page} of {pageCount}
      </p>
      {page < pageCount ? (
        <Button asChild variant="outline">
          <Link href={href(page + 1)} scroll={false}>
            Older
            <ChevronRight aria-hidden="true" />
          </Link>
        </Button>
      ) : (
        <Button variant="outline" disabled>
          Older
          <ChevronRight aria-hidden="true" />
        </Button>
      )}
    </nav>
  );
}

const signed = (n: number) => (n > 0 ? `+${n}` : String(n));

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
      ? [{ id: "receipt", header: "Receipt", cell: (r: SaleLineRow) => r.receiptNumber ?? "" }]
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

export const MOVEMENT_LABELS: Record<MovementType, string> = {
  STOCK_IN: "Stock-in",
  SALE: "Sale",
  SALE_VOID: "Sale voided",
  ADJUSTMENT: "Adjustment",
};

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
    { id: "reference", header: "Reference", cell: (r) => r.reference },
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
      <Pager page={data.page} pageCount={data.pageCount} href={pageHref} />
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
