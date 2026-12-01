"use client";

import { LoaderCircle, MessageSquarePlus, PackageCheck, ShoppingCart, X } from "lucide-react";
import { useRouter } from "next/navigation";
import { useMemo, useState, useTransition } from "react";
import { toast } from "sonner";

import { useCan } from "@/components/auth/can";
import { FormAlert } from "@/components/auth/form-alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Command,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/components/ui/command";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  cleanItemName,
  itemKey,
  MAX_ITEM_NAME,
  MAX_QUANTITY_WANTED,
  MAX_REQUEST_NOTE,
} from "@/lib/request-rules";
import { logRequestAction } from "@/server/actions/requests";
import type { RequestProductOption } from "@/server/queries/requests";

const MAX_MATCHES = 8;

/** Every typed word must appear in the name or SKU (as on New Sale). */
function matchesWords(product: RequestProductOption, query: string): boolean {
  const haystack = `${product.name} ${product.sku}`.toLowerCase();
  return query
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean)
    .every((w) => haystack.includes(w));
}

function ProductStock({ product }: { product: RequestProductOption }) {
  if (product.isArchived) return <Badge variant="outline">Archived</Badge>;
  if (product.quantityInStock > 0) {
    return (
      <Badge variant="success" className="tabular-nums">
        {product.quantityInStock.toLocaleString("en-GB")} in stock
      </Badge>
    );
  }
  return <Badge variant="danger">Out of stock</Badge>;
}

/**
 * "Log request" (UI spec §4.12): "What did the customer ask for?" matches
 * existing products (any status, archived included) or takes free text;
 * optional quantity and note; one tap to save. When the chosen product is in
 * stock, it offers to record a sale instead: `onSellInstead` (New Sale adds it
 * to the cart), otherwise a link to New Sale for roles that can sell.
 */
export function LogRequestDialog({
  open,
  onOpenChange,
  products,
  onSellInstead,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  products: RequestProductOption[];
  onSellInstead?: (productId: string) => void;
}) {
  const router = useRouter();
  const canSell = useCan("sale.create");
  const [query, setQuery] = useState("");
  const [chosen, setChosen] = useState<RequestProductOption | null>(null);
  const [quantity, setQuantity] = useState("");
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Partial<Record<string, string>>>({});
  const [pending, startTransition] = useTransition();

  const typed = cleanItemName(query);
  const matches = useMemo(
    () => (typed ? products.filter((p) => matchesWords(p, typed)).slice(0, MAX_MATCHES) : []),
    [products, typed],
  );
  const exactMatch = matches.some((p) => itemKey(p.name) === itemKey(typed));
  const inStock = chosen && !chosen.isArchived && chosen.quantityInStock > 0;
  const canSave = !!chosen || typed !== "";

  function reset() {
    setQuery("");
    setChosen(null);
    setQuantity("");
    setNote("");
    setError(null);
    setFieldErrors({});
  }

  function close(next: boolean) {
    if (pending) return;
    if (!next) reset();
    onOpenChange(next);
  }

  function sellInstead(productId: string) {
    close(false);
    if (onSellInstead) onSellInstead(productId);
    else router.push(`/sales/new?add=${encodeURIComponent(productId)}`);
  }

  function save() {
    const quantityWanted = quantity.trim() === "" ? null : Number(quantity);
    if (quantityWanted !== null && (!Number.isInteger(quantityWanted) || quantityWanted < 1)) {
      setFieldErrors({ quantityWanted: "Enter a whole number of at least 1" });
      return;
    }
    startTransition(async () => {
      const result = await logRequestAction({
        productId: chosen?.id ?? null,
        itemName: chosen ? chosen.name : typed,
        quantityWanted,
        note,
      });
      if (!result.ok) {
        setError(result.error);
        setFieldErrors(result.fieldErrors ?? {});
        return;
      }
      toast.success(`Request logged: ${result.itemName}`);
      reset();
      onOpenChange(false);
      router.refresh();
    });
  }

  return (
    <Dialog open={open} onOpenChange={close}>
      <DialogContent
        className="max-h-[calc(100dvh-2rem)] overflow-y-auto"
        data-testid="log-request-dialog"
      >
        <DialogHeader>
          <DialogTitle>Log a customer request</DialogTitle>
          <DialogDescription>
            Note what the customer asked for, so the owner knows what to import next.
          </DialogDescription>
        </DialogHeader>

        <form
          // min-w-0: long typed text must not widen the dialog's grid column on phones.
          className="flex min-w-0 flex-col gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            if (canSave && !pending) save();
          }}
        >
          <div className="flex flex-col gap-1.5">
            {/* The combobox is named by Command's label (cmdk sets the input's id itself). */}
            <p className="text-sm leading-none font-medium select-none" aria-hidden="true">
              What did the customer ask for? *
            </p>
            {chosen ? (
              <div
                className="flex min-h-11 items-center gap-2 rounded-md border bg-muted/40 px-3 py-2"
                data-testid="request-chosen"
              >
                <div className="min-w-0 flex-1">
                  <p className="truncate font-medium">{chosen.name}</p>
                  <p className="text-xs text-muted-foreground">{chosen.sku}</p>
                </div>
                <ProductStock product={chosen} />
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  aria-label="Choose something else"
                  onClick={() => setChosen(null)}
                >
                  <X aria-hidden="true" />
                </Button>
              </div>
            ) : (
              <Command
                shouldFilter={false}
                className="w-full min-w-0 rounded-lg! border bg-background p-0"
                label="What did the customer ask for?"
              >
                <CommandInput
                  value={query}
                  onValueChange={setQuery}
                  maxLength={MAX_ITEM_NAME}
                  placeholder="Type a product or anything else…"
                  aria-invalid={!!fieldErrors.itemName}
                  className="h-11 sm:h-8"
                />
                {typed !== "" && (
                  <CommandList className="max-h-60 border-t p-1">
                    <CommandGroup>
                      {matches.map((p) => (
                        <CommandItem
                          key={p.id}
                          value={`product:${p.id}`}
                          onSelect={() => setChosen(p)}
                          data-testid="request-product-option"
                          className="min-h-11 min-w-0 gap-3 sm:min-h-0"
                        >
                          <div className="min-w-0 flex-1">
                            <div className="truncate font-medium">{p.name}</div>
                            <div className="text-xs text-muted-foreground">{p.sku}</div>
                          </div>
                          <ProductStock product={p} />
                        </CommandItem>
                      ))}
                      {!exactMatch && (
                        <CommandItem
                          value={`text:${typed}`}
                          onSelect={() => setQuery(typed)}
                          data-testid="request-free-text"
                          className="min-h-11 min-w-0 sm:min-h-0"
                        >
                          <MessageSquarePlus aria-hidden="true" />
                          <span className="min-w-0 truncate">Not in the catalogue: “{typed}”</span>
                        </CommandItem>
                      )}
                    </CommandGroup>
                  </CommandList>
                )}
              </Command>
            )}
            {fieldErrors.itemName && <p className="text-xs text-danger">{fieldErrors.itemName}</p>}
          </div>

          {inStock && (
            <div
              role="status"
              data-testid="request-in-stock"
              className="flex flex-col gap-2 rounded-lg border border-success/40 bg-success/5 p-3 text-sm"
            >
              <p className="flex items-center gap-2 font-medium">
                <PackageCheck className="size-4 text-success" aria-hidden="true" />
                This item is in stock ({chosen.quantityInStock.toLocaleString("en-GB")}) — record a
                sale instead?
              </p>
              {(onSellInstead || canSell) && (
                <Button
                  type="button"
                  variant="outline"
                  className="self-start"
                  onClick={() => sellInstead(chosen.id)}
                >
                  <ShoppingCart aria-hidden="true" />
                  Add to sale
                </Button>
              )}
            </div>
          )}

          <div className="grid gap-4 sm:grid-cols-[8rem_1fr]">
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="request-quantity">Quantity wanted</Label>
              <Input
                id="request-quantity"
                inputMode="numeric"
                pattern="[0-9]*"
                autoComplete="off"
                value={quantity}
                max={MAX_QUANTITY_WANTED}
                onChange={(e) => setQuantity(e.target.value.replace(/[^\d]/g, "").slice(0, 7))}
                aria-invalid={!!fieldErrors.quantityWanted}
                placeholder="Optional"
                className="h-11 tabular-nums sm:h-8"
              />
              {fieldErrors.quantityWanted && (
                <p className="text-xs text-danger">{fieldErrors.quantityWanted}</p>
              )}
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="request-note">Note</Label>
              <Textarea
                id="request-note"
                rows={2}
                maxLength={MAX_REQUEST_NOTE}
                value={note}
                onChange={(e) => setNote(e.target.value)}
                placeholder="Optional — colour, size, budget…"
              />
            </div>
          </div>

          {error && <FormAlert>{error}</FormAlert>}

          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => close(false)} disabled={pending}>
              Cancel
            </Button>
            <Button type="submit" disabled={!canSave || pending}>
              {pending && <LoaderCircle className="animate-spin" aria-hidden="true" />}
              Save request
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** A "Log request" button with its dialog, for pages without their own (dashboard, /requests). */
export function LogRequestButton({
  products,
  variant = "default",
}: {
  products: RequestProductOption[];
  variant?: "default" | "outline";
}) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button variant={variant} onClick={() => setOpen(true)}>
        <MessageSquarePlus aria-hidden="true" />
        Log a request
      </Button>
      <LogRequestDialog open={open} onOpenChange={setOpen} products={products} />
    </>
  );
}
