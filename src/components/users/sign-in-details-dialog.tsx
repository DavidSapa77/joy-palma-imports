"use client";

import { Check, Copy, TriangleAlert } from "lucide-react";
import { useRef, useState } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";

export type SignInDetails = {
  reason: "created" | "reset";
  name: string;
  email: string;
  password: string;
};

/**
 * After Add user or Reset password: the sign-in details to hand over, shown
 * once (UI spec §4.14). The password is never stored in plain text, so
 * closing this dialog is final — it only closes via the explicit button, not
 * by clicking outside or pressing Escape.
 */
export function SignInDetailsDialog({
  info,
  onClose,
}: {
  info: SignInDetails | null;
  onClose: () => void;
}) {
  const [copied, setCopied] = useState(false);
  const detailsRef = useRef<HTMLDListElement>(null);

  function close() {
    setCopied(false);
    onClose();
  }

  async function copy() {
    if (!info) return;
    try {
      await navigator.clipboard.writeText(`Email: ${info.email}\nPassword: ${info.password}`);
      setCopied(true);
      toast.success("Sign-in details copied");
    } catch {
      // Clipboard blocked (e.g. insecure context): select them for manual copying.
      const range = document.createRange();
      if (detailsRef.current) range.selectNodeContents(detailsRef.current);
      window.getSelection()?.removeAllRanges();
      window.getSelection()?.addRange(range);
      toast.error("Couldn't copy automatically — the details are selected, copy them manually");
    }
  }

  return (
    <Dialog open={info !== null} onOpenChange={(open) => !open && close()}>
      <DialogContent
        showCloseButton={false}
        onInteractOutside={(e) => e.preventDefault()}
        onEscapeKeyDown={(e) => e.preventDefault()}
        className="sm:max-w-md"
      >
        <DialogHeader>
          <DialogTitle>{info?.reason === "created" ? "User added" : "Password reset"}</DialogTitle>
          <DialogDescription>
            Give these sign-in details to <strong className="text-foreground">{info?.name}</strong>.
            {info?.reason === "reset"
              ? " Their old password no longer works, and they're signed out within a minute."
              : " They can sign in with them straight away."}
          </DialogDescription>
        </DialogHeader>

        <div className="flex flex-col gap-3 rounded-lg border bg-muted/50 p-3">
          <dl ref={detailsRef} className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 text-sm">
            <dt className="text-muted-foreground">Email</dt>
            <dd className="min-w-0 font-medium break-all" data-testid="handover-email">
              {info?.email}
            </dd>
            <dt className="self-center text-muted-foreground">Password</dt>
            <dd
              data-testid="handover-password"
              className="min-w-0 font-mono text-lg font-semibold tracking-wider break-all text-foreground select-all"
            >
              {info?.password}
            </dd>
          </dl>
          <Button variant="outline" onClick={copy} className="self-start">
            {copied ? <Check aria-hidden="true" /> : <Copy aria-hidden="true" />}
            {copied ? "Copied" : "Copy details"}
          </Button>
        </div>

        <p
          role="note"
          className="flex items-start gap-2 rounded-lg border border-warning/40 bg-warning/10 px-3 py-2.5 text-sm text-warning-text"
        >
          <TriangleAlert className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
          <span>
            <strong>You won&apos;t see this password again.</strong> Copy it now. If it gets lost,
            reset the password.
          </span>
        </p>

        <DialogFooter>
          <Button onClick={close}>I&apos;ve copied it — close</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
