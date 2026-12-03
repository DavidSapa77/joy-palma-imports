import { PackagePlus, Search, X } from "lucide-react";
import Link from "next/link";

import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { EmptyAction, Pager, ResponsiveList, type Column } from "@/components/ui/responsive-list";
import type { Formatters } from "@/lib/formatters";
import { stockInListQuery, type StockInListParams } from "@/lib/validators/stock-in";
import type { StockInListPage, StockInListRow } from "@/server/queries/stock-in";

/**
 * Stock-in history (UI spec §4.10): date range and supplier filters (a plain
 * GET form, so it works before JavaScript loads), a table from 640px up and
 * cards on phones. The cost column exists only if the server sent costs.
 */
export function StockInList({
  params,
  result,
  suppliers,
  format,
  canReceive,
}: {
  params: StockInListParams;
  result: StockInListPage;
  suppliers: string[];
  format: Formatters;
  canReceive: boolean;
}) {
  const filtered = params.from !== "" || params.to !== "" || params.supplier !== "";
  const columns: Column<StockInListRow>[] = [
    {
      id: "reference",
      header: "Reference",
      primary: true,
      cell: (r) => (
        <Link
          href={`/stock/in/${r.id}`}
          className="inline-flex min-h-11 items-center font-medium text-primary tabular-nums underline-offset-4 hover:underline sm:min-h-0"
        >
          {r.reference}
        </Link>
      ),
    },
    { id: "date", header: "Date", primary: true, cell: (r) => format.date(r.receivedAt) },
    {
      id: "supplier",
      header: "Supplier",
      cell: (r) => r.supplier ?? <span className="text-muted-foreground">—</span>,
    },
    { id: "lines", header: "Lines", align: "right", cell: (r) => r.lineCount },
    {
      id: "units",
      header: "Units",
      align: "right",
      cell: (r) => r.totalUnits.toLocaleString("en-GB"),
    },
    ...(result.showCost
      ? [
          {
            id: "cost",
            header: "Total cost",
            align: "right" as const,
            cell: (r: StockInListRow) =>
              r.totalCost === undefined ? "" : format.money(r.totalCost),
          },
        ]
      : []),
    { id: "by", header: "Received by", cell: (r) => r.receivedByName },
  ];

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold">Stock-in history</h2>
          <p className="text-sm text-muted-foreground" data-testid="stockin-count">
            {result.total === 0
              ? filtered
                ? "No stock-ins match these filters."
                : "No stock received yet."
              : `${result.total.toLocaleString("en-GB")} stock-in${result.total === 1 ? "" : "s"}, newest first`}
          </p>
        </div>
        {canReceive && (
          <Button asChild>
            <Link href="/stock/in/new">
              <PackagePlus aria-hidden="true" />
              Receive stock
            </Link>
          </Button>
        )}
      </div>

      <Card>
        <CardContent>
          <form
            method="get"
            action="/stock/in"
            className="grid gap-3 sm:grid-cols-[10rem_10rem_1fr_auto] sm:items-end"
            aria-label="Filter stock-ins"
          >
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="filter-from">From</Label>
              <Input id="filter-from" name="from" type="date" defaultValue={params.from} />
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="filter-to">To</Label>
              <Input id="filter-to" name="to" type="date" defaultValue={params.to} />
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="filter-supplier">Supplier</Label>
              <Input
                id="filter-supplier"
                name="supplier"
                list="filter-suppliers"
                autoComplete="off"
                maxLength={120}
                defaultValue={params.supplier}
              />
              <datalist id="filter-suppliers">
                {suppliers.map((s) => (
                  <option key={s} value={s} />
                ))}
              </datalist>
            </div>
            <div className="flex gap-2">
              <Button type="submit" className="flex-1 sm:flex-none">
                <Search aria-hidden="true" />
                Filter
              </Button>
              {filtered && (
                <Button asChild variant="outline" className="flex-1 sm:flex-none">
                  <Link href="/stock/in">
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
        empty={filtered ? "No stock-ins match these filters." : "No stock received yet."}
        emptyAction={
          filtered ? (
            <EmptyAction href="/stock/in" variant="outline">
              Clear filters
            </EmptyAction>
          ) : (
            canReceive && <EmptyAction href="/stock/in/new">Receive stock</EmptyAction>
          )
        }
        testId="stockin"
      />
      <Pager
        page={result.page}
        pageCount={result.pageCount}
        href={(page) => `/stock/in${stockInListQuery({ ...params, page })}`}
        label="Stock-in pages"
      />
    </div>
  );
}
