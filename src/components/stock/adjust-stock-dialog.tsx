"use client";

import type { UnitOfMeasure } from "@prisma/client";
import { zodResolver } from "@hookform/resolvers/zod";
import { LoaderCircle } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { Controller, useForm, useWatch } from "react-hook-form";
import { toast } from "sonner";

import { FormAlert } from "@/components/auth/form-alert";
import { ProductCombobox } from "@/components/stock/product-combobox";
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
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
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import {
  ADJUSTMENT_MODE_LABELS,
  ADJUSTMENT_MODES,
  ADJUSTMENT_REASONS,
  computeAdjustment,
  formatChange,
  REASON_LABELS,
  type AdjustmentMode,
} from "@/lib/stock-adjustment-rules";
import { UNIT_LABELS } from "@/lib/units";
import { cn } from "@/lib/utils";
import {
  adjustStockSchema,
  type AdjustStockData,
  type AdjustStockValues,
} from "@/lib/validators/stock-adjustment";
import { adjustStockAction } from "@/server/actions/stock-adjustment";
import type { StockInProductOption } from "@/server/queries/stock-in";

/** A product the dialog can adjust (its stock as the page last saw it). */
export type AdjustableProduct = {
  id: string;
  name: string;
  sku: string;
  unit: UnitOfMeasure;
  quantityInStock: number;
};

const QUANTITY_LABEL: Record<AdjustmentMode, string> = {
  remove: "Quantity to remove",
  add: "Quantity to add",
  count: "Counted quantity",
};

const FIELDS = new Set(["productId", "mode", "quantity", "reason", "note"]);

/**
 * Adjust stock (UI spec §4.11): product, current stock (read-only), remove /
 * add / set counted quantity, reason, note (required for Other), live
 * "New stock will be: N". The server recomputes everything from the locked
 * stock (server/stock/adjust-stock.ts), so a stale page can't adjust wrongly.
 */
export function AdjustStockDialog({
  open,
  onOpenChange,
  product,
  products,
  initialProductId,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Fixed product (product page). */
  product?: AdjustableProduct;
  /** Products to choose from (adjustments page), when no fixed product. */
  products?: StockInProductOption[];
  /** Pre-selected in the product picker (e.g. /stock/adjustments/new?productId=…). */
  initialProductId?: string;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Adjust stock</DialogTitle>
          <DialogDescription>
            For damage, loss, theft, expiry, a recount or a customer return. The reason is recorded.
          </DialogDescription>
        </DialogHeader>
        {/* Remounted on every open, so each adjustment starts from a clean form. */}
        {open && (
          <AdjustStockForm
            product={product}
            products={products}
            initialProductId={initialProductId}
            onDone={() => onOpenChange(false)}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}

function AdjustStockForm({
  product: fixedProduct,
  products = [],
  initialProductId,
  onDone,
}: {
  product?: AdjustableProduct;
  products?: StockInProductOption[];
  initialProductId?: string;
  onDone: () => void;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const form = useForm<AdjustStockValues, unknown, AdjustStockData>({
    resolver: zodResolver(adjustStockSchema),
    defaultValues: {
      productId:
        fixedProduct?.id ??
        (products.some((p) => p.id === initialProductId) ? initialProductId! : ""),
      mode: "remove",
      quantity: "",
      reason: undefined,
      note: "",
    },
  });
  const { errors } = form.formState;
  const [productId, mode, quantityText, reason] = useWatch({
    control: form.control,
    name: ["productId", "mode", "quantity", "reason"],
  });

  const product: AdjustableProduct | undefined =
    fixedProduct ?? products.find((p) => p.id === productId);
  const quantity = /^\d+$/.test(quantityText.trim()) ? Number(quantityText) : null;
  const preview =
    product && quantity !== null
      ? computeAdjustment(mode, quantity, product.quantityInStock)
      : null;

  // Valid form → confirm first (UI spec §5: AlertDialog for stock adjustments).
  const [confirming, setConfirming] = useState(false);
  const submit = form.handleSubmit(() => {
    if (preview && !preview.ok) {
      form.setError("quantity", { message: preview.message });
      return;
    }
    setConfirming(true);
  });

  function save() {
    startTransition(async () => {
      const result = await adjustStockAction(form.getValues());
      if (!result.ok) {
        const fieldErrors = Object.entries(result.fieldErrors ?? {});
        for (const [name, message] of fieldErrors) {
          if (FIELDS.has(name)) form.setError(name as keyof AdjustStockValues, { message });
        }
        setError(fieldErrors.length ? null : result.error);
        // A field problem (e.g. stock changed meanwhile) is shown on the form itself.
        if (fieldErrors.length) setConfirming(false);
        toast.error(result.error);
        return;
      }
      toast.success(
        `Stock adjusted: ${result.productName} ${result.before} → ${result.after} (${formatChange(result.change)})`,
      );
      setConfirming(false);
      onDone();
      router.refresh();
    });
  }

  return (
    <form onSubmit={submit} noValidate className="flex flex-col gap-4">
      {error && <FormAlert>{error}</FormAlert>}

      {fixedProduct ? (
        <div className="rounded-lg border bg-muted/40 px-3 py-2.5 text-sm">
          <p className="font-medium">{fixedProduct.name}</p>
          <p className="text-muted-foreground tabular-nums">{fixedProduct.sku}</p>
        </div>
      ) : (
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="adjust-product">Product *</Label>
          <Controller
            control={form.control}
            name="productId"
            render={({ field }) => (
              <ProductCombobox
                id="adjust-product"
                label="Product"
                options={products}
                value={field.value}
                onChange={(id) => form.setValue("productId", id, { shouldValidate: true })}
                invalid={!!errors.productId}
              />
            )}
          />
          {errors.productId && <p className="text-sm text-danger">{errors.productId.message}</p>}
        </div>
      )}

      <div className="flex flex-col gap-1.5">
        <Label htmlFor="adjust-current">Current stock</Label>
        <Input
          id="adjust-current"
          readOnly
          aria-readonly
          className="bg-muted/60 tabular-nums"
          value={
            product
              ? `${product.quantityInStock.toLocaleString("en-GB")} × ${UNIT_LABELS[product.unit].toLowerCase()}`
              : "—"
          }
        />
      </div>

      <fieldset className="flex flex-col gap-1.5">
        <legend className="mb-1.5 text-sm font-medium">Adjustment</legend>
        <div role="radiogroup" className="grid grid-cols-3 gap-1 rounded-lg bg-muted p-1">
          {ADJUSTMENT_MODES.map((m) => (
            <label
              key={m}
              className={cn(
                "flex min-h-11 cursor-pointer items-center justify-center rounded-md px-2 text-center text-sm leading-tight font-medium text-muted-foreground has-focus-visible:ring-3 has-focus-visible:ring-ring/50 sm:min-h-9",
                mode === m && "bg-background text-foreground shadow-card",
              )}
            >
              <input type="radio" value={m} className="sr-only" {...form.register("mode")} />
              {ADJUSTMENT_MODE_LABELS[m]}
            </label>
          ))}
        </div>
      </fieldset>

      <div className="flex flex-col gap-1.5">
        <Label htmlFor="adjust-quantity">{QUANTITY_LABEL[mode]} *</Label>
        <Input
          id="adjust-quantity"
          inputMode="numeric"
          autoComplete="off"
          aria-invalid={!!errors.quantity || (preview !== null && !preview.ok)}
          aria-describedby="adjust-preview"
          {...form.register("quantity")}
        />
        {errors.quantity && <p className="text-sm text-danger">{errors.quantity.message}</p>}
      </div>

      <p
        id="adjust-preview"
        role="status"
        className={cn(
          "rounded-lg border px-3 py-2.5 text-sm",
          preview && !preview.ok ? "border-danger/30 bg-danger/5 text-danger" : "bg-secondary/60",
        )}
        data-testid="adjust-preview"
      >
        {!product ? (
          "Choose a product to see the new stock."
        ) : preview === null ? (
          <>
            New stock will be: <span className="font-semibold tabular-nums">—</span>
          </>
        ) : preview.ok ? (
          <>
            New stock will be:{" "}
            <span className="font-semibold tabular-nums">
              {preview.newQuantity.toLocaleString("en-GB")}
            </span>{" "}
            <span className="text-muted-foreground tabular-nums">
              ({formatChange(preview.change)})
            </span>
          </>
        ) : (
          preview.message
        )}
      </p>

      <div className="flex flex-col gap-1.5">
        <Label htmlFor="adjust-reason">Reason *</Label>
        <Controller
          control={form.control}
          name="reason"
          render={({ field }) => (
            <Select value={field.value ?? ""} onValueChange={field.onChange}>
              <SelectTrigger id="adjust-reason" className="w-full" aria-invalid={!!errors.reason}>
                <SelectValue placeholder="Choose a reason" />
              </SelectTrigger>
              <SelectContent>
                {ADJUSTMENT_REASONS.map((r) => (
                  <SelectItem key={r} value={r}>
                    {REASON_LABELS[r]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}
        />
        {errors.reason && <p className="text-sm text-danger">{errors.reason.message}</p>}
      </div>

      <div className="flex flex-col gap-1.5">
        <Label htmlFor="adjust-note">{reason === "OTHER" ? "Note *" : "Note"}</Label>
        <Textarea
          id="adjust-note"
          rows={2}
          maxLength={300}
          aria-invalid={!!errors.note}
          placeholder={reason === "OTHER" ? "What happened?" : "Optional"}
          {...form.register("note")}
        />
        {errors.note && <p className="text-sm text-danger">{errors.note.message}</p>}
      </div>

      <DialogFooter>
        <Button type="button" variant="outline" onClick={onDone}>
          Cancel
        </Button>
        <Button type="submit" disabled={pending || (preview !== null && !preview.ok)}>
          Save adjustment
        </Button>
      </DialogFooter>

      <AlertDialog
        open={confirming}
        onOpenChange={(next) => {
          if (!next && !pending) setConfirming(false);
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Adjust stock of {product?.name ?? "this product"}?</AlertDialogTitle>
            <AlertDialogDescription data-testid="adjust-confirm-text">
              {product && preview?.ok
                ? `Stock goes from ${product.quantityInStock.toLocaleString("en-GB")} to ${preview.newQuantity.toLocaleString("en-GB")} (${formatChange(preview.change)})${reason ? `, reason: ${REASON_LABELS[reason].toLowerCase()}` : ""}. This is recorded in the stock history and can't be undone — make another adjustment to correct it.`
                : "This is recorded in the stock history."}
            </AlertDialogDescription>
          </AlertDialogHeader>
          {error && <FormAlert>{error}</FormAlert>}
          <AlertDialogFooter>
            <AlertDialogCancel disabled={pending}>Go back</AlertDialogCancel>
            <Button onClick={save} disabled={pending}>
              {pending && <LoaderCircle className="animate-spin" aria-hidden="true" />}
              Adjust stock
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </form>
  );
}
