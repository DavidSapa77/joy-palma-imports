"use client";

import { Ban, LoaderCircle } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { toast } from "sonner";

import { FormAlert } from "@/components/auth/form-alert";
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
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { MAX_VOID_REASON } from "@/lib/validators/sale-history";
import { voidSaleAction } from "@/server/actions/sales";

/**
 * "Void sale" (UI spec §4.5): an AlertDialog with a required reason. Shown
 * only to roles with sale.void on completed sales; the server re-checks both
 * (server/sales/void-sale.ts).
 */
export function VoidSaleButton({
  saleId,
  receiptNumber,
}: {
  saleId: string;
  receiptNumber: string;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  function run() {
    if (!reason.trim()) {
      setError("Enter a reason for voiding this sale");
      return;
    }
    startTransition(async () => {
      const result = await voidSaleAction({ saleId, reason });
      if (!result.ok) {
        setError(result.fieldErrors?.reason ?? result.error);
        return;
      }
      toast.success(`Sale ${result.receiptNumber} voided — stock returned`);
      setOpen(false);
      setReason("");
      setError(null);
      router.refresh();
    });
  }

  return (
    <>
      <Button variant="destructive" onClick={() => setOpen(true)}>
        <Ban aria-hidden="true" />
        Void sale
      </Button>
      <AlertDialog
        open={open}
        onOpenChange={(next) => {
          if (!next && !pending) {
            setError(null);
            setOpen(false);
          }
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Void sale {receiptNumber}?</AlertDialogTitle>
            <AlertDialogDescription>
              The sale stays in the records marked as void, and every item goes back into stock.
              This can&apos;t be undone.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="void-reason">Reason *</Label>
            <Textarea
              id="void-reason"
              value={reason}
              maxLength={MAX_VOID_REASON}
              onChange={(e) => {
                setReason(e.target.value);
                if (error) setError(null);
              }}
              placeholder="e.g. Customer returned the items"
              aria-invalid={!!error}
              aria-describedby={error ? "void-reason-error" : undefined}
              rows={3}
            />
          </div>
          {error && (
            <div id="void-reason-error">
              <FormAlert>{error}</FormAlert>
            </div>
          )}
          <AlertDialogFooter>
            <AlertDialogCancel disabled={pending}>Cancel</AlertDialogCancel>
            <Button variant="destructive" onClick={run} disabled={pending}>
              {pending && <LoaderCircle className="animate-spin" aria-hidden="true" />}
              Void sale
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
