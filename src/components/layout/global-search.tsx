"use client";

import { Command as CommandPrimitive } from "cmdk";
import { ArrowLeft, LoaderCircle, Plus, ReceiptText, Search } from "lucide-react";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from "react";

import { useCan } from "@/components/auth/can";
import { StockBadge } from "@/components/products/stock-badge";
import { useFormatters } from "@/components/settings/settings-provider";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Command, CommandGroup, CommandItem, CommandList } from "@/components/ui/command";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import {
  ADD_TO_SALE_EVENT,
  normalizeSearchQuery,
  SEARCH_DEBOUNCE_MS,
  SEARCH_MAX_LENGTH,
  type SearchResults,
} from "@/lib/global-search";
import { cn } from "@/lib/utils";

/**
 * Global search in the top bar (UI spec §4.2), for every role. From one
 * character, ~200 ms after typing stops, the server (/api/search) returns
 * matching products (name or SKU) and, for people who may open them,
 * receipts. Choosing a product opens its page, a receipt opens the sale;
 * people who sell also get "Add to sale".
 *
 * ≥640px: a search box with a dropdown. Below: a search button that opens a
 * full-screen search. Ctrl+K / ⌘K and "/" focus it; arrows move, Enter
 * opens, Esc closes.
 */

const LABEL = "Quick search";
const PLACEHOLDER = "Search products…";
const DESKTOP = "(min-width: 640px)";

type Fetched = { query: string; results: SearchResults | null };

/** Debounced, cancellable fetch; ignores answers to anything but the latest text. */
function useSearch(text: string) {
  const query = normalizeSearchQuery(text);
  const [fetched, setFetched] = useState<Fetched | null>(null);

  useEffect(() => {
    if (!query) return;
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      try {
        const res = await fetch(`/api/search?q=${encodeURIComponent(query)}`, {
          signal: controller.signal,
          cache: "no-store",
        });
        if (!res.ok) throw new Error(`Search failed (${res.status})`);
        setFetched({ query, results: (await res.json()) as SearchResults });
      } catch {
        if (!controller.signal.aborted) setFetched({ query, results: null });
      }
    }, SEARCH_DEBOUNCE_MS);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [query]);

  const current = fetched?.query === query ? fetched : null;
  return {
    query,
    loading: !!query && !current,
    failed: current !== null && current.results === null,
    // While the next answer loads, the previous results stay (no flicker).
    results: query ? (current?.results ?? fetched?.results ?? null) : null,
  };
}

const isTypingTarget = (target: EventTarget | null) =>
  target instanceof HTMLElement &&
  (target.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName));

export function GlobalSearch() {
  const router = useRouter();
  const pathname = usePathname();
  const canSell = useCan("sale.create");
  const [text, setText] = useState("");
  const [dropdownOpen, setDropdownOpen] = useState(false);
  const [fullScreenOpen, setFullScreenOpen] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const boxRef = useRef<HTMLDivElement>(null);
  const search = useSearch(text);

  // Ctrl+K / ⌘K anywhere; "/" when not typing (New Sale keeps "/" for its own search).
  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      const ctrlK =
        event.key.toLowerCase() === "k" &&
        (event.ctrlKey || event.metaKey) &&
        !event.altKey &&
        !event.shiftKey;
      const slash =
        event.key === "/" &&
        !event.ctrlKey &&
        !event.metaKey &&
        !event.altKey &&
        !isTypingTarget(event.target) &&
        !pathname.startsWith("/sales/new");
      if (!ctrlK && !slash) return;
      event.preventDefault();
      if (window.matchMedia(DESKTOP).matches) {
        inputRef.current?.focus();
        inputRef.current?.select();
        setDropdownOpen(true);
      } else {
        setFullScreenOpen(true);
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [pathname]);

  function close() {
    setDropdownOpen(false);
    setFullScreenOpen(false);
    setText("");
    inputRef.current?.blur();
  }

  function open(href: string) {
    close();
    router.push(href);
  }

  function addToSale(productId: string) {
    if (pathname === "/sales/new") {
      // Already selling: add to the cart on screen instead of reloading it.
      close();
      window.dispatchEvent(new CustomEvent(ADD_TO_SALE_EVENT, { detail: productId }));
    } else {
      open(`/sales/new?add=${encodeURIComponent(productId)}`);
    }
  }

  function onKeyDown(event: ReactKeyboardEvent) {
    if (event.key === "Escape") {
      event.preventDefault();
      close();
    }
  }

  const results = (big: boolean) => (
    <SearchResultsList
      search={search}
      big={big}
      canSell={canSell}
      onOpen={open}
      onAddToSale={addToSale}
    />
  );

  return (
    <>
      {/* ≥640px: search box with a dropdown */}
      <div
        ref={boxRef}
        className="relative hidden sm:block"
        onBlur={(event) => {
          if (!boxRef.current?.contains(event.relatedTarget as Node | null)) setDropdownOpen(false);
        }}
      >
        <Command
          shouldFilter={false}
          label={LABEL}
          onKeyDown={onKeyDown}
          className="overflow-visible rounded-lg! bg-transparent p-0"
        >
          <div className="relative">
            <Search
              className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground"
              aria-hidden="true"
            />
            <CommandPrimitive.Input
              ref={inputRef}
              value={text}
              maxLength={SEARCH_MAX_LENGTH}
              onValueChange={(value) => {
                setText(value);
                setDropdownOpen(true);
              }}
              onFocus={() => setDropdownOpen(true)}
              placeholder={PLACEHOLDER}
              data-testid="global-search-input"
              className="h-9 w-56 rounded-lg border border-input bg-background pr-8 pl-8 text-sm outline-none placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 lg:w-72"
            />
            <kbd
              aria-hidden="true"
              className="pointer-events-none absolute top-1/2 right-2 -translate-y-1/2 rounded border bg-muted px-1.5 font-sans text-[11px] text-muted-foreground"
            >
              /
            </kbd>
          </div>
          {dropdownOpen && search.query && (
            <CommandList
              // Keep focus in the box while clicking a result.
              onMouseDown={(event) => event.preventDefault()}
              className="absolute top-full right-0 z-40 mt-1 max-h-[min(70vh,32rem)] w-[28rem] max-w-[calc(100vw-2rem)] rounded-lg border bg-popover p-1 shadow-lg"
            >
              {results(false)}
            </CommandList>
          )}
        </Command>
      </div>

      {/* <640px: a button that opens a full-screen search */}
      <Button
        variant="outline"
        aria-label="Open search"
        onClick={() => setFullScreenOpen(true)}
        className="size-11 p-0 text-muted-foreground sm:hidden"
      >
        <Search aria-hidden="true" />
      </Button>
      <Dialog
        open={fullScreenOpen}
        onOpenChange={(next) => (next ? setFullScreenOpen(true) : close())}
      >
        <DialogContent
          showCloseButton={false}
          className="top-0 left-0 flex h-dvh max-w-none translate-x-0 translate-y-0 flex-col gap-0 rounded-none p-0 ring-0 sm:max-w-none data-open:zoom-in-100"
        >
          <DialogTitle className="sr-only">Search</DialogTitle>
          <DialogDescription className="sr-only">
            Find a product by name or SKU, or a receipt by its number.
          </DialogDescription>
          <Command
            shouldFilter={false}
            label={LABEL}
            onKeyDown={onKeyDown}
            className="min-h-0 flex-1 rounded-none! p-0"
          >
            <div className="flex items-center gap-2 border-b p-2">
              <Button
                variant="ghost"
                className="size-11 p-0"
                aria-label="Close search"
                onClick={close}
              >
                <ArrowLeft aria-hidden="true" />
              </Button>
              <CommandPrimitive.Input
                autoFocus
                value={text}
                maxLength={SEARCH_MAX_LENGTH}
                onValueChange={setText}
                placeholder={PLACEHOLDER}
                className="h-11 min-w-0 flex-1 rounded-lg border border-input bg-background px-3 text-base outline-none placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50"
              />
            </div>
            <CommandList className="max-h-none flex-1 p-2">
              {search.query ? (
                results(true)
              ) : (
                <p className="px-2 py-6 text-center text-sm text-muted-foreground">
                  Type a product name, SKU or receipt number.
                </p>
              )}
            </CommandList>
          </Command>
        </DialogContent>
      </Dialog>
    </>
  );
}

function SearchResultsList({
  search,
  big,
  canSell,
  onOpen,
  onAddToSale,
}: {
  search: ReturnType<typeof useSearch>;
  big: boolean;
  canSell: boolean;
  onOpen: (href: string) => void;
  onAddToSale: (productId: string) => void;
}) {
  const format = useFormatters();
  const { results, loading, failed, query } = search;
  const products = results?.products ?? [];
  const receipts = results?.receipts ?? [];
  const itemClass = cn("items-center gap-3", big ? "min-h-14 px-3 py-2.5" : "py-2");

  if (failed) {
    return (
      <p role="alert" className="px-3 py-6 text-center text-sm text-danger">
        Search didn&apos;t work. Check the connection and try again.
      </p>
    );
  }
  if (!results) {
    return (
      <p
        role="status"
        className="flex items-center justify-center gap-2 py-6 text-sm text-muted-foreground"
      >
        <LoaderCircle className="size-4 animate-spin" aria-hidden="true" />
        Searching…
      </p>
    );
  }
  if (!loading && products.length === 0 && receipts.length === 0) {
    return (
      <p role="status" className="px-3 py-6 text-center text-sm text-muted-foreground">
        No products match “{query}”
      </p>
    );
  }

  return (
    <div aria-busy={loading} data-testid="global-search-results">
      {products.length > 0 && (
        <CommandGroup heading="Products">
          {products.map((p) => (
            <CommandItem
              key={p.id}
              value={`product:${p.id}`}
              onSelect={() => onOpen(`/products/${p.id}`)}
              className={itemClass}
              data-testid="search-product"
            >
              <div className="min-w-0 flex-1">
                <div className="flex min-w-0 items-center gap-2">
                  <span className="truncate font-medium text-foreground">{p.name}</span>
                  {p.isArchived && (
                    <Badge variant="secondary" className="shrink-0">
                      Archived
                    </Badge>
                  )}
                </div>
                <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
                  <span className="tabular-nums">{p.sku}</span>
                  <span aria-hidden="true">·</span>
                  <span className="font-medium text-foreground tabular-nums">
                    {format.money(p.sellingPrice)}
                  </span>
                  <StockBadge row={p} />
                </div>
              </div>
              {canSell && !p.isArchived && (
                <Button
                  type="button"
                  variant="outline"
                  size={big ? "default" : "sm"}
                  disabled={p.stockStatus === "OUT"}
                  aria-label={`Add ${p.name} to sale`}
                  className={cn("shrink-0", big && "min-h-11")}
                  onPointerDown={(event) => event.stopPropagation()}
                  onClick={(event) => {
                    event.stopPropagation();
                    onAddToSale(p.id);
                  }}
                >
                  <Plus aria-hidden="true" />
                  Add to sale
                </Button>
              )}
            </CommandItem>
          ))}
        </CommandGroup>
      )}
      {products.length === 0 && (
        <p className="px-3 pt-3 pb-1 text-sm text-muted-foreground">No products match “{query}”</p>
      )}
      {receipts.length > 0 && (
        <CommandGroup heading="Receipts">
          {receipts.map((r) => (
            <CommandItem
              key={r.id}
              value={`receipt:${r.id}`}
              onSelect={() => onOpen(`/sales/${r.id}`)}
              className={itemClass}
              data-testid="search-receipt"
            >
              <ReceiptText className="text-muted-foreground" aria-hidden="true" />
              <div className="min-w-0 flex-1">
                <div className="font-medium text-foreground tabular-nums">{r.receiptNumber}</div>
                <div className="text-xs text-muted-foreground">
                  {format.dateTime(new Date(r.soldAt))}
                </div>
              </div>
              {r.status === "VOIDED" && <Badge variant="danger">Voided</Badge>}
              <span className="font-medium text-foreground tabular-nums">
                {format.money(r.total)}
              </span>
            </CommandItem>
          ))}
        </CommandGroup>
      )}
    </div>
  );
}
