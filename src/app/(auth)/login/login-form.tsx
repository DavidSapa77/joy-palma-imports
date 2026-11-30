"use client";

import { LoaderCircle, Lock, Mail } from "lucide-react";
import { useActionState } from "react";

import { FormAlert } from "@/components/auth/form-alert";
import { PasswordInput } from "@/components/auth/password-input";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { InputGroup, InputGroupAddon, InputGroupInput } from "@/components/ui/input-group";
import { Label } from "@/components/ui/label";
import { loginAction, type LoginErrorCode, type LoginState } from "@/server/actions/auth";

const MESSAGES: Record<LoginErrorCode, string> = {
  invalid: "Email or password is incorrect",
  rate_limited: "Too many attempts, try again in 15 minutes.",
  inactive: "This account has been deactivated. Please ask the owner to reactivate it.",
};

/** Tall fields and button on the sign-in card (≥ 44px at every width). */
const FIELD = "h-12 sm:h-12";

export function LoginForm({ callbackUrl }: { callbackUrl: string }) {
  const [state, formAction, pending] = useActionState<LoginState, FormData>(loginAction, {
    email: "",
  });
  const invalid = state.error === "invalid";

  return (
    <form action={formAction} className="flex flex-col gap-5">
      <input type="hidden" name="callbackUrl" value={callbackUrl} />

      {state.error && <FormAlert>{MESSAGES[state.error]}</FormAlert>}

      <div className="flex flex-col gap-2">
        <Label htmlFor="email">Email address</Label>
        <InputGroup className={FIELD}>
          <InputGroupAddon align="inline-start" aria-hidden="true">
            <Mail />
          </InputGroupAddon>
          <InputGroupInput
            id="email"
            name="email"
            type="email"
            autoComplete="username"
            inputMode="email"
            placeholder="you@joypalma.com"
            required
            autoFocus
            defaultValue={state.email}
            aria-invalid={invalid || undefined}
          />
        </InputGroup>
      </div>

      <div className="flex flex-col gap-2">
        <div className="flex items-center justify-between gap-3">
          <Label htmlFor="password">Password</Label>
          <ForgotPasswordDialog />
        </div>
        <PasswordInput
          id="password"
          name="password"
          autoComplete="current-password"
          placeholder="Enter your password"
          required
          aria-invalid={invalid || undefined}
          leadingIcon={<Lock />}
          className={FIELD}
        />
      </div>

      <Button
        type="submit"
        size="lg"
        className="mt-1 h-12 w-full text-base font-semibold sm:h-12"
        disabled={pending}
      >
        {pending && (
          <LoaderCircle className="animate-spin motion-reduce:animate-none" aria-hidden="true" />
        )}
        {pending ? "Signing in…" : "Sign in"}
      </Button>
    </form>
  );
}

/** There is no email reset: passwords are reset by the owner (Admin → Users). */
function ForgotPasswordDialog() {
  return (
    <Dialog>
      <DialogTrigger asChild>
        <Button
          type="button"
          variant="link"
          className="h-11 px-0 text-sm font-medium text-(--gold-light) sm:h-auto"
        >
          Forgot password?
        </Button>
      </DialogTrigger>
      <DialogContent className="dark auth-theme sm:max-w-sm">
        <DialogHeader>
          <DialogTitle>Forgot your password?</DialogTitle>
          <DialogDescription>
            For security, passwords are reset by the business owner. Please contact the owner or
            your manager to get a temporary password.
          </DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <DialogClose asChild>
            <Button className="w-full sm:w-auto">OK</Button>
          </DialogClose>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
