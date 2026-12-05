"use client";

import type { RequestStatus } from "@prisma/client";
import { LoaderCircle, MessageSquareReply, PackagePlus } from "lucide-react";
import { useRouter } from "next/navigation";
import { useId, useState, useTransition } from "react";
import { toast } from "sonner";

import { useCan } from "@/components/auth/can";
import { FormAlert } from "@/components/auth/form-alert";
import { ProductForm } from "@/components/products/product-form";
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
import { ReadOnlyValue } from "@/components/ui/read-only-value";
import { Textarea } from "@/components/ui/textarea";
import { formatDecimal, parseMoneyInput } from "@/lib/money";
import { MAX_REPLY_MESSAGE, REQUEST_STATUS_LABELS, type GroupProduct } from "@/lib/request-rules";
import { cn } from "@/lib/utils";
import { replyToRequestsAction, requestsInStockAction } from "@/server/actions/requests";
import type { CategoryOption } from "@/server/queries/categories";

/** What "Register product" needs (Owner/Manager with product.edit). */
export type RegisterProductProps = {
  categories: CategoryOption[];
  suggestedSku: string;
  defaultLowStockThreshold: number;
};

const CHOICES = [
  "REVIEWING",
  "COMING_SOON",
  "IN_STOCK",
  "NOT_AVAILABLE",
  "PENDING",
] as const satisfies readonly RequestStatus[];
type Choice = (typeof CHOICES)[number];

/**
 * "Reply" on the Requests page (request.manage — Owner, Manager; the server
 * checks again): a status and a short message, an optional expected date for
 * "Coming soon". "Now in stock" instead takes the quantity arriving (Restock)
 * for a catalogue item, or registers a new item with the product form — then
 * the requester gets the automatic "now in stock" message.
 */
export function RequestReplyButton({
  requestIds,
  itemName,
  product,
  register,
  label,
  text = "Reply",
  variant = "outline",
}: {
  requestIds: string[];
  itemName: string;
  product: GroupProduct | null;
  register: RegisterProductProps | null;
  /** Screen-reader label: "Reply to the request for Air fryer". */
  label: string;
  text?: string;
  variant?: "default" | "outline";
}) {
  const [open, setOpen] = useState(false);
  const [registering, setRegistering] = useState(false);
  return (
    <>
      <Button
        type="button"
        size="sm"
        variant={variant}
        className="min-h-11 sm:min-h-0"
        onClick={() => {
          setRegistering(false);
          setOpen(true);
        }}
        aria-label={label}
        data-testid="request-reply-button"
      >
        <MessageSquareReply aria-hidden="true" />
        {text}
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent
          className={cn(
            "max-h-[92vh] overflow-y-auto",
            registering ? "sm:max-w-3xl" : "sm:max-w-md",
          )}
          data-testid="request-reply-dialog"
        >
          {open && registering && register ? (
            <>
              <DialogHeader>
                <DialogTitle>Register product</DialogTitle>
                <DialogDescription>
                  Add “{itemName}” to the catalogue. When you save, it is marked “Now in stock” and
                  whoever asked for it is told.
                </DialogDescription>
              </DialogHeader>
              <ProductForm
                mode="create"
                product={null}
                categories={register.categories}
                suggestedSku={register.suggestedSku}
                defaultLowStockThreshold={register.defaultLowStockThreshold}
                initialName={itemName}
                fromRequest={{
                  requestIds,
                  onDone: () => setOpen(false),
                  onCancel: () => setRegistering(false),
                }}
              />
            </>
          ) : (
            open && (
              <ReplyForm
                requestIds={requestIds}
                itemName={itemName}
                product={product}
                canRegister={register !== null}
                onRegister={() => setRegistering(true)}
                onClose={() => setOpen(false)}
              />
            )
          )}
        </DialogContent>
      </Dialog>
    </>
  );
}

function ReplyForm({
  requestIds,
  itemName,
  product,
  canRegister,
  onRegister,
  onClose,
}: {
  requestIds: string[];
  itemName: string;
  product: GroupProduct | null;
  canRegister: boolean;
  onRegister: () => void;
  onClose: () => void;
}) {
  const router = useRouter();
  const format = useFormatters();
  const canChangePrice = useCan("product.price.change");
  const id = useId();
  const [status, setStatus] = useState<Choice>("REVIEWING");
  const [message, setMessage] = useState("");
  const [expectedDate, setExpectedDate] = useState("");
  const [quantity, setQuantity] = useState("");
  const [price, setPrice] = useState(
    product?.sellingPrice !== undefined ? formatDecimal(product.sellingPrice) : "",
  );
  const [errors, setErrors] = useState<Record<string, string | undefined>>({});
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const many = requestIds.length > 1;

  const inStock = status === "IN_STOCK";
  const linked = product !== null && !product.isArchived;

  function done(text: string) {
    toast.success(text);
    onClose();
    router.refresh();
  }

  const submit = (event: React.FormEvent) => {
    event.preventDefault();
    startTransition(async () => {
      if (inStock) {
        if (!linked) return;
        const result = await requestsInStockAction({
          requestIds,
          productId: product.id,
          quantity,
          sellingPrice:
            canChangePrice || product.sellingPrice === undefined
              ? price
              : formatDecimal(product.sellingPrice),
        });
        if (!result.ok) {
          setErrors(result.fieldErrors ?? {});
          setError(result.fieldErrors ? null : result.error);
          return;
        }
        done(
          `${itemName} marked now in stock — ${many ? "everyone who asked was" : "they were"} told`,
        );
        return;
      }
      const result = await replyToRequestsAction({ requestIds, status, message, expectedDate });
      if (!result.ok) {
        setErrors(result.fieldErrors ?? {});
        setError(result.fieldErrors ? null : result.error);
        return;
      }
      done(`Reply sent: ${REQUEST_STATUS_LABELS[status]}`);
    });
  };

  const fieldError = (name: string) =>
    errors[name] ? (
      <p id={`${id}-${name}-error`} className="text-sm text-danger">
        {errors[name]}
      </p>
    ) : null;

  return (
    <form onSubmit={submit} noValidate className="flex flex-col gap-4">
      <DialogHeader>
        <DialogTitle>Reply</DialogTitle>
        <DialogDescription>
          {itemName}
          {many && ` · ${requestIds.length} requests`}
        </DialogDescription>
      </DialogHeader>

      {error && <FormAlert>{error}</FormAlert>}

      <fieldset className="flex flex-col gap-1.5">
        <legend className="mb-1.5 text-sm font-medium">Status</legend>
        <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
          {CHOICES.map((choice) => (
            <label
              key={choice}
              className={cn(
                "flex min-h-11 cursor-pointer items-center gap-2 rounded-md border px-3 text-sm sm:min-h-9",
                status === choice && "border-primary bg-primary/5 font-medium",
              )}
            >
              <input
                type="radio"
                name="status"
                value={choice}
                checked={status === choice}
                onChange={() => {
                  setStatus(choice);
                  setErrors({});
                  setError(null);
                }}
                className="size-4 accent-primary"
              />
              {REQUEST_STATUS_LABELS[choice]}
            </label>
          ))}
        </div>
      </fieldset>

      {!inStock && (
        <>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor={`${id}-message`}>Message *</Label>
            <Textarea
              id={`${id}-message`}
              rows={2}
              maxLength={MAX_REPLY_MESSAGE}
              placeholder="e.g. We've ordered it — arriving 12 Dec"
              value={message}
              onChange={(e) => setMessage(e.target.value)}
              aria-invalid={!!errors.message}
              aria-describedby={errors.message ? `${id}-message-error` : undefined}
            />
            {fieldError("message")}
          </div>
          {status === "COMING_SOON" && (
            <div className="flex flex-col gap-1.5">
              <Label htmlFor={`${id}-expected`}>Expected date (optional)</Label>
              <Input
                id={`${id}-expected`}
                type="date"
                className="sm:max-w-48"
                value={expectedDate}
                onChange={(e) => setExpectedDate(e.target.value)}
                aria-invalid={!!errors.expectedDate}
              />
              {fieldError("expectedDate")}
            </div>
          )}
        </>
      )}

      {inStock && linked && (
        <>
          <ReadOnlyValue
            label="In stock now"
            value={product.quantityInStock.toLocaleString("en-GB")}
            testId="reply-current"
          />
          <div className="flex flex-col gap-1.5">
            <Label htmlFor={`${id}-quantity`}>Quantity arriving</Label>
            <Input
              id={`${id}-quantity`}
              inputMode="numeric"
              autoComplete="off"
              value={quantity}
              onChange={(e) => setQuantity(e.target.value)}
              aria-invalid={!!errors.quantity}
              aria-describedby={`${id}-quantity-hint`}
            />
            {errors.quantity ? (
              fieldError("quantity")
            ) : (
              <p id={`${id}-quantity-hint`} className="text-xs text-muted-foreground">
                Added to stock, as with Restock. Leave blank if it&apos;s already on the shelf.
              </p>
            )}
          </div>
          {canChangePrice ? (
            <div className="flex flex-col gap-1.5">
              <Label htmlFor={`${id}-price`}>Selling price</Label>
              <Input
                id={`${id}-price`}
                inputMode="decimal"
                autoComplete="off"
                value={price}
                onChange={(e) => setPrice(e.target.value)}
                aria-invalid={!!errors.sellingPrice}
              />
              {fieldError("sellingPrice")}
            </div>
          ) : (
            product.sellingPrice !== undefined && (
              <ReadOnlyValue
                label="Selling price"
                value={format.money(product.sellingPrice)}
                hint="You can't change the price."
                locked
              />
            )
          )}
          <p className="text-sm text-muted-foreground">
            {many ? "Everyone who asked" : "The person who asked"} gets a message: “{product.name}{" "}
            is now in stock — N available at{" "}
            {format.money(parseMoneyInput(price) ?? product.sellingPrice ?? 0)}…”
          </p>
        </>
      )}

      {inStock && product?.isArchived && (
        <p className="text-sm" data-testid="reply-archived">
          {product.name} is archived. Restore it on its product page first.
        </p>
      )}

      {inStock && !product && (
        <div className="flex flex-col gap-2 rounded-md border border-dashed p-3 text-sm">
          <p>
            “{itemName}” isn&apos;t in the catalogue yet. Register it with its price and how many
            arrived — {many ? "everyone who asked is" : "the person who asked is"} told it&apos;s in
            stock.
          </p>
          {canRegister ? (
            <Button type="button" className="self-start" onClick={onRegister}>
              <PackagePlus aria-hidden="true" />
              Register product
            </Button>
          ) : (
            <p className="text-muted-foreground">
              Only the owner or a manager can register products.
            </p>
          )}
        </div>
      )}

      <DialogFooter>
        <Button type="button" variant="outline" onClick={onClose} disabled={pending}>
          Cancel
        </Button>
        {(!inStock || linked) && (
          <Button type="submit" disabled={pending}>
            {pending && <LoaderCircle className="animate-spin" aria-hidden="true" />}
            {inStock ? "Mark now in stock" : "Send reply"}
          </Button>
        )}
      </DialogFooter>
    </form>
  );
}
