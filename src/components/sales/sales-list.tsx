import { Plus, Search, X } from "lucide-react";
import Link from "next/link";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { EmptyAction, Pager, ResponsiveList, type Column } from "@/components/ui/responsive-list";
import type { Formatters } from "@/lib/formatters";
import { PAYMENT_METHOD_LABELS } from "@/lib/sale-rules";
import { cn } from "@/lib/utils";
import {
  hasSaleFilters,
  PAYMENT_METHODS,
  saleListQuery,
  SALE_STATUSES,
  STATUS_LABELS,
  type SaleListParams,
} from "@/lib/validators/sale-history";
import type { SaleListPage, SaleListRow } from "@/server/queries/sales";

/**
 * Sales history (UI spec §4.5): filters in a plain GET form (works before
 * JavaScript loads), a table from 640px up and cards on phones, a footer with
 * the count and total of the matching sales that are not voided, and paging.
 * Sales Staff get their own sales from today only (decided on the server), so
 * the date and staff filters are left out for them.
 */

const selectClass =
  "h-11 w-full rounded-md border border-input bg-background px-2.5 text-base outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 sm:h-8 sm:text-sm";

const LINK =
  "inline-flex min-h-11 items-center font-medium text-primary tabular-nums underline-offset-4 hover:underline sm:min-h-0";

export function SalesList({
  params,
  result,
  sellers,
  format,
  canSell,
}: {
  params: SaleListParams;
  result: SaleListPage;
  /** Staff filter options; empty for Sales Staff. */
  sellers: { id: string; name: string }[];
  format: Formatters;
  canSell: boolean;
}) {
  const own = result.ownTodayOnly;
  const filtered = hasSaleFilters(params);
  const plural = (n: number, noun: string) =>
    `${n.toLocaleString("en-GB")} ${noun}${n === 1 ? "" : "s"}`;

  const columns: Column<SaleListRow>[] = [
    {
      id: "receipt",
      header: "Receipt #",
      primary: true,
      cell: (r) => (
        <Link href={`/sales/${encodeURIComponent(r.id)}`} className={LINK}>
          {r.receiptNumber}
        </Link>
      ),
    },
    {
      id: "status",
      header: "Status",
      primary: true,
      cell: (r) => (
        <Badge variant={r.status === "VOIDED" ? "danger" : "success"}>
          {STATUS_LABELS[r.status]}
        </Badge>
      ),
    },
    { id: "date", header: "Date/time", cell: (r) => format.dateTime(r.soldAt) },
    {
      id: "items",
      header: "Items",
      align: "right",
      cell: (r) => r.itemCount.toLocaleString("en-GB"),
    },
    {
      id: "total",
      header: "Total",
      align: "right",
      cell: (r) => (
        <span className={cn(r.status === "VOIDED" && "text-muted-foreground line-through")}>
          {format.money(r.total)}
        </span>
      ),
    },
    { id: "payment", header: "Payment", cell: (r) => PAYMENT_METHOD_LABELS[r.paymentMethod] },
    { id: "soldBy", header: "Sold by", cell: (r) => r.soldByName },
  ];

  const footerText = `${plural(result.footer.count, "sale")} · ${format.money(result.footer.total)}`;
  const emptyText = filtered
    ? "No sales match these filters."
    : own
      ? "You haven't recorded any sales today."
      : "No sales recorded yet.";

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold">{own ? "My sales today" : "Sales history"}</h2>
          <p className="text-sm text-muted-foreground" data-testid="sales-count">
            {result.total === 0 ? emptyText : `${plural(result.total, "sale")}, newest first`}
          </p>
        </div>
        {canSell && (
          <Button asChild>
            <Link href="/sales/new">
              <Plus aria-hidden="true" />
              New sale
            </Link>
          </Button>
        )}
      </div>

      <Card>
        <CardContent>
          <form
            method="get"
            action="/sales"
            aria-label="Filter sales"
            className={cn(
              "grid gap-3 sm:grid-cols-2 sm:items-end",
              own
                ? "lg:grid-cols-[1fr_10rem_10rem_auto]"
                : "lg:grid-cols-4 xl:grid-cols-[repeat(6,minmax(0,1fr))_auto]",
            )}
          >
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="filter-q">Receipt # or customer</Label>
              <Input
                id="filter-q"
                name="q"
                type="search"
                autoComplete="off"
                maxLength={100}
                defaultValue={params.q}
              />
            </div>
            {!own && (
              <>
                <div className="flex flex-col gap-1.5">
                  <Label htmlFor="filter-from">From</Label>
                  <Input id="filter-from" name="from" type="date" defaultValue={params.from} />
                </div>
                <div className="flex flex-col gap-1.5">
                  <Label htmlFor="filter-to">To</Label>
                  <Input id="filter-to" name="to" type="date" defaultValue={params.to} />
                </div>
                <div className="flex flex-col gap-1.5">
                  <Label htmlFor="filter-staff">Staff</Label>
                  <select
                    id="filter-staff"
                    name="staff"
                    defaultValue={params.staff}
                    className={selectClass}
                  >
                    <option value="">Everyone</option>
                    {sellers.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name}
                      </option>
                    ))}
                  </select>
                </div>
              </>
            )}
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="filter-payment">Payment</Label>
              <select
                id="filter-payment"
                name="payment"
                defaultValue={params.payment}
                className={selectClass}
              >
                <option value="">Any</option>
                {PAYMENT_METHODS.map((m) => (
                  <option key={m} value={m}>
                    {PAYMENT_METHOD_LABELS[m]}
                  </option>
                ))}
              </select>
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="filter-status">Status</Label>
              <select
                id="filter-status"
                name="status"
                defaultValue={params.status}
                className={selectClass}
              >
                <option value="">Any</option>
                {SALE_STATUSES.map((s) => (
                  <option key={s} value={s}>
                    {STATUS_LABELS[s]}
                  </option>
                ))}
              </select>
            </div>
            <div className="flex gap-2 sm:col-span-2 lg:col-span-1">
              <Button type="submit" className="flex-1 sm:flex-none">
                <Search aria-hidden="true" />
                Filter
              </Button>
              {filtered && (
                <Button asChild variant="outline" className="flex-1 sm:flex-none">
                  <Link href="/sales">
                    <X aria-hidden="true" />
                    Clear
                  </Link>
                </Button>
              )}
            </div>
          </form>
        </CardContent>
      </Card>

      <ResponsiveList
        rows={result.rows}
        columns={columns}
        empty={emptyText}
        emptyAction={
          filtered ? (
            <EmptyAction href="/sales" variant="outline">
              Clear filters
            </EmptyAction>
          ) : (
            canSell && <EmptyAction href="/sales/new">New sale</EmptyAction>
          )
        }
        testId="sale"
        footer={{
          cells: {
            receipt: `${plural(result.footer.count, "sale")}`,
            total: format.money(result.footer.total),
            payment: <span className="text-xs font-normal text-muted-foreground">excl. void</span>,
          },
          card: (
            <p className="flex justify-between gap-3 font-semibold tabular-nums">
              <span>Not voided</span>
              <span data-testid="sale-footer-text">{footerText}</span>
            </p>
          ),
        }}
      />
      <Pager
        page={result.page}
        pageCount={result.pageCount}
        href={(page) => `/sales${saleListQuery({ ...params, page })}`}
        label="Sales pages"
      />
    </div>
  );
}
