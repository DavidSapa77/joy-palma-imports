"use client";

import {
  CheckCircle2,
  ChevronDown,
  LoaderCircle,
  MessageSquarePlus,
  Minus,
  Plus,
  ShoppingCart,
  X,
} from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  useEffect,
  useMemo,
  useRef,
  useState,
  useTransition,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import { toast } from "sonner";

import { FormAlert } from "@/components/auth/form-alert";
import { useCan, useAccess } from "@/components/auth/can";
import { LogRequestDialog } from "@/components/requests/log-request-dialog";
import { ProductSearch } from "@/components/sales/product-search";
import { useFormatters, useSettings } from "@/components/settings/settings-provider";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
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
import { ADD_TO_SALE_EVENT } from "@/lib/global-search";
import { BUSINESS_CURRENCY, parseMoneyInput } from "@/lib/money";
import {
  businessDateTimeLocal,
  checkDiscount,
  discountFromPercent,
  PAYMENT_METHOD_LABELS,
  resolveSoldAt,
  SALE_PAYMENT_METHODS,
  type DiscountMode,
  type SalePaymentMethod,
} from "@/lib/sale-rules";
import { cn } from "@/lib/utils";
import type { CreateSaleValues } from "@/lib/validators/sale";
import { createSaleAction } from "@/server/actions/sales";
import type { SaleProductOption } from "@/server/queries/new-sale";
import type { RequestProductOption } from "@/server/queries/requests";

type CartLine = { productId: string; quantity: string };
type Recorded = { saleId: string; receiptNumber: string; total: number };

/** The clock shown as "Now · 30 Nov 2026 09:14", ticking while the screen is open. */
function useNow(serverNow: string): Date {
  const [now, setNow] = useState(() => new Date(serverNow));
  useEffect(() => {
    const tick = () => setNow(new Date());
    const first = setTimeout(tick, 0);
    const timer = setInterval(tick, 15_000);
    return () => {
      clearTimeout(first);
      clearInterval(timer);
    };
  }, []);
  return now;
}

const isTypingTarget = (target: EventTarget | null) =>
  target instanceof HTMLElement &&
  (target.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName));

/**
 * New Sale (UI spec §4.4) — the screen a sale should take ≤ 30 seconds on.
 * Prices shown here are for the cashier; the server re-reads every price and
 * cost and re-checks stock, discount and date rules (server/sales/create-sale.ts).
 */
export function NewSaleForm({
  products,
  quickAddIds,
  serverNow,
  requestProducts,
  initialProductId,
  requestsPanel,
}: {
  products: SaleProductOption[];
  quickAddIds: string[];
  serverNow: string;
  /** Products for the "Log request" dialog (any status). */
  requestProducts: RequestProductOption[];
  /** ?add=<id> ("Add to sale" from a request elsewhere): starts the cart with it if in stock. */
  initialProductId?: string;
  /** "My requests today", rendered on the server. */
  requestsPanel?: ReactNode;
}) {
  const router = useRouter();
  const access = useAccess();
  const format = useFormatters();
  const { timeZone } = useSettings();
  const canDiscount = useCan("sale.discount");
  const canBackdate = useCan("sale.backdate");
  const now = useNow(serverNow);

  const byId = useMemo(() => new Map(products.map((p) => [p.id, p])), [products]);
  const quickAdd = quickAddIds.flatMap((id) => byId.get(id) ?? []);

  const canLogRequest = useCan("request.create");
  const [cart, setCart] = useState<CartLine[]>(() => {
    const first = initialProductId ? byId.get(initialProductId) : undefined;
    return first && first.quantityInStock > 0 ? [{ productId: first.id, quantity: "1" }] : [];
  });
  const [lineErrors, setLineErrors] = useState<Record<string, string>>({});
  const [paymentMethod, setPaymentMethod] = useState<SalePaymentMethod>("CASH");
  const [discountMode, setDiscountMode] = useState<DiscountMode>("amount");
  const [discountText, setDiscountText] = useState("");
  const [backdating, setBackdating] = useState(false);
  const [soldAtText, setSoldAtText] = useState("");
  const [customerOpen, setCustomerOpen] = useState(false);
  const [customerName, setCustomerName] = useState("");
  const [customerPhone, setCustomerPhone] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [recorded, setRecorded] = useState<Recorded | null>(null);
  const [requestOpen, setRequestOpen] = useState(false);
  const [pending, startTransition] = useTransition();
  const submitting = useRef(false);
  const searchRef = useRef<HTMLInputElement>(null);

  // ---- Live figures -------------------------------------------------------
  const lines = cart.map((line) => {
    const product = byId.get(line.productId);
    const available = product?.quantityInStock ?? 0;
    const quantity = /^\d+$/.test(line.quantity) ? Number(line.quantity) : 0;
    const valid = !!product && quantity >= 1 && quantity <= available;
    return {
      ...line,
      product,
      available,
      quantity,
      valid,
      lineTotal: product && quantity > 0 ? product.sellingPrice * quantity : 0,
    };
  });
  const subtotal = lines.reduce((sum, l) => sum + l.lineTotal, 0);

  let discount = 0;
  let discountError: string | null = null;
  if (canDiscount && discountText.trim()) {
    const value = parseMoneyInput(discountText);
    if (value === null) {
      discountError =
        discountMode === "amount" ? "Enter an amount like 5 or 5.50" : "Enter a percentage";
    } else if (discountMode === "percent") {
      if (value > 10_000) discountError = "Use a percentage from 0 to 100";
      else discount = discountFromPercent(subtotal, value);
    } else {
      discount = value;
    }
    if (!discountError) {
      const check = checkDiscount(access, discount, subtotal);
      if (!check.ok) discountError = check.message;
    }
  }
  const total = Math.max(0, subtotal - discount);

  const soldAtCheck =
    backdating && soldAtText ? resolveSoldAt(access, soldAtText, { now, timeZone }) : null;
  const soldAtError = soldAtCheck && !soldAtCheck.ok ? soldAtCheck.message : null;

  const canComplete =
    lines.length > 0 && lines.every((l) => l.valid) && !discountError && !soldAtError;

  // ---- Cart actions -------------------------------------------------------
  function clearLineError(productId: string) {
    setLineErrors((errors) => {
      if (!(productId in errors)) return errors;
      const next = { ...errors };
      delete next[productId];
      return next;
    });
  }

  function addProduct(productId: string) {
    const product = byId.get(productId);
    if (!product || product.quantityInStock <= 0) return;
    setCart((current) => {
      const existing = current.find((l) => l.productId === productId);
      if (!existing) return [...current, { productId, quantity: "1" }];
      const next = Math.min((Number(existing.quantity) || 0) + 1, product.quantityInStock);
      return current.map((l) => (l === existing ? { ...l, quantity: String(next) } : l));
    });
    clearLineError(productId);
  }

  function setQuantity(productId: string, text: string) {
    const digits = text.replace(/\D/g, "").slice(0, 7);
    const available = byId.get(productId)?.quantityInStock ?? 0;
    // Typing more than is in stock caps the quantity ("Only N available").
    const capped = digits && Number(digits) > available ? String(available) : digits;
    setCart((current) =>
      current.map((l) => (l.productId === productId ? { ...l, quantity: capped } : l)),
    );
    clearLineError(productId);
  }

  function step(productId: string, by: 1 | -1) {
    const line = lines.find((l) => l.productId === productId);
    if (!line) return;
    const next = Math.min(Math.max(line.quantity + by, 1), Math.max(line.available, 1));
    setQuantity(productId, String(next));
  }

  function removeLine(productId: string) {
    setCart((current) => current.filter((l) => l.productId !== productId));
    clearLineError(productId);
    searchRef.current?.focus();
  }

  function resetSale() {
    setCart([]);
    setLineErrors({});
    setPaymentMethod("CASH");
    setDiscountText("");
    setDiscountMode("amount");
    setBackdating(false);
    setSoldAtText("");
    setCustomerOpen(false);
    setCustomerName("");
    setCustomerPhone("");
    setError(null);
  }

  // ---- Complete -----------------------------------------------------------
  function complete() {
    if (!canComplete || submitting.current) return;
    submitting.current = true;
    const values: CreateSaleValues = {
      lines: lines.map((l) => ({ productId: l.productId, quantity: l.quantity })),
      discount: canDiscount ? discount : 0,
      paymentMethod,
      customerName: customerName.trim() || null,
      customerPhone: customerPhone.trim() || null,
      soldAt: backdating && soldAtText ? soldAtText : null,
    };
    startTransition(async () => {
      try {
        const result = await createSaleAction(values);
        if (!result.ok) {
          setError(result.error);
          setLineErrors(
            Object.fromEntries((result.lineErrors ?? []).map((e) => [e.productId, e.message])),
          );
          // Stock changed meanwhile: reload the figures, keep the cart.
          if (result.lineErrors?.length) router.refresh();
          toast.error(result.error);
          return;
        }
        resetSale();
        setRecorded({
          saleId: result.saleId,
          receiptNumber: result.receiptNumber,
          total: result.total,
        });
        router.refresh();
      } catch {
        const message = "The sale could not be saved. Check your connection and try again.";
        setError(message);
        toast.error(message);
      } finally {
        submitting.current = false;
      }
    });
  }

  // Keyboard: "/" focuses the search, Ctrl+Enter completes the sale.
  const completeRef = useRef(complete);
  const addProductRef = useRef(addProduct);
  useEffect(() => {
    completeRef.current = complete;
    addProductRef.current = addProduct;
  });
  // "Add to sale" from the top-bar search while this screen is open.
  useEffect(() => {
    function onAdd(event: Event) {
      const productId = (event as CustomEvent<unknown>).detail;
      if (typeof productId === "string") addProductRef.current(productId);
    }
    window.addEventListener(ADD_TO_SALE_EVENT, onAdd);
    return () => window.removeEventListener(ADD_TO_SALE_EVENT, onAdd);
  }, []);
  useEffect(() => {
    function onKeyDown(event: globalThis.KeyboardEvent) {
      if (event.key === "/" && !event.ctrlKey && !event.metaKey && !isTypingTarget(event.target)) {
        event.preventDefault();
        searchRef.current?.focus();
      } else if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) {
        event.preventDefault();
        completeRef.current();
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  function onQuantityKeyDown(event: KeyboardEvent<HTMLInputElement>, productId: string) {
    if (event.key === "+" || event.key === "=") {
      event.preventDefault();
      step(productId, 1);
    } else if (event.key === "-") {
      event.preventDefault();
      step(productId, -1);
    }
  }

  const completeButton = (className?: string) => (
    <Button
      type="button"
      size="lg"
      onClick={complete}
      disabled={!canComplete || pending}
      aria-keyshortcuts="Control+Enter"
      className={cn("h-12 px-5 text-base font-semibold sm:h-12", className)}
    >
      {pending && <LoaderCircle className="animate-spin motion-reduce:animate-none" aria-hidden />}
      {pending ? "Saving…" : "Complete sale"}
    </Button>
  );

  return (
    <div className="flex flex-col gap-4">
      <h2 className="sr-only">Record a sale</h2>
      {error && <FormAlert>{error}</FormAlert>}

      <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_22rem]">
        {/* ---- Left: date, search, cart ---- */}
        <div className="flex min-w-0 flex-col gap-4">
          <Card>
            <CardContent className="flex flex-col gap-3">
              <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-sm">
                {backdating ? (
                  <div className="flex w-full flex-col gap-1.5">
                    <Label htmlFor="sale-sold-at">Date and time of the sale</Label>
                    <div className="flex flex-wrap items-center gap-2">
                      <Input
                        id="sale-sold-at"
                        type="datetime-local"
                        value={soldAtText}
                        max={businessDateTimeLocal(now, timeZone)}
                        onChange={(e) => setSoldAtText(e.target.value)}
                        aria-invalid={!!soldAtError}
                        aria-describedby="sale-sold-at-hint"
                        className="w-auto min-w-0 flex-1 sm:max-w-64"
                      />
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        onClick={() => {
                          setBackdating(false);
                          setSoldAtText("");
                        }}
                      >
                        Use now
                      </Button>
                    </div>
                    <p
                      id="sale-sold-at-hint"
                      className={cn(
                        "text-xs",
                        soldAtError ? "text-danger" : "text-muted-foreground",
                      )}
                    >
                      {soldAtError ?? "For sales copied from the old book. Not in the future."}
                    </p>
                  </div>
                ) : (
                  <>
                    <p data-testid="sale-date" className="text-muted-foreground tabular-nums">
                      <span className="font-medium text-foreground">Now</span> · {format.date(now)}{" "}
                      {format.time(now)}
                    </p>
                    {canBackdate && (
                      <Button
                        type="button"
                        variant="link"
                        size="sm"
                        className="h-11 px-0 sm:h-7"
                        onClick={() => {
                          setBackdating(true);
                          setSoldAtText(businessDateTimeLocal(now, timeZone));
                        }}
                      >
                        Change
                      </Button>
                    )}
                  </>
                )}
              </div>

              <ProductSearch ref={searchRef} products={products} onPick={addProduct} />

              {quickAdd.length > 0 && (
                <div className="flex flex-col gap-1.5">
                  <p className="text-xs font-medium text-muted-foreground">Quick add</p>
                  <ul className="flex flex-wrap gap-2" aria-label="Quick add">
                    {quickAdd.map((p) => (
                      <li key={p.id}>
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          disabled={p.quantityInStock <= 0}
                          onClick={() => addProduct(p.id)}
                          className="max-w-56 rounded-full"
                          title={`${p.name} · ${format.money(p.sellingPrice)}`}
                        >
                          <Plus aria-hidden="true" />
                          <span className="truncate">{p.name}</span>
                        </Button>
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              {canLogRequest && (
                <Button
                  type="button"
                  variant="link"
                  size="sm"
                  className="h-11 self-start px-0 text-muted-foreground sm:h-7"
                  onClick={() => setRequestOpen(true)}
                >
                  <MessageSquarePlus aria-hidden="true" />
                  Customer asked for something we don&apos;t have?
                </Button>
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="text-base">
                Cart{" "}
                {lines.length > 0 && (
                  <span className="font-normal text-muted-foreground">
                    ({lines.length} {lines.length === 1 ? "product" : "products"})
                  </span>
                )}
              </CardTitle>
            </CardHeader>
            <CardContent>
              {lines.length === 0 ? (
                <div className="flex flex-col items-center gap-2 py-6 text-center text-sm text-muted-foreground">
                  <ShoppingCart className="size-6" aria-hidden="true" />
                  Search for a product or tap a quick-add item to start the sale.
                </div>
              ) : (
                <ul className="flex flex-col gap-2" aria-label="Cart">
                  {lines.map((line) => {
                    const name = line.product?.name ?? "Unknown product";
                    const serverError = lineErrors[line.productId];
                    const atCap = line.quantity >= line.available;
                    const over = line.quantity > line.available;
                    return (
                      <li
                        key={line.productId}
                        data-testid="cart-line"
                        data-product-id={line.productId}
                        data-error={serverError || over ? "true" : undefined}
                        // Phones: name + line total on the first row, stepper + ✕ on
                        // the second. From 640px: name · stepper · line total · ✕.
                        className={cn(
                          "grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-2 rounded-lg border p-3 sm:grid-cols-[minmax(0,1fr)_auto_6rem_auto]",
                          (serverError || over) && "border-danger bg-danger/5",
                        )}
                      >
                        <div className="col-start-1 row-start-1 min-w-0">
                          <p className="truncate font-medium">{name}</p>
                          <p className="text-xs text-muted-foreground tabular-nums">
                            {format.money(line.product?.sellingPrice ?? 0)} × {line.quantity || 0} ={" "}
                            {format.money(line.lineTotal)}
                          </p>
                        </div>
                        <div className="col-start-1 row-start-2 flex items-center gap-1 sm:col-start-2 sm:row-start-1">
                          <Button
                            type="button"
                            variant="outline"
                            size="icon"
                            aria-label={`Decrease quantity of ${name}`}
                            disabled={line.quantity <= 1}
                            onClick={() => step(line.productId, -1)}
                          >
                            <Minus aria-hidden="true" />
                          </Button>
                          <Input
                            inputMode="numeric"
                            pattern="[0-9]*"
                            aria-label={`Quantity of ${name}`}
                            aria-invalid={!line.valid}
                            value={line.quantity}
                            onChange={(e) => setQuantity(line.productId, e.target.value)}
                            onBlur={() => {
                              if (line.quantity < 1 && line.available > 0) {
                                setQuantity(line.productId, "1");
                              }
                            }}
                            onKeyDown={(e) => onQuantityKeyDown(e, line.productId)}
                            className="h-11 w-16 text-center tabular-nums sm:h-8"
                          />
                          <Button
                            type="button"
                            variant="outline"
                            size="icon"
                            aria-label={`Increase quantity of ${name}`}
                            disabled={atCap}
                            onClick={() => step(line.productId, 1)}
                          >
                            <Plus aria-hidden="true" />
                          </Button>
                        </div>
                        <p
                          className="col-start-2 row-start-1 text-right font-semibold tabular-nums sm:col-start-3"
                          data-testid="line-total"
                        >
                          {format.money(line.lineTotal)}
                        </p>
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon"
                          aria-label={`Remove ${name}`}
                          onClick={() => removeLine(line.productId)}
                          className="col-start-2 row-start-2 justify-self-end sm:col-start-4 sm:row-start-1"
                        >
                          <X aria-hidden="true" />
                        </Button>
                        {(serverError || atCap) && (
                          <p
                            className={cn(
                              "col-span-full text-xs",
                              serverError || over ? "text-danger" : "text-warning-text",
                            )}
                            role={serverError ? "alert" : undefined}
                            data-testid="line-message"
                          >
                            {serverError ??
                              (line.available === 0
                                ? "Out of stock now"
                                : `Only ${line.available} available`)}
                          </p>
                        )}
                      </li>
                    );
                  })}
                </ul>
              )}
            </CardContent>
          </Card>
          {requestsPanel}
        </div>

        {/* ---- Right: summary & payment ---- */}
        <Card className="lg:sticky lg:top-20">
          <CardHeader>
            <CardTitle className="text-base">Summary</CardTitle>
          </CardHeader>
          <CardContent className="flex flex-col gap-4">
            <dl className="flex flex-col gap-2 text-sm">
              <div className="flex justify-between gap-3">
                <dt className="text-muted-foreground">Subtotal</dt>
                <dd className="tabular-nums" data-testid="sale-subtotal">
                  {format.money(subtotal)}
                </dd>
              </div>
              {canDiscount && (
                <div className="flex flex-col gap-1.5">
                  <div className="flex items-center justify-between gap-3">
                    <dt>
                      <Label htmlFor="sale-discount">Discount</Label>
                    </dt>
                    <dd className="text-muted-foreground tabular-nums">
                      {discount > 0 ? `−${format.money(discount)}` : format.money(0)}
                    </dd>
                  </div>
                  <div className="flex gap-2">
                    <div
                      role="radiogroup"
                      aria-label="Discount type"
                      className="flex shrink-0 rounded-md border p-0.5"
                    >
                      {(["amount", "percent"] as const).map((mode) => (
                        <button
                          key={mode}
                          type="button"
                          role="radio"
                          aria-checked={discountMode === mode}
                          aria-label={mode === "amount" ? "Amount" : "Percent"}
                          onClick={() => setDiscountMode(mode)}
                          className={cn(
                            "min-h-11 min-w-11 rounded-sm px-2 text-sm font-medium sm:min-h-7 sm:min-w-10",
                            discountMode === mode
                              ? "bg-primary text-primary-foreground"
                              : "text-muted-foreground hover:bg-muted",
                          )}
                        >
                          {mode === "amount" ? BUSINESS_CURRENCY.symbol : "%"}
                        </button>
                      ))}
                    </div>
                    <Input
                      id="sale-discount"
                      inputMode="decimal"
                      autoComplete="off"
                      placeholder={discountMode === "amount" ? "0.00" : "0"}
                      value={discountText}
                      onChange={(e) => setDiscountText(e.target.value)}
                      aria-invalid={!!discountError}
                      aria-describedby={discountError ? "sale-discount-error" : undefined}
                      className="h-11 tabular-nums sm:h-8"
                    />
                  </div>
                  {discountError && (
                    <p id="sale-discount-error" className="text-xs text-danger">
                      {discountError}
                    </p>
                  )}
                </div>
              )}
              <div className="flex items-baseline justify-between gap-3 border-t pt-3">
                <dt className="text-base font-semibold">Total</dt>
                <dd className="text-3xl font-bold tabular-nums" data-testid="sale-total">
                  {format.money(total)}
                </dd>
              </div>
            </dl>

            <div className="flex flex-col gap-1.5">
              <p id="sale-payment-label" className="text-sm font-medium">
                Payment method
              </p>
              <div
                role="radiogroup"
                aria-labelledby="sale-payment-label"
                className="grid grid-cols-2 gap-2"
              >
                {SALE_PAYMENT_METHODS.map((method) => (
                  <button
                    key={method}
                    type="button"
                    role="radio"
                    aria-checked={paymentMethod === method}
                    onClick={() => setPaymentMethod(method)}
                    className={cn(
                      // Two big buttons (client decision: Cash and MoMo only).
                      "min-h-14 rounded-lg border-2 px-3 text-base font-semibold outline-none focus-visible:ring-3 focus-visible:ring-ring/50",
                      paymentMethod === method
                        ? "border-primary bg-primary text-primary-foreground"
                        : "border-border bg-background text-foreground hover:bg-muted",
                    )}
                  >
                    {PAYMENT_METHOD_LABELS[method]}
                  </button>
                ))}
              </div>
            </div>

            <div className="flex flex-col gap-2">
              <Button
                type="button"
                variant="ghost"
                size="sm"
                aria-expanded={customerOpen}
                aria-controls="sale-customer"
                onClick={() => setCustomerOpen((open) => !open)}
                className="justify-between px-0"
              >
                Customer (optional)
                <ChevronDown
                  className={cn("transition-transform", customerOpen && "rotate-180")}
                  aria-hidden="true"
                />
              </Button>
              {customerOpen && (
                <div id="sale-customer" className="grid gap-3">
                  <div className="flex flex-col gap-1.5">
                    <Label htmlFor="sale-customer-name">Customer name</Label>
                    <Input
                      id="sale-customer-name"
                      autoComplete="off"
                      maxLength={100}
                      value={customerName}
                      onChange={(e) => setCustomerName(e.target.value)}
                    />
                  </div>
                  <div className="flex flex-col gap-1.5">
                    <Label htmlFor="sale-customer-phone">Customer phone</Label>
                    <Input
                      id="sale-customer-phone"
                      type="tel"
                      autoComplete="off"
                      maxLength={30}
                      value={customerPhone}
                      onChange={(e) => setCustomerPhone(e.target.value)}
                    />
                  </div>
                </div>
              )}
            </div>

            {completeButton("hidden w-full lg:inline-flex")}
            <p className="hidden text-center text-xs text-muted-foreground lg:block">
              <kbd className="font-mono">/</kbd> search · <kbd className="font-mono">Enter</kbd> add
              · <kbd className="font-mono">Ctrl+Enter</kbd> complete
            </p>
          </CardContent>
        </Card>
      </div>

      {/* Room for the sticky bar on phones and tablets. */}
      <div className="h-24 lg:hidden" aria-hidden="true" />

      {/* ---- Phones and tablets: sticky total + Complete sale above the bottom nav ---- */}
      <div
        data-testid="sale-sticky-bar"
        className="fixed inset-x-0 bottom-[calc(3.5rem+env(safe-area-inset-bottom))] z-30 border-t bg-background/95 px-4 pt-2 pb-8 backdrop-blur lg:hidden"
      >
        <div className="mx-auto flex max-w-lg items-center justify-between gap-3">
          <div className="min-w-0">
            <p className="text-xs text-muted-foreground">Total</p>
            <p className="truncate text-xl font-bold tabular-nums" data-testid="sale-total-bar">
              {format.money(total)}
            </p>
          </div>
          {completeButton()}
        </div>
      </div>

      <Dialog
        open={recorded !== null}
        onOpenChange={(open) => {
          if (!open) setRecorded(null);
        }}
      >
        <DialogContent
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            searchRef.current?.focus();
          }}
        >
          <DialogHeader>
            <CheckCircle2 className="size-10 text-success" aria-hidden="true" />
            <DialogTitle>Sale recorded</DialogTitle>
            <DialogDescription data-testid="sale-recorded" className="tabular-nums">
              Receipt {recorded?.receiptNumber} · {format.money(recorded?.total ?? 0)}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            {recorded && (
              <Button asChild variant="outline">
                <Link href={`/sales/${encodeURIComponent(recorded.saleId)}?print=1`}>
                  Print receipt
                </Link>
              </Button>
            )}
            <Button type="button" autoFocus onClick={() => setRecorded(null)}>
              New sale
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <LogRequestDialog
        open={requestOpen}
        onOpenChange={setRequestOpen}
        products={requestProducts}
        onSellInstead={(productId) => {
          addProduct(productId);
          searchRef.current?.focus();
        }}
      />
    </div>
  );
}
