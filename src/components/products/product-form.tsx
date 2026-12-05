"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { LoaderCircle, Package } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState, useTransition, type ReactNode } from "react";
import { Controller, useForm } from "react-hook-form";
import { toast } from "sonner";

import { useCan, useAccess } from "@/components/auth/can";
import { FormAlert } from "@/components/auth/form-alert";
import { useFormatters } from "@/components/settings/settings-provider";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { ReadOnlyValue } from "@/components/ui/read-only-value";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { formatDecimal } from "@/lib/money";
import { isEditable, productPriceRules, type ProductFormMode } from "@/lib/product-rules";
import { UNIT_LABELS, UNITS } from "@/lib/units";
import {
  withPriceRules,
  type ProductFormData,
  type ProductFormValues,
} from "@/lib/validators/product-form";
import { createProductAction, updateProductAction } from "@/server/actions/products";
import { registerFromRequestAction } from "@/server/actions/requests";
import type { CategoryOption } from "@/server/queries/categories";
import type { ProductDetail } from "@/server/queries/products";

const NO_CATEGORY = "__none";
type FieldName = keyof ProductFormValues;
const FIELD_NAMES = new Set<string>(Object.keys(initialValues(null, "")));

const READ_ONLY_HINT = {
  sellingPrice: "You can't change the selling price.",
  costPrice: "Only the owner can change the cost price.",
} as const;

function initialValues(
  product: ProductDetail | null,
  suggestedSku: string,
  initialName = "",
): ProductFormValues {
  return {
    name: product?.name ?? initialName,
    sku: product?.sku ?? suggestedSku,
    suggestedSku: product ? "" : suggestedSku,
    categoryId: product?.categoryId ?? "",
    unit: product?.unit ?? "PIECE",
    sellingPrice: product ? formatDecimal(product.sellingPrice) : "",
    costPrice: product?.costPrice !== undefined ? formatDecimal(product.costPrice) : "",
    lowStockThreshold: product?.ownLowStockThreshold?.toString() ?? "",
    startingQuantity: "",
    description: product?.description ?? "",
    removeImage: "",
  };
}

/**
 * Product form (UI spec §4.9). Price fields follow lib/product-rules.ts for
 * the signed-in role — the server applies the same rules again. Creating a
 * product can include its starting quantity (stock.in); after that, stock
 * changes only through sales and Restock.
 */
export function ProductForm({
  mode,
  product,
  categories,
  suggestedSku,
  defaultLowStockThreshold,
  initialName,
  fromRequest,
}: {
  mode: ProductFormMode;
  /** The product being edited (null when creating). */
  product: ProductDetail | null;
  /** Active categories, plus the product's own category if it was archived. */
  categories: CategoryOption[];
  suggestedSku: string;
  defaultLowStockThreshold: number;
  /** Pre-filled name (registering a requested item). */
  initialName?: string;
  /**
   * Registering an item customers asked for (Requests page): saved with
   * registerFromRequestAction, which also marks those requests "Now in stock".
   */
  fromRequest?: { requestIds: string[]; onDone: () => void; onCancel: () => void };
}) {
  const router = useRouter();
  const access = useAccess();
  const canReceiveStock = useCan("stock.in");
  const rules = useMemo(() => productPriceRules(access, mode), [access, mode]);
  const format = useFormatters();
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [filePreview, setFilePreview] = useState<string | null>(null);
  const [imageError, setImageError] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  const form = useForm<ProductFormValues, unknown, ProductFormData>({
    resolver: zodResolver(withPriceRules(rules)),
    defaultValues: initialValues(product, suggestedSku, initialName),
  });
  const { errors } = form.formState;
  const removeImage = form.watch("removeImage") === "on";

  // Free the object URL of a previewed file.
  useEffect(() => () => void (filePreview && URL.revokeObjectURL(filePreview)), [filePreview]);

  const submit = form.handleSubmit(() => {
    const raw = form.getValues();
    const formData = new FormData();
    for (const [key, value] of Object.entries(raw)) formData.set(key, value ?? "");
    // Read-only and hidden prices are never sent; the server keeps the stored ones.
    if (!isEditable(rules.sellingPrice)) formData.set("sellingPrice", "");
    if (!isEditable(rules.costPrice)) formData.set("costPrice", "");
    if (product) formData.set("productId", product.id);
    const file = fileRef.current?.files?.[0];
    if (file && !removeImage) formData.set("imageFile", file);
    for (const id of fromRequest?.requestIds ?? []) formData.append("requestIds", id);

    startTransition(async () => {
      const result = product
        ? await updateProductAction(formData)
        : fromRequest
          ? await registerFromRequestAction(formData)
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
      if (fromRequest) {
        toast.success(`${"name" in result ? result.name : "Product"} added — marked now in stock`);
        fromRequest.onDone();
        router.refresh();
        return;
      }
      toast.success("sku" in result ? `${result.name} added` : "Product saved");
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
    if (!isEditable(rule)) {
      // Plain text, not a locked input box: no cursor, no focus, skipped by Tab.
      const stored = product?.[name];
      return (
        <ReadOnlyValue
          label={label}
          value={stored === undefined ? "—" : format.money(stored)}
          hint={rule === "readOnly" ? READ_ONLY_HINT[name] : undefined}
          locked
          testId={`product-${name}`}
        />
      );
    }
    const hint =
      name === "costPrice" ? "What one unit costs you." : "Price per unit, e.g. 1250 or 1,250.50";
    return field(
      name,
      rule === "required" ? `${label} *` : label,
      <Input
        id={`product-${name}`}
        inputMode="decimal"
        autoComplete="off"
        aria-invalid={!!errors[name]}
        aria-describedby={describedBy(name, true)}
        {...form.register(name)}
      />,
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
              ? "Enter how many you have now. Later deliveries are added with Restock."
              : "Stock changes only through sales and Restock (on the Stock page)."
          }
        >
          <div className="grid gap-4 md:grid-cols-2">
            {priceInput("sellingPrice", "Selling price")}
            {priceInput("costPrice", "Cost price")}
          </div>
          {mode === "create" &&
            canReceiveStock &&
            field(
              "startingQuantity",
              fromRequest ? "Quantity arriving *" : "Starting quantity",
              <Input
                id="product-startingQuantity"
                inputMode="numeric"
                autoComplete="off"
                placeholder="0"
                className="md:max-w-40"
                aria-invalid={!!errors.startingQuantity}
                aria-describedby={describedBy("startingQuantity", true)}
                {...form.register("startingQuantity")}
              />,
              fromRequest
                ? "How many arrived (at least 1)."
                : "How many are in the shop now. Leave blank for 0.",
            )}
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
          {fromRequest ? (
            <Button type="button" variant="outline" onClick={fromRequest.onCancel}>
              Back
            </Button>
          ) : (
            <Button asChild variant="outline">
              <Link href={product ? `/products/${product.id}` : "/products"}>Cancel</Link>
            </Button>
          )}
          <Button type="submit" disabled={pending}>
            {pending && <LoaderCircle className="animate-spin" aria-hidden="true" />}
            {product ? "Save changes" : fromRequest ? "Register and mark in stock" : "Add product"}
          </Button>
        </div>
      </form>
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
