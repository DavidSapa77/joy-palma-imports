"use client";

import type { UnitOfMeasure } from "@prisma/client";
import { zodResolver } from "@hookform/resolvers/zod";
import { LoaderCircle, Lock, PackagePlus } from "lucide-react";
import { useState, useTransition } from "react";
import { useForm } from "react-hook-form";
import { toast } from "sonner";

import { useCan } from "@/components/auth/can";
import { FormAlert } from "@/components/auth/form-alert";
import { useFormatters } from "@/components/settings/settings-provider";
import { Button } from "@/components/ui/button";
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
import { formatDecimal } from "@/lib/money";
import { UNIT_LABELS } from "@/lib/units";
import { cn } from "@/lib/utils";
import { restockSchema, type RestockData, type RestockValues } from "@/lib/validators/restock";
import { restockAction } from "@/server/actions/stock";

export type RestockTarget = {
  id: string;
  name: string;
  sku: string;
  unit: UnitOfMeasure;
  quantityInStock: number;
  sellingPrice: number;
};

/**
 * "Restock" button + dialog (Stock page rows, product page): how many arrived,
 * the selling price (pre-filled; only the Owner may change it, which goes to
 * price history and the audit log) and an optional note. The server re-checks
 * everything (server/stock/restock.ts).
 */
export function RestockButton({
  product,
  variant = "outline",
  size = "sm",
  className,
}: {
  product: RestockTarget;
  variant?: "default" | "outline";
  size?: "sm" | "default";
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button
        type="button"
        variant={variant}
        size={size}
        className={cn("min-h-11 sm:min-h-0", className)}
        onClick={() => setOpen(true)}
        data-testid="restock-button"
      >
        <PackagePlus aria-hidden="true" />
        Restock
        <span className="sr-only"> {product.name}</span>
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="sm:max-w-md" data-testid="restock-dialog">
          {/* Remount on open so the fields start from the current values. */}
          {open && <RestockForm product={product} onClose={() => setOpen(false)} />}
        </DialogContent>
      </Dialog>
    </>
  );
}

function RestockForm({ product, onClose }: { product: RestockTarget; onClose: () => void }) {
  const format = useFormatters();
  const canChangePrice = useCan("product.price.change");
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const form = useForm<RestockValues, unknown, RestockData>({
    resolver: zodResolver(restockSchema),
    defaultValues: {
      productId: product.id,
      quantity: "",
      sellingPrice: formatDecimal(product.sellingPrice),
      note: "",
    },
  });
  const { errors } = form.formState;
  const unit = UNIT_LABELS[product.unit].toLowerCase();

  const submit = form.handleSubmit((data) => {
    const raw = form.getValues();
    // Without the price permission the stored price is sent back unchanged.
    if (!canChangePrice) raw.sellingPrice = formatDecimal(product.sellingPrice);
    startTransition(async () => {
      const result = await restockAction(raw);
      if (!result.ok) {
        setError(result.fieldErrors ? null : result.error);
        for (const [field, message] of Object.entries(result.fieldErrors ?? {})) {
          if (field === "quantity" || field === "sellingPrice" || field === "note") {
            form.setError(field, { message });
          }
        }
        if (!result.fieldErrors) toast.error(result.error);
        return;
      }
      toast.success(
        `Added ${data.quantity.toLocaleString("en-GB")} to ${result.name} — now ${result.quantityInStock.toLocaleString("en-GB")} in stock` +
          (result.priceChanged ? `, new price ${format.money(data.sellingPrice)}` : ""),
      );
      onClose();
    });
  });

  const fieldError = (field: "quantity" | "sellingPrice" | "note") =>
    errors[field]?.message ? (
      <p id={`restock-${field}-error`} className="text-sm text-danger">
        {errors[field]?.message}
      </p>
    ) : null;

  return (
    <form onSubmit={submit} noValidate className="flex flex-col gap-4">
      <DialogHeader>
        <DialogTitle>Restock</DialogTitle>
        <DialogDescription>
          {product.name} · {product.sku}
        </DialogDescription>
      </DialogHeader>

      {error && <FormAlert>{error}</FormAlert>}

      <div className="flex flex-col gap-1.5">
        <Label htmlFor="restock-current">Current quantity</Label>
        <Input
          id="restock-current"
          readOnly
          aria-readonly
          value={`${product.quantityInStock.toLocaleString("en-GB")} × ${unit}`}
          className="bg-muted/60 text-muted-foreground tabular-nums"
        />
      </div>

      <div className="flex flex-col gap-1.5">
        <Label htmlFor="restock-quantity">Quantity arriving *</Label>
        <Input
          id="restock-quantity"
          inputMode="numeric"
          autoComplete="off"
          autoFocus
          aria-invalid={!!errors.quantity}
          aria-describedby={errors.quantity ? "restock-quantity-error" : undefined}
          {...form.register("quantity")}
        />
        {fieldError("quantity")}
      </div>

      <div className="flex flex-col gap-1.5">
        <Label htmlFor="restock-sellingPrice">Selling price</Label>
        <div className="relative">
          <Input
            id="restock-sellingPrice"
            inputMode="decimal"
            autoComplete="off"
            readOnly={!canChangePrice}
            aria-readonly={!canChangePrice || undefined}
            aria-invalid={!!errors.sellingPrice}
            aria-describedby={
              errors.sellingPrice ? "restock-sellingPrice-error" : "restock-sellingPrice-hint"
            }
            className={cn(!canChangePrice && "bg-muted/60 pr-8 text-muted-foreground")}
            {...form.register("sellingPrice")}
          />
          {!canChangePrice && (
            <Lock
              className="pointer-events-none absolute top-1/2 right-2.5 size-4 -translate-y-1/2 text-muted-foreground"
              aria-hidden="true"
            />
          )}
        </div>
        {!errors.sellingPrice && (
          <p id="restock-sellingPrice-hint" className="text-xs text-muted-foreground">
            {canChangePrice
              ? "Change it only if the price has changed."
              : "Only the owner can change the price."}
          </p>
        )}
        {fieldError("sellingPrice")}
      </div>

      <div className="flex flex-col gap-1.5">
        <Label htmlFor="restock-note">Note (optional)</Label>
        <Textarea
          id="restock-note"
          rows={2}
          maxLength={300}
          placeholder="e.g. December shipment"
          {...form.register("note")}
        />
        {fieldError("note")}
      </div>

      <DialogFooter>
        <Button type="button" variant="outline" onClick={onClose} disabled={pending}>
          Cancel
        </Button>
        <Button type="submit" disabled={pending}>
          {pending && <LoaderCircle className="animate-spin" aria-hidden="true" />}
          Save
        </Button>
      </DialogFooter>
    </form>
  );
}
