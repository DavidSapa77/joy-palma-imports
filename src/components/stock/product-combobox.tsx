"use client";

import { Check, ChevronsUpDown } from "lucide-react";
import { useState } from "react";

import { Button } from "@/components/ui/button";
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/components/ui/command";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { cn } from "@/lib/utils";
import type { StockInProductOption } from "@/server/queries/stock-in";

/** Search-as-you-type product picker (name or SKU) for one stock-in line. */
export function ProductCombobox({
  id,
  options,
  value,
  onChange,
  invalid,
  label,
  describedBy,
}: {
  id: string;
  options: StockInProductOption[];
  value: string;
  onChange: (productId: string) => void;
  invalid?: boolean;
  /** Accessible name, e.g. "Product, line 2". */
  label: string;
  describedBy?: string;
}) {
  const [open, setOpen] = useState(false);
  const selected = options.find((o) => o.id === value);

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          id={id}
          type="button"
          variant="outline"
          role="combobox"
          aria-expanded={open}
          aria-label={selected ? `${label}: ${selected.name}` : label}
          aria-invalid={invalid}
          aria-describedby={describedBy}
          className={cn(
            "h-auto min-h-11 w-full justify-between px-3 py-1.5 text-left font-normal sm:min-h-9",
            !selected && "text-muted-foreground",
          )}
        >
          <span className="min-w-0 truncate">
            {selected ? (
              <>
                {selected.name}{" "}
                <span className="text-xs text-muted-foreground tabular-nums">{selected.sku}</span>
              </>
            ) : (
              "Choose a product…"
            )}
          </span>
          <ChevronsUpDown className="opacity-50" aria-hidden="true" />
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-(--radix-popover-trigger-width) min-w-72 p-0" align="start">
        <Command>
          <CommandInput placeholder="Search by name or SKU…" />
          <CommandList>
            <CommandEmpty>No active product matches.</CommandEmpty>
            <CommandGroup>
              {options.map((option) => (
                <CommandItem
                  key={option.id}
                  value={option.id}
                  keywords={[option.name, option.sku]}
                  className="min-h-11 sm:min-h-0"
                  onSelect={() => {
                    onChange(option.id);
                    setOpen(false);
                  }}
                >
                  <Check
                    className={cn("shrink-0", option.id === value ? "opacity-100" : "opacity-0")}
                    aria-hidden="true"
                  />
                  <span className="min-w-0 flex-1 truncate">{option.name}</span>
                  <span className="shrink-0 text-xs text-muted-foreground tabular-nums">
                    {option.sku} · {option.quantityInStock} in stock
                  </span>
                </CommandItem>
              ))}
            </CommandGroup>
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}
