"use client";

import { forwardRef, useState, type KeyboardEvent } from "react";

import { useFormatters } from "@/components/settings/settings-provider";
import { StockBadge } from "@/components/products/stock-badge";
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/components/ui/command";
import type { SaleProductOption } from "@/server/queries/new-sale";

/** Every typed word must appear in the name or SKU (predictable, unlike fuzzy matching). */
function matches(_value: string, search: string, keywords?: string[]): number {
  const haystack = (keywords ?? []).join(" ").toLowerCase();
  const words = search.toLowerCase().split(/\s+/).filter(Boolean);
  return words.every((w) => haystack.includes(w)) ? 1 : 0;
}

/**
 * Product search for the New Sale screen (UI spec §4.4): type a name or SKU;
 * each result shows price and a stock badge; out-of-stock products are shown
 * but can't be picked. Enter adds the highlighted product.
 */
export const ProductSearch = forwardRef<
  HTMLInputElement,
  {
    products: SaleProductOption[];
    onPick: (productId: string) => void;
  }
>(function ProductSearch({ products, onPick }, ref) {
  const format = useFormatters();
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);

  function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    // Ctrl+Enter completes the sale (handled by the screen), it doesn't add a product.
    if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) event.preventDefault();
    if (event.key === "Escape") setOpen(false);
  }

  return (
    <Command
      filter={matches}
      onKeyDown={onKeyDown}
      className="relative overflow-visible rounded-lg! border bg-background p-0"
      label="Search products"
    >
      <CommandInput
        ref={ref}
        value={query}
        onValueChange={(value) => {
          setQuery(value);
          setOpen(true);
        }}
        onFocus={() => setOpen(true)}
        onBlur={() => setOpen(false)}
        onClick={() => setOpen(true)}
        placeholder="Search products by name or SKU…"
        className="h-11 sm:h-8"
      />
      {open && (
        <CommandList
          // Keep focus in the search box while clicking or tapping a result.
          onMouseDown={(e) => e.preventDefault()}
          className="absolute inset-x-0 top-full z-30 mt-1 rounded-lg border bg-popover p-1 shadow-lg"
        >
          <CommandEmpty>No product matches “{query}”.</CommandEmpty>
          <CommandGroup>
            {products.map((p) => (
              <CommandItem
                key={p.id}
                value={p.id}
                keywords={[p.name, p.sku]}
                disabled={p.stockStatus === "OUT"}
                onSelect={() => {
                  onPick(p.id);
                  setQuery("");
                  setOpen(false);
                }}
                data-testid="product-option"
                className="gap-3"
              >
                <div className="min-w-0 flex-1">
                  <div className="truncate font-medium">{p.name}</div>
                  <div className="text-xs text-muted-foreground tabular-nums">
                    {p.sku} · {format.money(p.sellingPrice)}
                  </div>
                </div>
                <StockBadge row={p} />
              </CommandItem>
            ))}
          </CommandGroup>
        </CommandList>
      )}
    </Command>
  );
});
