"use client";

import type { UnitOfMeasure } from "@prisma/client";
import { zodResolver } from "@hookform/resolvers/zod";
import {
  Archive,
  ArchiveRestore,
  Ellipsis,
  LoaderCircle,
  PackagePlus,
  Pencil,
  SlidersHorizontal,
  Tag,
} from "lucide-react";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { useForm } from "react-hook-form";
import { toast } from "sonner";
import type { z } from "zod";

import { useCan } from "@/components/auth/can";
import { AdjustStockDialog } from "@/components/stock/adjust-stock-dialog";
import { FormAlert } from "@/components/auth/form-alert";
import { useFormatters } from "@/components/settings/settings-provider";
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
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { formatDecimal, parseMoneyInput } from "@/lib/money";
import { formatMarginPercent, marginPercent } from "@/lib/product-rules";
import { cn } from "@/lib/utils";
import { changePriceSchema } from "@/lib/validators/product-form";
import {
  archiveProductAction,
  changeProductPriceAction,
  restoreProductAction,
} from "@/server/actions/products";

/** What the actions need to know about a product (cost only for roles that may see it). */
export type ProductActionTarget = {
  id: string;
  name: string;
  sku: string;
  sellingPrice: number;
  costPrice?: number;
  isArchived: boolean;
  /** Needed for Adjust stock (product page). */
  quantityInStock?: number;
  unit?: UnitOfMeasure;
};

type Dialogs = "price" | "archive" | "adjust" | null;

/**
 * The ⋯ menu for a product (UI spec §4.7–4.8): Edit, Change price (Owner) and
 * Archive / Restore, each shown only to roles that may use it. Renders
 * nothing for roles with none of them. The server re-checks every action.
 */
export function ProductActionsMenu({
  product,
  className,
  stockActions = false,
}: {
  product: ProductActionTarget;
  className?: string;
  /** Also offer Receive stock and Adjust stock (on the product page). */
  stockActions?: boolean;
}) {
  const router = useRouter();
  const canEdit = useCan("product.edit");
  const canChangePrice = useCan("product.price.change") && product.costPrice !== undefined;
  const canArchive = useCan("product.archive");
  const canReceive = useCan("stock.in") && stockActions;
  const canAdjust =
    useCan("stock.adjust") &&
    stockActions &&
    product.quantityInStock !== undefined &&
    product.unit !== undefined;
  const [open, setOpen] = useState<Dialogs>(null);

  if (!canEdit && !canChangePrice && !canArchive && !canReceive && !canAdjust) return null;
  const productQuery = `?productId=${encodeURIComponent(product.id)}`;

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            variant="ghost"
            size="icon"
            aria-label={`Actions for ${product.name}`}
            className={className}
            data-testid="product-actions"
          >
            <Ellipsis aria-hidden="true" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-52">
          {canEdit && (
            <DropdownMenuItem
              className="min-h-11 sm:min-h-9"
              onSelect={() => router.push(`/products/${product.id}/edit`)}
            >
              <Pencil aria-hidden="true" />
              Edit
            </DropdownMenuItem>
          )}
          {canChangePrice && (
            <DropdownMenuItem className="min-h-11 sm:min-h-9" onSelect={() => setOpen("price")}>
              <Tag aria-hidden="true" />
              Change price
            </DropdownMenuItem>
          )}
          {canReceive && (
            <DropdownMenuItem
              className="min-h-11 sm:min-h-9"
              onSelect={() => router.push(`/stock/in/new${productQuery}`)}
            >
              <PackagePlus aria-hidden="true" />
              Receive stock
            </DropdownMenuItem>
          )}
          {canAdjust && (
            <DropdownMenuItem className="min-h-11 sm:min-h-9" onSelect={() => setOpen("adjust")}>
              <SlidersHorizontal aria-hidden="true" />
              Adjust stock
            </DropdownMenuItem>
          )}
          {canArchive && (
            <DropdownMenuItem
              className="min-h-11 sm:min-h-9"
              variant={product.isArchived ? "default" : "destructive"}
              onSelect={() => setOpen("archive")}
            >
              {product.isArchived ? (
                <ArchiveRestore aria-hidden="true" />
              ) : (
                <Archive aria-hidden="true" />
              )}
              {product.isArchived ? "Restore" : "Archive"}
            </DropdownMenuItem>
          )}
        </DropdownMenuContent>
      </DropdownMenu>

      {canChangePrice && product.costPrice !== undefined && (
        <ChangePriceDialog
          open={open === "price"}
          onClose={() => setOpen(null)}
          product={{ ...product, costPrice: product.costPrice }}
        />
      )}
      {canAdjust && (
        <AdjustStockDialog
          open={open === "adjust"}
          onOpenChange={(o) => setOpen(o ? "adjust" : null)}
          product={{
            id: product.id,
            name: product.name,
            sku: product.sku,
            unit: product.unit!,
            quantityInStock: product.quantityInStock!,
          }}
        />
      )}
      {canArchive && (
        <ArchiveDialog open={open === "archive"} onClose={() => setOpen(null)} product={product} />
      )}
    </>
  );
}

// ---------------------------------------------------------------------------
// Change price (Owner)

const priceFormSchema = changePriceSchema.omit({ productId: true });
type PriceFormValues = z.input<typeof priceFormSchema>;

export function ChangePriceDialog({
  open,
  onClose,
  product,
}: {
  open: boolean;
  onClose: () => void;
  product: ProductActionTarget & { costPrice: number };
}) {
  return (
    <Dialog open={open} onOpenChange={(next) => !next && onClose()}>
      <DialogContent className="sm:max-w-md">
        {/* Remount on open so the fields start from the current prices. */}
        {open && <ChangePriceForm product={product} onClose={onClose} />}
      </DialogContent>
    </Dialog>
  );
}

function ChangePriceForm({
  product,
  onClose,
}: {
  product: ProductActionTarget & { costPrice: number };
  onClose: () => void;
}) {
  const format = useFormatters();
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const form = useForm<PriceFormValues, unknown, z.output<typeof priceFormSchema>>({
    resolver: zodResolver(priceFormSchema),
    defaultValues: {
      sellingPrice: formatDecimal(product.sellingPrice),
      costPrice: formatDecimal(product.costPrice),
      note: "",
    },
  });
  const { errors } = form.formState;

  const typedPrice = parseMoneyInput(form.watch("sellingPrice"));
  const typedCost = parseMoneyInput(form.watch("costPrice"));
  const oldMargin = marginPercent(product.sellingPrice, product.costPrice);
  const newMargin =
    typedPrice !== null && typedCost !== null ? marginPercent(typedPrice, typedCost) : null;

  const submit = form.handleSubmit((data) => {
    if (data.sellingPrice === product.sellingPrice && data.costPrice === product.costPrice) {
      form.setError("sellingPrice", {
        message: "The new prices are the same as the current ones",
      });
      return;
    }
    const raw = form.getValues();
    startTransition(async () => {
      const result = await changeProductPriceAction({ productId: product.id, ...raw });
      if (!result.ok) {
        setError(result.fieldErrors ? null : result.error);
        for (const [field, message] of Object.entries(result.fieldErrors ?? {})) {
          if (field === "sellingPrice" || field === "costPrice" || field === "note") {
            form.setError(field, { message });
          }
        }
        return;
      }
      toast.success(`New price saved for ${product.name}`);
      onClose();
    });
  });

  const fieldError = (field: keyof PriceFormValues) =>
    errors[field]?.message ? (
      <p id={`price-${field}-error`} className="text-sm text-danger">
        {errors[field]?.message}
      </p>
    ) : null;

  return (
    <form onSubmit={submit} noValidate className="flex flex-col gap-4">
      <DialogHeader>
        <DialogTitle>Change price</DialogTitle>
        <DialogDescription>
          {product.name} · {product.sku}. Past sales keep the price they were sold at.
        </DialogDescription>
      </DialogHeader>

      {error && <FormAlert>{error}</FormAlert>}

      <div className="rounded-lg border bg-muted/40 px-3 py-2">
        <table className="w-full text-sm" data-testid="price-preview">
          <thead>
            <tr className="text-xs text-muted-foreground">
              <th scope="col" className="text-left font-normal">
                <span className="sr-only">Price</span>
              </th>
              <th scope="col" className="text-right font-medium">
                Current
              </th>
              <th scope="col" className="text-right font-medium">
                New
              </th>
            </tr>
          </thead>
          <tbody>
            <PreviewRow
              label="Selling price"
              current={format.money(product.sellingPrice)}
              next={typedPrice === null ? "—" : format.money(typedPrice)}
            />
            <PreviewRow
              label="Cost price"
              current={format.money(product.costPrice)}
              next={typedCost === null ? "—" : format.money(typedCost)}
            />
            <PreviewRow
              label="Margin"
              current={formatMarginPercent(oldMargin)}
              next={formatMarginPercent(newMargin)}
              testId="new-margin"
              highlight={newMargin !== null && newMargin < 0}
            />
          </tbody>
        </table>
      </div>

      <div className="grid gap-4 sm:grid-cols-2">
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="price-sellingPrice">New selling price</Label>
          <Input
            id="price-sellingPrice"
            inputMode="decimal"
            autoComplete="off"
            aria-invalid={!!errors.sellingPrice}
            aria-describedby={errors.sellingPrice ? "price-sellingPrice-error" : undefined}
            {...form.register("sellingPrice")}
          />
          {fieldError("sellingPrice")}
        </div>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="price-costPrice">New cost price</Label>
          <Input
            id="price-costPrice"
            inputMode="decimal"
            autoComplete="off"
            aria-invalid={!!errors.costPrice}
            aria-describedby={errors.costPrice ? "price-costPrice-error" : undefined}
            {...form.register("costPrice")}
          />
          {fieldError("costPrice")}
        </div>
      </div>
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="price-note">Note (optional)</Label>
        <Textarea
          id="price-note"
          rows={2}
          maxLength={300}
          placeholder="e.g. Higher cost on the new shipment"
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
          Save new price
        </Button>
      </DialogFooter>
    </form>
  );
}

function PreviewRow({
  label,
  current,
  next,
  testId,
  highlight,
}: {
  label: string;
  current: string;
  next: string;
  testId?: string;
  highlight?: boolean;
}) {
  return (
    <tr>
      <th scope="row" className="py-0.5 text-left font-normal text-muted-foreground">
        {label}
      </th>
      <td className="py-0.5 text-right tabular-nums">{current}</td>
      <td
        className={cn("py-0.5 text-right font-medium tabular-nums", highlight && "text-danger")}
        data-testid={testId}
      >
        {next}
      </td>
    </tr>
  );
}

// ---------------------------------------------------------------------------
// Archive / restore

export function ArchiveDialog({
  open,
  onClose,
  product,
}: {
  open: boolean;
  onClose: () => void;
  product: ProductActionTarget;
}) {
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const restoring = product.isArchived;

  function run() {
    startTransition(async () => {
      const action = restoring ? restoreProductAction : archiveProductAction;
      const result = await action({ productId: product.id });
      if (!result.ok) return setError(result.error);
      toast.success(restoring ? `${product.name} restored` : `${product.name} archived`);
      setError(null);
      onClose();
    });
  }

  return (
    <AlertDialog
      open={open}
      onOpenChange={(next) => {
        if (!next && !pending) {
          setError(null);
          onClose();
        }
      }}
    >
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>
            {restoring ? `Restore ${product.name}?` : `Archive ${product.name}?`}
          </AlertDialogTitle>
          <AlertDialogDescription>
            {restoring
              ? "It will show on sale screens again and can be sold."
              : "It disappears from sale screens and can't be sold. Its sales, stock and price history are kept, and you can restore it at any time."}
          </AlertDialogDescription>
        </AlertDialogHeader>
        {error && <FormAlert>{error}</FormAlert>}
        <AlertDialogFooter>
          <AlertDialogCancel disabled={pending}>Cancel</AlertDialogCancel>
          <Button variant={restoring ? "default" : "destructive"} onClick={run} disabled={pending}>
            {pending && <LoaderCircle className="animate-spin" aria-hidden="true" />}
            {restoring ? "Restore" : "Archive"}
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
