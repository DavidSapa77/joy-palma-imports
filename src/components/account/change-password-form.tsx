"use client";

import { LoaderCircle, Lock } from "lucide-react";
import {
  startTransition,
  useActionState,
  useEffect,
  useRef,
  useState,
  type FormEvent,
} from "react";
import { toast } from "sonner";

import { PasswordInput } from "@/components/auth/password-input";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { NEW_PASSWORD_MIN_LENGTH, setPasswordSchema } from "@/lib/validators/auth";
import { changePasswordAction, type ChangePasswordState } from "@/server/actions/auth";

type Errors = NonNullable<ChangePasswordState["fieldErrors"]>;

/**
 * Account page: change your own password. Asks for the current one; length and
 * match are checked here first (the server checks everything again). Success
 * clears the form and shows a toast; mistakes show under the field.
 */
export function ChangePasswordForm() {
  const [state, formAction, pending] = useActionState<ChangePasswordState, FormData>(
    changePasswordAction,
    {},
  );
  const [clientErrors, setClientErrors] = useState<Errors>();
  const formRef = useRef<HTMLFormElement>(null);
  const errors: Errors = clientErrors ?? state.fieldErrors ?? {};

  const savedCount = state.savedCount ?? 0;
  const lastSaved = useRef(0);
  useEffect(() => {
    if (savedCount > lastSaved.current) {
      lastSaved.current = savedCount;
      formRef.current?.reset();
      toast.success("Password changed");
    }
  }, [savedCount]);

  // Sent from onSubmit (not the form's `action`), so React doesn't clear what
  // was typed when the server says no (UI spec §5: never lose form data).
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const found: Errors = {};
    if (!String(data.get("currentPassword") ?? "")) {
      found.currentPassword = "Enter your current password";
    }
    const parsed = setPasswordSchema.safeParse({
      newPassword: data.get("newPassword"),
      confirmPassword: data.get("confirmPassword"),
    });
    for (const issue of parsed.success ? [] : parsed.error.issues) {
      const field = issue.path[0];
      if ((field === "newPassword" || field === "confirmPassword") && !found[field]) {
        found[field] = issue.message;
      }
    }
    if (Object.keys(found).length > 0) {
      setClientErrors(found);
      return;
    }
    setClientErrors(undefined);
    startTransition(() => formAction(data));
  }

  const field = (
    id: "currentPassword" | "newPassword" | "confirmPassword",
    label: string,
    autoComplete: string,
    hint?: string,
  ) => {
    const error = errors[id];
    const describedBy = error ? `${id}-error` : hint ? `${id}-hint` : undefined;
    return (
      <div className="flex flex-col gap-1.5">
        <Label htmlFor={id}>{label}</Label>
        <PasswordInput
          id={id}
          name={id}
          autoComplete={autoComplete}
          required
          leadingIcon={<Lock />}
          className="h-11 sm:h-10"
          aria-invalid={error ? true : undefined}
          aria-describedby={describedBy}
        />
        {error ? (
          <p id={`${id}-error`} className="text-sm text-danger">
            {error}
          </p>
        ) : (
          hint && (
            <p id={`${id}-hint`} className="text-xs text-muted-foreground">
              {hint}
            </p>
          )
        )}
      </div>
    );
  };

  return (
    <form
      ref={formRef}
      onSubmit={submit}
      noValidate
      aria-label="Change password"
      className="flex flex-col gap-4"
    >
      {field("currentPassword", "Current password", "current-password")}
      {field(
        "newPassword",
        "New password",
        "new-password",
        `At least ${NEW_PASSWORD_MIN_LENGTH} characters.`,
      )}
      {field("confirmPassword", "Confirm new password", "new-password")}
      <div>
        <Button type="submit" disabled={pending} className="w-full sm:w-auto">
          {pending && (
            <LoaderCircle className="animate-spin motion-reduce:animate-none" aria-hidden="true" />
          )}
          {pending ? "Saving…" : "Change password"}
        </Button>
      </div>
    </form>
  );
}
