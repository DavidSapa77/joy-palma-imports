"use client";

import {
  createColumnHelper,
  functionalUpdate,
  rowSortingFeature,
  tableFeatures,
  useTable,
  type SortingState,
  type Updater,
} from "@tanstack/react-table";
import {
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  ChevronLeft,
  ChevronRight,
  Download,
  Package,
  PackageSearch,
  Plus,
  Search,
} from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState, useTransition } from "react";

import { Can, useCan } from "@/components/auth/can";
import { ProductActionsMenu } from "@/components/products/product-actions";
import { useFormatters } from "@/components/settings/settings-provider";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { stockBadgeLabel, type StockStatus } from "@/lib/stock-status";
import { UNIT_LABELS } from "@/lib/units";
import { cn } from "@/lib/utils";
import {
  hasProductFilters,
  NO_CATEGORY,
  PRODUCT_STOCK_FILTER_LABELS,
  PRODUCT_STOCK_FILTERS,
  productListQuery,
  type ProductListParams,
  type ProductSortKey,
  type ProductStockFilter,
} from "@/lib/validators/products";
import type { CategoryOption } from "@/server/queries/categories";
import type { ProductListPage, ProductListRow } from "@/server/queries/products";

const ALL_CATEGORIES = "__all";
const SEARCH_DEBOUNCE_MS = 300;

const features = tableFeatures({ rowSortingFeature });
const column = createColumnHelper<typeof features, ProductListRow>();

/** Column id → server sort key (only these columns sort). */
const SORTABLE: Partial<Record<string, ProductSortKey>> = {
  name: "name",
  price: "price",
  stock: "stock",
};

const ALIGN_RIGHT = new Set(["price", "cost", "sold", "actions"]);

const productHref = (id: string) => `/products/${encodeURIComponent(id)}`;

const STOCK_BADGE_VARIANT: Record<StockStatus, "success" | "warning" | "danger"> = {
  IN_STOCK: "success",
  LOW: "warning",
  OUT: "danger",
};

export function StockBadge({
  row,
}: {
  row: Pick<ProductListRow, "quantityInStock" | "stockStatus">;
}) {
  return (
    <Badge
      variant={STOCK_BADGE_VARIANT[row.stockStatus]}
      data-testid="stock-badge"
      data-status={row.stockStatus}
      className="tabular-nums"
    >
      {stockBadgeLabel(row.quantityInStock, row.stockStatus)}
    </Badge>
  );
}

function ProductThumb({ row }: { row: ProductListRow }) {
  return (
    <div className="flex size-10 shrink-0 items-center justify-center overflow-hidden rounded-md border bg-secondary text-muted-foreground">
      {row.imageUrl ? (
        // Product images can live on any host, so a plain <img> (not next/image) is used.
        // eslint-disable-next-line @next/next/no-img-element
        <img src={row.imageUrl} alt="" className="size-full object-cover" loading="lazy" />
      ) : (
        <Package className="size-5" aria-hidden="true" />
      )}
    </div>
  );
}

function useColumns(showCost: boolean, showActions: boolean, money: (pesewas: number) => string) {
  return useMemo(
    () =>
      column.columns([
        column.display({
          id: "image",
          header: () => <span className="sr-only">Image</span>,
          cell: ({ row }) => <ProductThumb row={row.original} />,
        }),
        column.accessor("name", {
          id: "name",
          header: "Name",
          cell: ({ row }) => (
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                <p className="font-medium text-foreground" data-testid="product-name">
                  <Link
                    href={productHref(row.original.id)}
                    className="rounded-sm hover:underline focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                  >
                    {row.original.name}
                  </Link>
                </p>
                {row.original.isArchived && <Badge variant="secondary">Archived</Badge>}
              </div>
              <p className="text-xs text-muted-foreground tabular-nums">{row.original.sku}</p>
            </div>
          ),
        }),
        column.accessor("categoryName", {
          id: "category",
          header: "Category",
          cell: ({ getValue }) =>
            getValue() ?? <span className="text-muted-foreground">No category</span>,
        }),
        column.accessor("unit", {
          id: "unit",
          header: "Unit",
          cell: ({ getValue }) => UNIT_LABELS[getValue()],
        }),
        column.accessor("sellingPrice", {
          id: "price",
          header: "Price",
          cell: ({ getValue }) => money(getValue()),
        }),
        ...(showCost
          ? [
              column.accessor("costPrice", {
                id: "cost",
                header: "Cost",
                cell: ({ getValue }) => {
                  const cost = getValue();
                  return cost === undefined ? "" : money(cost);
                },
              }),
            ]
          : []),
        column.accessor("quantityInStock", {
          id: "stock",
          header: "In stock",
          cell: ({ row }) => <StockBadge row={row.original} />,
        }),
        column.accessor("soldLast30Days", {
          id: "sold",
          header: "Sold (30 days)",
          cell: ({ getValue }) => getValue().toLocaleString("en-GB"),
        }),
        ...(showActions
          ? [
              column.display({
                id: "actions",
                header: () => <span className="sr-only">Actions</span>,
                cell: ({ row }) => <ProductActionsMenu product={row.original} />,
              }),
            ]
          : []),
      ]),
    [showCost, showActions, money],
  );
}

/** Products list (UI spec §4.7): toolbar, table (≥ 640px) or cards (phones), server-side paging. */
export function ProductList({
  params,
  result,
  categories,
  hasAnyProducts,
}: {
  params: ProductListParams;
  result: ProductListPage;
  categories: CategoryOption[];
  hasAnyProducts: boolean;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const format = useFormatters();
  const [pending, startTransition] = useTransition();
  const canEdit = useCan("product.edit");
  const canChangePrice = useCan("product.price.change");
  const canArchive = useCan("product.archive");
  const columns = useColumns(
    result.showCost,
    canEdit || canChangePrice || canArchive,
    format.money,
  );

  // `target` is what the list was last asked to show. It runs ahead of `params` while a
  // navigation is in flight, so quick successive changes (type, then pick a filter) build
  // on each other instead of on the stale URL. The search box text is its own state.
  const [target, setTarget] = useState(params);
  const [search, setSearch] = useState(params.q);
  const [urlParams, setUrlParams] = useState(params);
  if (productListQuery(params) !== productListQuery(urlParams)) {
    // The URL changed: our own navigation arriving, or Back/Forward/a link.
    setUrlParams(params);
    if (productListQuery(params) !== productListQuery(target)) {
      setTarget(params);
      setSearch(params.q);
    }
  }

  const debounce = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  function navigate(next: Partial<ProductListParams>) {
    clearTimeout(debounce.current);
    // Any filter, search or sort change starts again at page 1.
    const merged: ProductListParams = { ...target, q: search.trim(), page: 1, ...next };
    setTarget(merged);
    startTransition(() =>
      router.replace(`${pathname}${productListQuery(merged)}`, { scroll: false }),
    );
  }
  const navigateRef = useRef(navigate);
  useEffect(() => {
    navigateRef.current = navigate;
  });

  // Search as you type (debounced), so the list follows without pressing Enter.
  useEffect(() => {
    if (search.trim() === target.q) return;
    debounce.current = setTimeout(() => navigateRef.current({}), SEARCH_DEBOUNCE_MS);
    return () => clearTimeout(debounce.current);
  }, [search, target.q]);

  const sorting: SortingState = [{ id: target.sort, desc: target.dir === "desc" }];
  const table = useTable({
    features,
    columns,
    data: result.rows,
    getRowId: (row) => row.id,
    state: { sorting },
    manualSorting: true,
    enableSortingRemoval: false,
    onSortingChange: (updater: Updater<SortingState>) => {
      const [next] = functionalUpdate(updater, sorting);
      const key = next ? SORTABLE[next.id] : undefined;
      if (next && key) navigate({ sort: key, dir: next.desc ? "desc" : "asc" });
    },
  });

  const filtered = hasProductFilters(params);
  const exportHref = `/products/export${productListQuery({ ...params, page: 1 })}`;
  const from = result.total === 0 ? 0 : (result.page - 1) * result.pageSize + 1;
  const to = Math.min(result.page * result.pageSize, result.total);

  function clearFilters() {
    setSearch("");
    navigate({ q: "", category: "", stock: "all" });
  }

  return (
    <div className="flex flex-col gap-4">
      {/* Toolbar */}
      <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-end">
        <div className="flex flex-col gap-1.5 sm:min-w-64 sm:flex-1">
          <Label htmlFor="product-search">Search</Label>
          <div className="relative">
            <Search
              className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground"
              aria-hidden="true"
            />
            <Input
              id="product-search"
              type="search"
              placeholder="Name or SKU"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") navigate({ q: search.trim() });
              }}
              className="pl-8 sm:h-9"
              autoComplete="off"
            />
          </div>
        </div>
        <div className="grid grid-cols-2 gap-3 sm:flex">
          <div className="flex min-w-0 flex-col gap-1.5">
            <Label htmlFor="product-category">Category</Label>
            <Select
              value={target.category || ALL_CATEGORIES}
              onValueChange={(v) => navigate({ category: v === ALL_CATEGORIES ? "" : v })}
            >
              <SelectTrigger
                id="product-category"
                className="w-full sm:w-44 sm:data-[size=default]:h-9"
              >
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={ALL_CATEGORIES}>All categories</SelectItem>
                {categories.map((c) => (
                  <SelectItem key={c.id} value={c.id}>
                    {c.name}
                    {!c.isActive && " (archived)"}
                  </SelectItem>
                ))}
                <SelectItem value={NO_CATEGORY}>No category</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div className="flex min-w-0 flex-col gap-1.5">
            <Label htmlFor="product-stock">Stock</Label>
            <Select
              value={target.stock}
              onValueChange={(v) => navigate({ stock: v as ProductStockFilter })}
            >
              <SelectTrigger
                id="product-stock"
                className="w-full sm:w-36 sm:data-[size=default]:h-9"
              >
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {PRODUCT_STOCK_FILTERS.map((f) => (
                  <SelectItem key={f} value={f}>
                    {PRODUCT_STOCK_FILTER_LABELS[f]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        </div>
        <div className="flex gap-3 sm:ml-auto">
          <Can perm="report.export">
            <Button asChild variant="outline" className="flex-1 sm:h-9 sm:flex-none">
              <a href={exportHref} download>
                <Download aria-hidden="true" />
                Export CSV
              </a>
            </Button>
          </Can>
          <Can perm="product.edit">
            <Button asChild className="flex-1 sm:h-9 sm:flex-none">
              <Link href="/products/new">
                <Plus aria-hidden="true" />
                Add product
              </Link>
            </Button>
          </Can>
        </div>
      </div>

      <div
        aria-busy={pending}
        className={cn("flex flex-col gap-3 transition-opacity", pending && "opacity-60")}
      >
        <p className="text-sm text-muted-foreground" aria-live="polite" data-testid="product-count">
          {result.total === 0
            ? "No products"
            : `Showing ${from}–${to} of ${result.total} product${result.total === 1 ? "" : "s"}`}
        </p>

        {result.total === 0 ? (
          <EmptyState
            kind={filtered ? "noMatch" : hasAnyProducts ? "allArchived" : "noProducts"}
            onClear={clearFilters}
            onShowArchived={() => navigate({ stock: "archived" })}
          />
        ) : (
          <>
            {/* ≥ 640px: table */}
            <Card className="hidden py-0 sm:block">
              <Table>
                <TableHeader>
                  {table.getHeaderGroups().map((group) => (
                    <TableRow key={group.id}>
                      {group.headers.map((header) => {
                        const sortable = SORTABLE[header.column.id] !== undefined;
                        const sorted = sortable ? header.column.getIsSorted() : false;
                        return (
                          <TableHead
                            key={header.id}
                            aria-sort={
                              sorted === "asc"
                                ? "ascending"
                                : sorted === "desc"
                                  ? "descending"
                                  : undefined
                            }
                            className={cn(
                              "first:pl-4 last:pr-4",
                              ALIGN_RIGHT.has(header.column.id) && "text-right",
                              header.column.id === "image" && "w-14",
                            )}
                          >
                            {sortable ? (
                              <button
                                type="button"
                                onClick={header.column.getToggleSortingHandler()}
                                className="-mx-1 inline-flex items-center gap-1 rounded px-1 py-1 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                              >
                                <table.FlexRender header={header} />
                                {sorted === "asc" ? (
                                  <ArrowUp className="size-3.5" aria-hidden="true" />
                                ) : sorted === "desc" ? (
                                  <ArrowDown className="size-3.5" aria-hidden="true" />
                                ) : (
                                  <ArrowUpDown className="size-3.5 opacity-50" aria-hidden="true" />
                                )}
                              </button>
                            ) : (
                              <table.FlexRender header={header} />
                            )}
                          </TableHead>
                        );
                      })}
                    </TableRow>
                  ))}
                </TableHeader>
                <TableBody>
                  {table.getRowModel().rows.map((row) => (
                    <TableRow
                      key={row.id}
                      data-testid="product-row"
                      data-sku={row.original.sku}
                      className="cursor-pointer"
                      onClick={(event) => {
                        // Whole row opens the product; links, buttons and menus (and clicks
                        // inside dialogs, which bubble through React portals) do their own thing.
                        const target = event.target as Element;
                        if (!event.currentTarget.contains(target)) return;
                        if (target.closest("a, button, [role='menuitem']")) return;
                        router.push(productHref(row.original.id));
                      }}
                    >
                      {row.getAllCells().map((cell) => (
                        <TableCell
                          key={cell.id}
                          data-column={cell.column.id}
                          className={cn(
                            "first:pl-4 last:pr-4",
                            ALIGN_RIGHT.has(cell.column.id) && "text-right tabular-nums",
                          )}
                        >
                          <table.FlexRender cell={cell} />
                        </TableCell>
                      ))}
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </Card>

            {/* Phones: cards */}
            <ul className="flex flex-col gap-3 sm:hidden">
              {result.rows.map((row) => (
                <li key={row.id} data-testid="product-card" data-sku={row.sku}>
                  <Card className="flex-row items-center gap-1 py-0 pr-1">
                    <Link
                      href={productHref(row.id)}
                      className="flex min-w-0 flex-1 items-center gap-3 rounded-l-xl py-3 pl-4 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                    >
                      <ProductThumb row={row} />
                      <div className="min-w-0 flex-1">
                        <p className="truncate font-medium" data-testid="product-name">
                          {row.name}
                        </p>
                        <p className="truncate text-xs text-muted-foreground">
                          {row.sku}
                          {row.categoryName && ` · ${row.categoryName}`}
                        </p>
                        <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                          <StockBadge row={row} />
                          {row.isArchived && <Badge variant="secondary">Archived</Badge>}
                        </div>
                      </div>
                      <div className="shrink-0 text-right">
                        <p className="font-semibold tabular-nums" data-testid="product-price">
                          {format.money(row.sellingPrice)}
                        </p>
                        {row.costPrice !== undefined && (
                          <p className="text-xs text-muted-foreground tabular-nums">
                            Cost {format.money(row.costPrice)}
                          </p>
                        )}
                        <p className="text-xs text-muted-foreground tabular-nums">
                          {row.soldLast30Days} sold · 30d
                        </p>
                      </div>
                    </Link>
                    <ProductActionsMenu product={row} className="shrink-0" />
                  </Card>
                </li>
              ))}
            </ul>

            {result.pageCount > 1 && (
              <Pagination params={params} page={result.page} pageCount={result.pageCount} />
            )}
          </>
        )}
      </div>
    </div>
  );
}

function Pagination({
  params,
  page,
  pageCount,
}: {
  params: ProductListParams;
  page: number;
  pageCount: number;
}) {
  const href = (p: number) => `/products${productListQuery({ ...params, page: p })}`;
  return (
    <nav aria-label="Pages" className="flex items-center justify-between gap-3">
      {page > 1 ? (
        <Button asChild variant="outline" className="sm:h-9">
          <Link href={href(page - 1)} scroll={false}>
            <ChevronLeft aria-hidden="true" />
            Previous
          </Link>
        </Button>
      ) : (
        <Button variant="outline" className="sm:h-9" disabled>
          <ChevronLeft aria-hidden="true" />
          Previous
        </Button>
      )}
      <p className="text-sm text-muted-foreground tabular-nums">
        Page {page} of {pageCount}
      </p>
      {page < pageCount ? (
        <Button asChild variant="outline" className="sm:h-9">
          <Link href={href(page + 1)} scroll={false}>
            Next
            <ChevronRight aria-hidden="true" />
          </Link>
        </Button>
      ) : (
        <Button variant="outline" className="sm:h-9" disabled>
          Next
          <ChevronRight aria-hidden="true" />
        </Button>
      )}
    </nav>
  );
}

function EmptyState({
  kind,
  onClear,
  onShowArchived,
}: {
  kind: "noMatch" | "allArchived" | "noProducts";
  onClear: () => void;
  onShowArchived: () => void;
}) {
  if (kind === "allArchived") {
    return (
      <Card className="items-center gap-2 px-4 py-10 text-center" data-testid="products-empty">
        <Package className="size-8 text-muted-foreground" aria-hidden="true" />
        <p className="font-medium">All products are archived</p>
        <Button variant="outline" className="mt-2 sm:h-9" onClick={onShowArchived}>
          Show archived products
        </Button>
      </Card>
    );
  }
  if (kind === "noMatch") {
    return (
      <Card className="items-center gap-2 px-4 py-10 text-center" data-testid="products-empty">
        <PackageSearch className="size-8 text-muted-foreground" aria-hidden="true" />
        <p className="font-medium">No products match</p>
        <p className="text-sm text-muted-foreground">Try another search or filter.</p>
        <Button variant="outline" className="mt-2 sm:h-9" onClick={onClear}>
          Clear filters
        </Button>
      </Card>
    );
  }
  return (
    <Card className="items-center gap-2 px-4 py-10 text-center" data-testid="products-empty">
      <Package className="size-8 text-muted-foreground" aria-hidden="true" />
      <p className="font-medium">No products yet</p>
      <Can
        perm="product.edit"
        fallback={
          <p className="text-sm text-muted-foreground">
            Products added by the owner or a manager will appear here.
          </p>
        }
      >
        <p className="text-sm text-muted-foreground">
          Add your first product, then receive stock for it.
        </p>
        <Button asChild className="mt-2 sm:h-9">
          <Link href="/products/new">
            <Plus aria-hidden="true" />
            Add your first product
          </Link>
        </Button>
      </Can>
    </Card>
  );
}
