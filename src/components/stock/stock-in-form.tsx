"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { LoaderCircle, Plus, PlusCircle, Trash2 } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMemo, useState, useTransition } from "react";
import { Controller, useFieldArray, useForm, useWatch } from "react-hook-form";
import { toast } from "sonner";

import { FormAlert } from "@/components/auth/form-alert";
import { useCan, useAccess } from "@/components/auth/can";
import { ProductForm, type CreatedProduct } from "@/components/products/product-form";
import { useFormatters } from "@/components/settings/settings-provider";
import { ProductCombobox } from "@/components/stock/product-combobox";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { Textarea } from "@/components/ui/textarea";
import { formatDecimal, parseMoneyInput } from "@/lib/money";
import { canBackdateStockIn, findDuplicateLines, stockInTotals } from "@/lib/stock-in-rules";
import { UNIT_LABELS } from "@/lib/units";
import {
  MAX_LINE_QUANTITY,
  stockInFormSchema,
  type StockInFormData,
  type StockInFormValues,
} from "@/lib/validators/stock-in";
import { receiveStockAction } from "@/server/actions/stock-in";
import type { CategoryOption } from "@/server/queries/categories";
import type { StockInProductOption } from "@/server/queries/stock-in";

type LineValues = StockInFormValues["lines"][number];

const emptyLine = (): LineValues => ({ productId: "", quantity: "", unitCost: "" });

function lineFor(option: StockInProductOption | undefined): LineValues {
  return {
    productId: option?.id ?? "",
    quantity: "",
    unitCost: option?.costPrice !== undefined ? formatDecimal(option.costPrice) : "",
  };
}

/** Quantity and unit cost of a line when both are valid so far, for the live figures. */
function parsedLine(line: LineValues | undefined) {
  const quantity = /^\d+$/.test(line?.quantity.trim() ?? "") ? Number(line!.quantity) : null;
  const unitCost = parseMoneyInput(line?.unitCost ?? "");
  if (quantity === null || quantity < 1 || quantity > MAX_LINE_QUANTITY) return null;
  if (unitCost === null || unitCost < 0) return null;
  return { quantity, unitCost };
}

function safeTotals(lines: { quantity: number; unitCost: number }[]) {
  try {
    return stockInTotals(lines);
  } catch {
    return null; // too large to store; the server says so on save
  }
}

/**
 * Receive stock (UI spec §4.10): header fields, a line per product (search
 * or "+ New product"), live line costs and totals. The server re-checks
 * everything (server/stock/receive-stock.ts).
 */
export function StockInForm({
  products: initialProducts,
  initialProductId,
  today,
  suppliers,
  categories,
  suggestedSku,
  defaultLowStockThreshold,
}: {
  products: StockInProductOption[];
  /** ?productId=… from the product page or the "Receive initial stock now?" prompt. */
  initialProductId: string | null;
  /** "yyyy-MM-dd" in the business time zone. */
  today: string;
  suppliers: string[];
  categories: CategoryOption[];
  suggestedSku: string;
  defaultLowStockThreshold: number;
}) {
  const router = useRouter();
  const access = useAccess();
  const format = useFormatters();
  const canUpdateCost = useCan("stock.in.updateCost");
  const canCreateProduct = useCan("product.edit");
  const canBackdate = canBackdateStockIn(access);
  const [products, setProducts] = useState(initialProducts);
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  /** Line the "+ New product" sheet will fill, or null when closed. */
  const [newProductLine, setNewProductLine] = useState<number | null>(null);

  const initialProduct = products.find((p) => p.id === initialProductId);
  const form = useForm<StockInFormValues, unknown, StockInFormData>({
    resolver: zodResolver(stockInFormSchema),
    defaultValues: {
      date: today,
      supplier: "",
      note: "",
      updateCostPrice: canUpdateCost,
      lines: [initialProduct ? lineFor(initialProduct) : emptyLine()],
    },
  });
  const { fields, append, remove } = useFieldArray({ control: form.control, name: "lines" });
  const lines = useWatch({ control: form.control, name: "lines" });
  const { errors } = form.formState;
  const byId = useMemo(() => new Map(products.map((p) => [p.id, p])), [products]);

  const parsed = lines.map(parsedLine);
  const totals = safeTotals(parsed.flatMap((l) => (l ? [l] : [])));
  // Costs are compared on their own (a line may not have its quantity yet); a line whose
  // cost can't be read yet is left out until it can.
  const duplicates = findDuplicateLines(
    lines.map((l) => {
      const unitCost = parseMoneyInput(l.unitCost);
      return unitCost === null
        ? { productId: "", unitCost: 0 }
        : { productId: l.productId, unitCost };
    }),
  );
  const conflict = duplicates.find((d) => d.conflictingCost);

  function chooseProduct(index: number, productId: string) {
    form.setValue(`lines.${index}.productId`, productId, { shouldValidate: true });
    const cost = byId.get(productId)?.costPrice;
    if (!form.getValues(`lines.${index}.unitCost`).trim() && cost !== undefined) {
      form.setValue(`lines.${index}.unitCost`, formatDecimal(cost));
    }
  }

  function onProductCreated(created: CreatedProduct) {
    const option: StockInProductOption = {
      id: created.id,
      name: created.name,
      sku: created.sku,
      unit: created.unit,
      quantityInStock: 0,
      ...(created.costPrice !== null && { costPrice: created.costPrice }),
    };
    setProducts((list) =>
      [...list.filter((p) => p.id !== option.id), option].sort((a, b) =>
        a.name.localeCompare(b.name),
      ),
    );
    if (newProductLine !== null) {
      form.setValue(`lines.${newProductLine}.productId`, option.id, { shouldValidate: true });
      if (created.costPrice !== null) {
        form.setValue(`lines.${newProductLine}.unitCost`, formatDecimal(created.costPrice));
      }
    }
    setNewProductLine(null);
  }

  const submit = form.handleSubmit(() => {
    if (conflict) {
      setError(duplicateMessage(conflict.lines, byId.get(conflict.productId)?.name, true));
      return;
    }
    const values = form.getValues();
    startTransition(async () => {
      const result = await receiveStockAction(values);
      if (!result.ok) {
        setError(result.error);
        if (result.fieldErrors?.date) form.setError("date", { message: result.fieldErrors.date });
        toast.error(result.error);
        return;
      }
      setError(null);
      toast.success(`Stock-in ${result.reference} saved`);
      router.push(`/stock/in/${result.stockInId}`);
    });
  });

  const lineError = (index: number, field: keyof LineValues) =>
    errors.lines?.[index]?.[field]?.message;

  return (
    <>
      <form onSubmit={submit} noValidate className="flex flex-col gap-4">
        {error && <FormAlert>{error}</FormAlert>}

        <Card>
          <CardHeader>
            <CardTitle className="text-base">Shipment</CardTitle>
          </CardHeader>
          <CardContent className="grid gap-4 md:grid-cols-[12rem_1fr]">
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="stockin-date">Date *</Label>
              <Input
                id="stockin-date"
                type="date"
                max={today}
                min={canBackdate ? undefined : today}
                readOnly={!canBackdate}
                aria-invalid={!!errors.date}
                aria-describedby="stockin-date-hint"
                {...form.register("date")}
              />
              <p id="stockin-date-hint" className="text-xs text-muted-foreground">
                {errors.date?.message ??
                  (canBackdate ? "Today, or an earlier date from the old book." : "Today only.")}
              </p>
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="stockin-supplier">Supplier / shipment ref</Label>
              <Input
                id="stockin-supplier"
                autoComplete="off"
                list="stockin-suppliers"
                maxLength={120}
                placeholder="e.g. Guangzhou Trading — container 14"
                aria-invalid={!!errors.supplier}
                {...form.register("supplier")}
              />
              <datalist id="stockin-suppliers">
                {suppliers.map((s) => (
                  <option key={s} value={s} />
                ))}
              </datalist>
              {errors.supplier && <p className="text-sm text-danger">{errors.supplier.message}</p>}
            </div>
            <div className="flex flex-col gap-1.5 md:col-span-2">
              <Label htmlFor="stockin-note">Note</Label>
              <Textarea
                id="stockin-note"
                rows={2}
                maxLength={500}
                aria-invalid={!!errors.note}
                {...form.register("note")}
              />
              {errors.note && <p className="text-sm text-danger">{errors.note.message}</p>}
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="text-base">Products received</CardTitle>
          </CardHeader>
          <CardContent className="flex flex-col gap-3">
            <div
              className="hidden gap-3 px-1 text-xs font-medium text-muted-foreground sm:grid sm:grid-cols-[1fr_6rem_8rem_8rem_2.25rem]"
              aria-hidden="true"
            >
              <span>Product</span>
              <span>Quantity</span>
              <span>Unit cost</span>
              <span className="text-right">Line cost</span>
              <span />
            </div>
            <ol className="flex flex-col gap-3">
              {fields.map((field, index) => {
                const product = byId.get(lines[index]?.productId ?? "");
                const line = parsed[index];
                const productError = lineError(index, "productId");
                const quantityError = lineError(index, "quantity");
                const costError = lineError(index, "unitCost");
                const duplicate = duplicates.find((d) => d.lines.includes(index));
                const label = `line ${index + 1}`;
                return (
                  <li
                    key={field.id}
                    data-testid="stockin-line"
                    className="grid grid-cols-2 gap-x-3 gap-y-2 rounded-lg border p-3 sm:grid-cols-[1fr_6rem_8rem_8rem_2.25rem] sm:items-start sm:border-0 sm:p-0"
                  >
                    <div className="col-span-2 flex flex-col gap-1 sm:col-span-1">
                      <Label htmlFor={`line-${index}-product`} className="sm:sr-only">
                        Product
                      </Label>
                      <Controller
                        control={form.control}
                        name={`lines.${index}.productId`}
                        render={({ field: f }) => (
                          <ProductCombobox
                            id={`line-${index}-product`}
                            label={`Product, ${label}`}
                            options={products}
                            value={f.value}
                            onChange={(id) => chooseProduct(index, id)}
                            invalid={!!productError}
                            describedBy={productError ? `line-${index}-product-error` : undefined}
                          />
                        )}
                      />
                      {productError && (
                        <p id={`line-${index}-product-error`} className="text-sm text-danger">
                          {productError}
                        </p>
                      )}
                      {product && (
                        <p className="text-xs text-muted-foreground">
                          {product.quantityInStock} in stock · {UNIT_LABELS[product.unit]}
                        </p>
                      )}
                      {duplicate && duplicate.lines[0] !== index && (
                        <p
                          className={
                            duplicate.conflictingCost
                              ? "text-sm text-danger"
                              : "text-xs text-warning-text"
                          }
                          data-testid="duplicate-line"
                        >
                          {duplicateMessage(
                            duplicate.lines,
                            product?.name,
                            duplicate.conflictingCost,
                          )}
                        </p>
                      )}
                    </div>
                    <div className="flex flex-col gap-1">
                      <Label htmlFor={`line-${index}-quantity`} className="sm:sr-only">
                        Quantity
                      </Label>
                      <Input
                        id={`line-${index}-quantity`}
                        inputMode="numeric"
                        autoComplete="off"
                        aria-label={`Quantity, ${label}`}
                        aria-invalid={!!quantityError}
                        {...form.register(`lines.${index}.quantity`)}
                      />
                      {quantityError && <p className="text-sm text-danger">{quantityError}</p>}
                    </div>
                    <div className="flex flex-col gap-1">
                      <Label htmlFor={`line-${index}-unitCost`} className="sm:sr-only">
                        Unit cost
                      </Label>
                      <Input
                        id={`line-${index}-unitCost`}
                        inputMode="decimal"
                        autoComplete="off"
                        aria-label={`Unit cost, ${label}`}
                        aria-invalid={!!costError}
                        {...form.register(`lines.${index}.unitCost`)}
                      />
                      {costError && <p className="text-sm text-danger">{costError}</p>}
                    </div>
                    <p className="flex min-h-11 items-center gap-2 text-sm sm:min-h-9 sm:justify-end">
                      <span className="whitespace-nowrap text-muted-foreground sm:hidden">
                        Line cost
                      </span>
                      <span className="font-medium tabular-nums" data-testid="line-cost">
                        {line ? format.money(line.quantity * line.unitCost) : "—"}
                      </span>
                    </p>
                    <div className="flex justify-end">
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        className="size-11 sm:size-9"
                        aria-label={`Remove ${label}`}
                        disabled={fields.length === 1}
                        onClick={() => remove(index)}
                      >
                        <Trash2 aria-hidden="true" />
                      </Button>
                    </div>
                  </li>
                );
              })}
            </ol>
            {errors.lines?.root?.message && (
              <p className="text-sm text-danger">{errors.lines.root.message}</p>
            )}
            <div className="flex flex-col gap-2 sm:flex-row">
              <Button type="button" variant="outline" onClick={() => append(emptyLine())}>
                <Plus aria-hidden="true" />
                Add line
              </Button>
              {canCreateProduct && (
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => {
                    const empty = lines.findIndex((l) => !l.productId);
                    if (empty === -1) append(emptyLine());
                    setNewProductLine(empty === -1 ? lines.length : empty);
                  }}
                >
                  <PlusCircle aria-hidden="true" />
                  New product
                </Button>
              )}
            </div>
          </CardContent>
        </Card>

        {canUpdateCost && (
          <Controller
            control={form.control}
            name="updateCostPrice"
            render={({ field: f }) => (
              <label className="flex min-h-11 items-start gap-3 rounded-lg border bg-card px-4 py-3 text-sm">
                <Checkbox
                  className="mt-0.5"
                  checked={f.value}
                  onCheckedChange={(c) => f.onChange(c === true)}
                />
                <span>
                  <span className="font-medium">Update product cost price to this cost</span>
                  <span className="block text-muted-foreground">
                    Each product&apos;s cost price becomes its unit cost here, recorded in price
                    history.
                  </span>
                </span>
              </label>
            )}
          />
        )}

        <Card className="py-3">
          <CardContent className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <dl className="flex gap-6 text-sm">
              <div>
                <dt className="text-muted-foreground">Total units</dt>
                <dd className="text-lg font-semibold tabular-nums" data-testid="total-units">
                  {totals ? totals.totalUnits.toLocaleString("en-GB") : "—"}
                </dd>
              </div>
              <div>
                <dt className="text-muted-foreground">Total cost</dt>
                <dd className="text-lg font-semibold tabular-nums" data-testid="total-cost">
                  {totals ? format.money(totals.totalCost) : "—"}
                </dd>
              </div>
            </dl>
            <div className="flex flex-col-reverse gap-2 sm:flex-row">
              <Button asChild variant="outline">
                <Link href="/stock/in">Cancel</Link>
              </Button>
              <Button type="submit" disabled={pending || !!conflict}>
                {pending && <LoaderCircle className="animate-spin" aria-hidden="true" />}
                Save stock-in
              </Button>
            </div>
          </CardContent>
        </Card>
      </form>

      <Sheet open={newProductLine !== null} onOpenChange={(o) => !o && setNewProductLine(null)}>
        <SheetContent
          side="right"
          className="w-full overflow-y-auto data-[side=right]:w-full data-[side=right]:sm:max-w-xl"
          data-testid="new-product-sheet"
        >
          <SheetHeader>
            <SheetTitle>New product</SheetTitle>
            <SheetDescription>
              It&apos;s added to the catalogue now and filled into line {(newProductLine ?? 0) + 1}.
            </SheetDescription>
          </SheetHeader>
          <div className="px-4 pb-4">
            {newProductLine !== null && (
              <ProductForm
                mode="create"
                product={null}
                categories={categories}
                suggestedSku={suggestedSku}
                defaultLowStockThreshold={defaultLowStockThreshold}
                onCreated={onProductCreated}
                onCancel={() => setNewProductLine(null)}
              />
            )}
          </div>
        </SheetContent>
      </Sheet>
    </>
  );
}

function duplicateMessage(positions: number[], name: string | undefined, conflicting: boolean) {
  const which = positions.map((i) => i + 1).join(" and ");
  const what = name ? `"${name}"` : "This product";
  return conflicting
    ? `${what} is on lines ${which} with different unit costs. Use one line per product.`
    : `${what} is also on line ${positions[0]! + 1}. The lines will be merged on save.`;
}
