"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { LoaderCircle, Lock, Package, PackagePlus } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState, useTransition, type ReactNode } from "react";
import { Controller, useForm } from "react-hook-form";
import { toast } from "sonner";

import { useCan, useAccess } from "@/components/auth/can";
import { FormAlert } from "@/components/auth/form-alert";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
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
import { formatDecimal } from "@/lib/money";
import {
  isEditable,
  productPriceRules,
  type PriceFieldRule,
  type ProductFormMode,
} from "@/lib/product-rules";
import { UNIT_LABELS, UNITS } from "@/lib/units";
import { cn } from "@/lib/utils";
import {
  withPriceRules,
  type ProductFormData,
  type ProductFormValues,
} from "@/lib/validators/product-form";
import { createProductAction, updateProductAction } from "@/server/actions/products";
import type { CategoryOption } from "@/server/queries/categories";
import type { ProductDetail } from "@/server/queries/products";

/** A product just created from the form (prices in pesewas, as saved). */
export type CreatedProduct = {
  id: string;
  name: string;
  sku: string;
  unit: ProductFormData["unit"];
  costPrice: number | null;
};

const NO_CATEGORY = "__none";
type FieldName = keyof ProductFormValues;
const FIELD_NAMES = new Set<string>(Object.keys(initialValues(null, "")));

const PRICE_HINT: Partial<Record<PriceFieldRule, string>> = {
  readOnly: "Only the owner can change prices, with Change price.",
};

function initialValues(product: ProductDetail | null, suggestedSku: string): ProductFormValues {
  return {
    name: product?.name ?? "",
    sku: product?.sku ?? suggestedSku,
    suggestedSku: product ? "" : suggestedSku,
    categoryId: product?.categoryId ?? "",
    unit: product?.unit ?? "PIECE",
    sellingPrice: product ? formatDecimal(product.sellingPrice) : "",
    costPrice: product?.costPrice !== undefined ? formatDecimal(product.costPrice) : "",
    lowStockThreshold: product?.ownLowStockThreshold?.toString() ?? "",
    description: product?.description ?? "",
    removeImage: "",
  };
}

/**
 * Product form (UI spec §4.9). Price fields follow lib/product-rules.ts for
 * the signed-in role — the server applies the same rules again. There is no
 * quantity field: stock arrives through a stock-in.
 */
export function ProductForm({
  mode,
  product,
  categories,
  suggestedSku,
  defaultLowStockThreshold,
  onCreated,
  onCancel,
}: {
  mode: ProductFormMode;
  /** The product being edited (null when creating). */
  product: ProductDetail | null;
  /** Active categories, plus the product's own category if it was archived. */
  categories: CategoryOption[];
  suggestedSku: string;
  defaultLowStockThreshold: number;
  /**
   * Embedded use (e.g. "+ New product" on the stock-in form): called after a
   * create instead of offering a stock-in and leaving the page.
   */
  onCreated?: (product: CreatedProduct) => void;
  /** Embedded use: Cancel closes the host instead of going back to the products list. */
  onCancel?: () => void;
}) {
  const router = useRouter();
  const access = useAccess();
  const canReceiveStock = useCan("stock.in");
  const rules = useMemo(() => productPriceRules(access, mode), [access, mode]);
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [created, setCreated] = useState<{ id: string; name: string; sku: string } | null>(null);
  const [filePreview, setFilePreview] = useState<string | null>(null);
  const [imageError, setImageError] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  const form = useForm<ProductFormValues, unknown, ProductFormData>({
    resolver: zodResolver(withPriceRules(rules)),
    defaultValues: initialValues(product, suggestedSku),
  });
  const { errors } = form.formState;
  const removeImage = form.watch("removeImage") === "on";

  // Free the object URL of a previewed file.
  useEffect(() => () => void (filePreview && URL.revokeObjectURL(filePreview)), [filePreview]);

  const submit = form.handleSubmit((parsed) => {
    const raw = form.getValues();
    const formData = new FormData();
    for (const [key, value] of Object.entries(raw)) formData.set(key, value ?? "");
    // Read-only and hidden prices are never sent; the server keeps the stored ones.
    if (!isEditable(rules.sellingPrice)) formData.set("sellingPrice", "");
    if (!isEditable(rules.costPrice)) formData.set("costPrice", "");
    if (product) formData.set("productId", product.id);
    const file = fileRef.current?.files?.[0];
    if (file && !removeImage) formData.set("imageFile", file);

    startTransition(async () => {
      const result = product
        ? await updateProductAction(formData)
        : await createProductAction(formData);
      if (!result.ok) {
        const fieldErrors = Object.entries(result.fieldErrors ?? {});
        setError(fieldErrors.length ? null : result.error);
        setImageError(result.fieldErrors?.imageFile ?? null);
        for (const [name, message] of fieldErrors) {
          if (FIELD_NAMES.has(name)) form.setError(name as FieldName, { message });
        }
        toast.error(result.error);
        return;
      }
      setError(null);
      if ("sku" in result && onCreated) {
        toast.success(`${result.name} added`);
        onCreated({
          id: result.productId,
          name: result.name,
          sku: result.sku,
          unit: parsed.unit,
          costPrice: isEditable(rules.costPrice) ? parsed.costPrice : null,
        });
        return;
      }
      if ("sku" in result) {
        setCreated({ id: result.productId, name: result.name, sku: result.sku });
        return;
      }
      toast.success("Product saved");
      router.push(`/products/${result.productId}`);
    });
  });

  const field = (
    name: FieldName | "imageFile",
    label: string,
    control: ReactNode,
    hint?: string,
  ) => {
    const message = name === "imageFile" ? imageError : errors[name]?.message;
    return (
      <div className="flex flex-col gap-1.5">
        <Label htmlFor={`product-${name}`}>{label}</Label>
        {control}
        {hint && !message && (
          <p id={`product-${name}-hint`} className="text-xs text-muted-foreground">
            {hint}
          </p>
        )}
        {message && (
          <p id={`product-${name}-error`} className="text-sm text-danger">
            {message}
          </p>
        )}
      </div>
    );
  };

  const describedBy = (name: keyof ProductFormValues, hasHint = false) =>
    errors[name] ? `product-${name}-error` : hasHint ? `product-${name}-hint` : undefined;

  const priceInput = (name: "sellingPrice" | "costPrice", label: string) => {
    const rule = rules[name];
    if (rule === "hidden") return null;
    const editable = isEditable(rule);
    const hint =
      PRICE_HINT[rule] ??
      (name === "costPrice" ? "What one unit costs you." : "Price per unit, e.g. 1250 or 1,250.50");
    return field(
      name,
      rule === "required" ? `${label} *` : label,
      <div className="relative">
        <Input
          id={`product-${name}`}
          inputMode="decimal"
          autoComplete="off"
          readOnly={!editable}
          aria-readonly={!editable || undefined}
          aria-invalid={!!errors[name]}
          aria-describedby={describedBy(name, true)}
          className={cn(!editable && "bg-muted/60 pr-8 text-muted-foreground")}
          {...form.register(name)}
        />
        {!editable && (
          <Lock
            className="pointer-events-none absolute top-1/2 right-2.5 size-4 -translate-y-1/2 text-muted-foreground"
            aria-hidden="true"
          />
        )}
      </div>,
      hint,
    );
  };

  const imageSrc = removeImage ? null : (filePreview ?? product?.imageUrl ?? null);

  return (
    <>
      <form onSubmit={submit} noValidate className="flex max-w-3xl flex-col gap-4">
        {error && <FormAlert>{error}</FormAlert>}

        <Section title="Details">
          {field(
            "name",
            "Name *",
            <Input
              id="product-name"
              autoComplete="off"
              maxLength={120}
              aria-invalid={!!errors.name}
              aria-describedby={describedBy("name")}
              {...form.register("name")}
            />,
          )}
          <div className="grid gap-4 md:grid-cols-2">
            {field(
              "sku",
              "SKU",
              <Input
                id="product-sku"
                autoComplete="off"
                maxLength={40}
                aria-invalid={!!errors.sku}
                aria-describedby={describedBy("sku", true)}
                {...form.register("sku")}
              />,
              mode === "create" ? "Filled in automatically; you can change it." : "Must be unique.",
            )}
            {field(
              "unit",
              "Unit *",
              <Controller
                control={form.control}
                name="unit"
                render={({ field: f }) => (
                  <Select value={f.value} onValueChange={f.onChange}>
                    <SelectTrigger
                      id="product-unit"
                      className="w-full"
                      aria-invalid={!!errors.unit}
                    >
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {UNITS.map((u) => (
                        <SelectItem key={u} value={u}>
                          {UNIT_LABELS[u]}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                )}
              />,
            )}
          </div>
          {field(
            "categoryId",
            "Category",
            <Controller
              control={form.control}
              name="categoryId"
              render={({ field: f }) => (
                <Select
                  value={f.value || NO_CATEGORY}
                  onValueChange={(v) => f.onChange(v === NO_CATEGORY ? "" : v)}
                >
                  <SelectTrigger
                    id="product-categoryId"
                    className="w-full"
                    aria-invalid={!!errors.categoryId}
                  >
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value={NO_CATEGORY}>No category</SelectItem>
                    {categories.map((c) => (
                      <SelectItem key={c.id} value={c.id}>
                        {c.name}
                        {!c.isActive && " (archived)"}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              )}
            />,
          )}
          {field(
            "description",
            "Description",
            <Textarea
              id="product-description"
              rows={3}
              maxLength={1000}
              aria-invalid={!!errors.description}
              {...form.register("description")}
            />,
          )}
        </Section>

        <Section
          title="Price & stock alert"
          description={
            mode === "create"
              ? "Stock isn't entered here: receive it with a stock-in after saving."
              : "Stock changes only through stock-ins, sales and adjustments."
          }
        >
          <div className="grid gap-4 md:grid-cols-2">
            {priceInput("sellingPrice", "Selling price")}
            {priceInput("costPrice", "Cost price")}
          </div>
          {field(
            "lowStockThreshold",
            "Low-stock threshold",
            <Input
              id="product-lowStockThreshold"
              inputMode="numeric"
              autoComplete="off"
              placeholder={String(defaultLowStockThreshold)}
              className="md:max-w-40"
              aria-invalid={!!errors.lowStockThreshold}
              aria-describedby={describedBy("lowStockThreshold", true)}
              {...form.register("lowStockThreshold")}
            />,
            `Show as low stock at this many units or fewer. Leave blank to use the default (${defaultLowStockThreshold}).`,
          )}
        </Section>

        <Section title="Image">
          <div className="flex flex-wrap items-center gap-3">
            <div className="flex size-20 items-center justify-center overflow-hidden rounded-lg border bg-secondary text-muted-foreground">
              {imageSrc ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={imageSrc} alt="Product" className="size-full object-cover" />
              ) : (
                <Package className="size-8" aria-hidden="true" />
              )}
            </div>
            {(product?.imageUrl || filePreview) && (
              <Controller
                control={form.control}
                name="removeImage"
                render={({ field: f }) => (
                  <label className="flex min-h-11 items-center gap-2 text-sm sm:min-h-0">
                    <Checkbox
                      checked={f.value === "on"}
                      onCheckedChange={(c) => f.onChange(c === true ? "on" : "")}
                    />
                    Remove image
                  </label>
                )}
              />
            )}
          </div>
          {field(
            "imageFile",
            "Upload an image",
            <Input
              ref={fileRef}
              id="product-imageFile"
              type="file"
              accept="image/png,image/jpeg,image/webp"
              disabled={removeImage}
              aria-invalid={!!imageError}
              onChange={(e) => {
                const file = e.target.files?.[0];
                setFilePreview(file ? URL.createObjectURL(file) : null);
                setImageError(null);
              }}
            />,
            "PNG, JPEG or WebP, up to 1 MB.",
          )}
        </Section>

        <div className="flex flex-col-reverse gap-3 sm:flex-row sm:justify-end">
          {onCancel ? (
            <Button type="button" variant="outline" onClick={onCancel}>
              Cancel
            </Button>
          ) : (
            <Button asChild variant="outline">
              <Link href={product ? `/products/${product.id}` : "/products"}>Cancel</Link>
            </Button>
          )}
          <Button type="submit" disabled={pending}>
            {pending && <LoaderCircle className="animate-spin" aria-hidden="true" />}
            {product ? "Save changes" : "Add product"}
          </Button>
        </div>
      </form>

      <Dialog
        open={created !== null}
        onOpenChange={(open) => !open && created && router.push(`/products/${created.id}`)}
      >
        <DialogContent className="sm:max-w-md" data-testid="receive-stock-prompt">
          <DialogHeader>
            <DialogTitle>Product added</DialogTitle>
            <DialogDescription>
              {created?.name} ({created?.sku}) has no stock yet. Receive initial stock now?
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button
              variant="outline"
              onClick={() => created && router.push(`/products/${created.id}`)}
            >
              Not now
            </Button>
            {canReceiveStock && created && (
              <Button asChild>
                <Link href={`/stock/in/new?productId=${encodeURIComponent(created.id)}`}>
                  <PackagePlus aria-hidden="true" />
                  Receive stock
                </Link>
              </Button>
            )}
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}

function Section({
  title,
  description,
  children,
}: {
  title: string;
  description?: string;
  children: ReactNode;
}) {
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">{title}</CardTitle>
        {description && <CardDescription>{description}</CardDescription>}
      </CardHeader>
      <CardContent className="flex flex-col gap-4">{children}</CardContent>
    </Card>
  );
}
