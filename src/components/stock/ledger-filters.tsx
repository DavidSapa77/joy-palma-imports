import { Search, X } from "lucide-react";
import Link from "next/link";

import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

/**
 * Filters for the stock lists: date range, product (name/SKU), and one
 * select (reason or movement type). A plain GET form, so it works before
 * JavaScript loads and the filters live in the URL.
 */
export function LedgerFilters({
  action,
  from,
  to,
  q,
  productId,
  select,
  filtered,
}: {
  action: string;
  from: string;
  to: string;
  q: string;
  /** Kept when the list was opened for one product. */
  productId: string;
  select: {
    name: string;
    label: string;
    value: string;
    allLabel: string;
    options: readonly { value: string; label: string }[];
  };
  filtered: boolean;
}) {
  return (
    <Card>
      <CardContent>
        <form
          method="get"
          action={action}
          aria-label="Filters"
          className="grid gap-3 sm:grid-cols-2 lg:grid-cols-[9.5rem_9.5rem_1fr_11rem_auto] lg:items-end"
        >
          {productId && <input type="hidden" name="productId" value={productId} />}
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="filter-from">From</Label>
            <Input id="filter-from" name="from" type="date" defaultValue={from} />
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="filter-to">To</Label>
            <Input id="filter-to" name="to" type="date" defaultValue={to} />
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="filter-q">Product</Label>
            <Input
              id="filter-q"
              name="q"
              type="search"
              placeholder={productId ? "This product" : "Name or SKU"}
              maxLength={100}
              defaultValue={q}
              disabled={!!productId}
            />
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor={`filter-${select.name}`}>{select.label}</Label>
            <select
              id={`filter-${select.name}`}
              name={select.name}
              defaultValue={select.value}
              className="h-11 w-full rounded-lg border border-input bg-transparent px-2.5 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 sm:h-8"
            >
              <option value="">{select.allLabel}</option>
              {select.options.map((o) => (
                <option key={o.value} value={o.value}>
                  {o.label}
                </option>
              ))}
            </select>
          </div>
          <div className="flex gap-2 sm:col-span-2 lg:col-span-1">
            <Button type="submit" className="flex-1 lg:flex-none">
              <Search aria-hidden="true" />
              Filter
            </Button>
            {filtered && (
              <Button asChild variant="outline" className="flex-1 lg:flex-none">
                <Link href={action}>
                  <X aria-hidden="true" />
                  Clear
                </Link>
              </Button>
            )}
          </div>
        </form>
      </CardContent>
    </Card>
  );
}
