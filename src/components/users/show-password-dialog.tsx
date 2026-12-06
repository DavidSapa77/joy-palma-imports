"use client";

import { Check, Copy, Info, LoaderCircle } from "lucide-react";
import { useEffect, useRef, useState, useTransition } from "react";
import { toast } from "sonner";

import { FormAlert } from "@/components/auth/form-alert";
import { PasswordInput } from "@/components/auth/password-input";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import {
  NOT_STORED_MESSAGE,
  SHOW_PASSWORD_SECONDS,
  VAULT_DISABLED_MESSAGE,
} from "@/lib/validators/users";
import { showPasswordAction } from "@/server/actions/users";
import type { UserRow } from "@/server/queries/users";

/**
 * Admin → Users → Show password (Owner only, Activity 7b). The Owner types
 * her own password; the staff member's password is then shown with Copy for
 * 60 seconds, or until the dialog closes. It lives only in this component's
 * state and is dropped on close.
 */
export function ShowPasswordDialog({
  user,
  vaultEnabled,
  onClose,
}: {
  user: UserRow | null;
  vaultEnabled: boolean;
  onClose: () => void;
}) {
  return (
    <Dialog open={user !== null} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-md">
        {/* Remounted per user, so nothing from a previous view survives. */}
        {user && (
          <ShowPassword key={user.id} user={user} vaultEnabled={vaultEnabled} onClose={onClose} />
        )}
      </DialogContent>
    </Dialog>
  );
}

function ShowPassword({
  user,
  vaultEnabled,
  onClose,
}: {
  user: UserRow;
  vaultEnabled: boolean;
  onClose: () => void;
}) {
  const [ownerPassword, setOwnerPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [fieldError, setFieldError] = useState<string | undefined>();
  const [shown, setShown] = useState<string | null>(null);
  const [secondsLeft, setSecondsLeft] = useState(SHOW_PASSWORD_SECONDS);
  const [copied, setCopied] = useState(false);
  const [pending, startTransition] = useTransition();
  const codeRef = useRef<HTMLElement>(null);

  // Hide again after 60 seconds: close the dialog, which drops the password.
  useEffect(() => {
    if (shown === null) return;
    const started = Date.now();
    const timer = setInterval(() => {
      const left = SHOW_PASSWORD_SECONDS - Math.floor((Date.now() - started) / 1000);
      if (left <= 0) {
        clearInterval(timer);
        setShown(null);
        onClose();
      } else {
        setSecondsLeft(left);
      }
    }, 250);
    return () => clearInterval(timer);
  }, [shown, onClose]);

  const unavailable = !vaultEnabled
    ? VAULT_DISABLED_MESSAGE
    : !user.passwordStored
      ? NOT_STORED_MESSAGE
      : null;

  function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    startTransition(async () => {
      const result = await showPasswordAction({ userId: user.id, ownerPassword });
      setOwnerPassword("");
      if (!result.ok) {
        setFieldError(result.fieldErrors?.ownerPassword);
        setError(result.fieldErrors?.ownerPassword ? null : result.error);
        return;
      }
      setError(null);
      setFieldError(undefined);
      setSecondsLeft(SHOW_PASSWORD_SECONDS);
      setShown(result.password);
    });
  }

  async function copy() {
    if (shown === null) return;
    try {
      await navigator.clipboard.writeText(shown);
      setCopied(true);
      toast.success("Password copied");
    } catch {
      const range = document.createRange();
      if (codeRef.current) range.selectNodeContents(codeRef.current);
      window.getSelection()?.removeAllRanges();
      window.getSelection()?.addRange(range);
      toast.error("Couldn't copy automatically — the password is selected, copy it manually");
    }
  }

  const header = (
    <DialogHeader>
      <DialogTitle>Show password</DialogTitle>
      <DialogDescription>
        The password of <strong className="text-foreground">{user.name}</strong> ({user.email}).
      </DialogDescription>
    </DialogHeader>
  );

  if (unavailable) {
    return (
      <div className="flex flex-col gap-4">
        {header}
        <p
          role="note"
          data-testid="show-password-unavailable"
          className="flex items-start gap-2 rounded-lg border bg-muted/50 px-3 py-2.5 text-sm"
        >
          <Info className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
          <span>{unavailable}</span>
        </p>
        <DialogFooter>
          <Button onClick={onClose}>OK</Button>
        </DialogFooter>
      </div>
    );
  }

  if (shown !== null) {
    return (
      <div className="flex flex-col gap-4">
        {header}
        <div className="flex items-center gap-2 rounded-lg border bg-muted/50 p-3">
          <code
            ref={codeRef}
            data-testid="shown-password"
            className="min-w-0 flex-1 font-mono text-lg font-semibold tracking-wider break-all text-foreground select-all"
          >
            {shown}
          </code>
          <Button variant="outline" onClick={copy} aria-label="Copy password">
            {copied ? <Check aria-hidden="true" /> : <Copy aria-hidden="true" />}
            {copied ? "Copied" : "Copy"}
          </Button>
        </div>
        <p className="text-sm text-muted-foreground" aria-live="polite">
          Hides in {secondsLeft} s. Give it to them privately.
        </p>
        <DialogFooter>
          <Button onClick={onClose}>Hide</Button>
        </DialogFooter>
      </div>
    );
  }

  return (
    <form onSubmit={submit} className="flex flex-col gap-4" noValidate>
      {header}
      {error && <FormAlert>{error}</FormAlert>}
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="owner-password">Your password</Label>
        <PasswordInput
          id="owner-password"
          name="ownerPassword"
          autoComplete="current-password"
          value={ownerPassword}
          onChange={(e) => {
            setOwnerPassword(e.target.value);
            setFieldError(undefined);
          }}
          required
          aria-invalid={!!fieldError}
          aria-describedby={
            fieldError ? "owner-password-error owner-password-hint" : "owner-password-hint"
          }
        />
        <p id="owner-password-hint" className="text-xs text-muted-foreground">
          Type your own password to confirm it&apos;s you. The view is recorded in the audit log.
        </p>
        {fieldError && (
          <p id="owner-password-error" className="text-sm text-danger">
            {fieldError}
          </p>
        )}
      </div>
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onClose} disabled={pending}>
          Cancel
        </Button>
        <Button type="submit" disabled={pending}>
          {pending && <LoaderCircle className="animate-spin" aria-hidden="true" />}
          Show their password
        </Button>
      </DialogFooter>
    </form>
  );
}
