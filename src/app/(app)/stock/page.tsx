import { ChevronLeft, ChevronRight, PackageCheck, Search } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";

import { StockBadge } from "@/components/products/stock-badge";
import { RestockButton } from "@/components/stock/restock-dialog";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { accessOf } from "@/lib/permissions";
import { guardRoute } from "@/lib/route-guard.server";
import { cn } from "@/lib/utils";
import { getFormatters, getSettings } from "@/server/queries/settings";
import { getRestockList, listAllStock, type StockRow } from "@/server/queries/stock";

export const metadata: Metadata = { title: "Stock · Joy Palma Imports" };

type SearchParams = Promise<Record<string, string | string[] | undefined>>;
const first = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);

/**
 * Stock (client decision, Dec 2026; Owner and Manager, stock.in): the
 * products that are out of stock or low, out-of-stock first, each with a
 * Restock button. "All products" lists everything so anything can be restocked.
 */
export default async function StockPage({ searchParams }: { searchParams: SearchParams }) {
  const { user } = await guardRoute("/stock");
  const query = await searchParams;
  const [settings, format] = await Promise.all([getSettings(), getFormatters()]);
  const ctx = { ...accessOf(user), defaultLowStockThreshold: settings.defaultLowStockThreshold };
  const showAll = first(query.view) === "all";
  const q = (first(query.q) ?? "").trim().slice(0, 120);
  const pageParam = Number.parseInt(first(query.page) ?? "1", 10);
  const page = Number.isSafeInteger(pageParam) && pageParam > 0 ? pageParam : 1;

  const [restock, all] = await Promise.all([
    getRestockList(ctx),
    showAll ? listAllStock(ctx, { q, page }) : Promise.resolve(null),
  ]);

  const allHref = (p: number) => {
    const params = new URLSearchParams({ view: "all" });
    if (q) params.set("q", q);
    if (p > 1) params.set("page", String(p));
    return `/stock?${params}`;
  };

  return (
    <div className="flex flex-col gap-4">
      <nav aria-label="Stock views" className="flex gap-1 self-start rounded-lg bg-muted p-1">
        <ViewLink href="/stock" active={!showAll}>
          Needs restock
          <span
            className={cn(
              "rounded-full px-1.5 text-xs tabular-nums",
              restock.length > 0 ? "bg-warning/20 text-foreground" : "bg-background",
            )}
            data-testid="restock-count"
          >
            {restock.length}
          </span>
        </ViewLink>
        <ViewLink href="/stock?view=all" active={showAll}>
          All products
        </ViewLink>
      </nav>

      {!showAll &&
        (restock.length === 0 ? (
          <Card>
            <CardContent
              className="flex flex-col items-center gap-2 py-8 text-center"
              data-testid="stock-empty"
            >
              <PackageCheck className="size-8 text-success" aria-hidden="true" />
              <p className="font-medium">All products are well stocked.</p>
            </CardContent>
          </Card>
        ) : (
          <StockList rows={restock} money={format.money} testId="restock-list" />
        ))}

      {all && (
        <>
          <form action="/stock" className="flex gap-2" role="search">
            <input type="hidden" name="view" value="all" />
            <label htmlFor="stock-search" className="sr-only">
              Find a product to restock
            </label>
            <Input
              id="stock-search"
              name="q"
              type="search"
              defaultValue={q}
              placeholder="Search by name or SKU"
              className="max-w-sm"
            />
            <Button type="submit" variant="outline">
              <Search aria-hidden="true" />
              Search
            </Button>
          </form>
          {all.rows.length === 0 ? (
            <Card>
              <CardContent className="py-8 text-center text-sm text-muted-foreground">
                {q ? `No products match "${q}".` : "No products yet."}
              </CardContent>
            </Card>
          ) : (
            <StockList rows={all.rows} money={format.money} testId="all-stock-list" />
          )}
          {all.pageCount > 1 && (
            <nav aria-label="Pages" className="flex items-center justify-between gap-3">
              <PageButton href={all.page > 1 ? allHref(all.page - 1) : null}>
                <ChevronLeft aria-hidden="true" />
                Previous
              </PageButton>
              <p className="text-sm text-muted-foreground tabular-nums">
                Page {all.page} of {all.pageCount}
              </p>
              <PageButton href={all.page < all.pageCount ? allHref(all.page + 1) : null}>
                Next
                <ChevronRight aria-hidden="true" />
              </PageButton>
            </nav>
          )}
        </>
      )}
    </div>
  );
}

function ViewLink({
  href,
  active,
  children,
}: {
  href: string;
  active: boolean;
  children: React.ReactNode;
}) {
  return (
    // Plain <a>: a same-page soft navigation with new search params can be dropped (see dashboard).
    <a
      href={href}
      aria-current={active ? "page" : undefined}
      className={cn(
        "flex min-h-11 items-center gap-2 rounded-md px-3 text-sm font-medium text-muted-foreground transition-colors sm:min-h-8",
        active ? "bg-background text-foreground shadow-sm" : "hover:text-foreground",
      )}
    >
      {children}
    </a>
  );
}

function PageButton({ href, children }: { href: string | null; children: React.ReactNode }) {
  return href ? (
    <Button asChild variant="outline" className="sm:h-9">
      <a href={href}>{children}</a>
    </Button>
  ) : (
    <Button variant="outline" className="sm:h-9" disabled>
      {children}
    </Button>
  );
}

function StockList({
  rows,
  money,
  testId,
}: {
  rows: StockRow[];
  money: (pesewas: number) => string;
  testId: string;
}) {
  return (
    <Card className="py-0">
      <CardContent className="px-0">
        <ul className="flex flex-col divide-y" data-testid={testId}>
          {rows.map((r) => (
            <li
              key={r.id}
              className="flex items-center justify-between gap-3 px-4 py-3"
              data-testid="stock-row"
            >
              <div className="flex min-w-0 flex-col gap-1">
                <Link
                  href={`/products/${r.id}`}
                  className="inline-flex min-h-11 items-center font-medium break-words underline-offset-4 hover:underline sm:min-h-0"
                >
                  {r.name}
                </Link>
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-muted-foreground">
                  <StockBadge row={r} />
                  <span className="tabular-nums" data-testid="stock-row-quantity">
                    Qty {r.quantityInStock.toLocaleString("en-GB")}
                  </span>
                  <span className="tabular-nums">{money(r.sellingPrice)}</span>
                </div>
              </div>
              <RestockButton
                product={{
                  id: r.id,
                  name: r.name,
                  sku: r.sku,
                  unit: r.unit,
                  quantityInStock: r.quantityInStock,
                  sellingPrice: r.sellingPrice,
                }}
                className="shrink-0"
              />
            </li>
          ))}
        </ul>
      </CardContent>
    </Card>
  );
}
