import { KeyRound } from "lucide-react";
import type { Metadata } from "next";
import { redirect } from "next/navigation";

import { AuthCard, AuthShell } from "@/components/auth/auth-shell";
import { Button } from "@/components/ui/button";
import { auth } from "@/lib/auth";
import { ACCOUNT_PATH, LOGIN_PATH } from "@/lib/auth.config";
import { signOutAction } from "@/server/actions/auth";
import { getSettings } from "@/server/queries/settings";

import { SetPasswordForm } from "./set-password-form";

export const metadata: Metadata = { title: "Set new password · Joy Palma Imports" };

/**
 * Forced "set a new password" step (UI spec §4.1), same split brand layout as
 * the sign-in page. A voluntary change is on the Account page (/account).
 */
export default async function SetPasswordPage() {
  const [session, settings] = await Promise.all([auth(), getSettings()]);
  if (!session) redirect(LOGIN_PATH);
  // Only for the forced change (first sign-in, after a reset); otherwise → Account.
  if (!session.user.mustChangePassword) redirect(ACCOUNT_PATH);

  return (
    <AuthShell brand={{ name: settings.businessName, logoUrl: settings.logoUrl }}>
      <AuthCard>
        <div className="flex flex-col gap-3">
          <div className="flex size-12 items-center justify-center rounded-xl bg-gold/15 text-(--gold-light)">
            <KeyRound className="size-6" aria-hidden="true" />
          </div>
          <h1 className="text-3xl font-bold tracking-tight">Set a new password</h1>
          <p className="text-sm text-muted-foreground">
            Hi {session.user.name}, please choose a new password to continue.
          </p>
        </div>
        <SetPasswordForm />
        <form action={signOutAction} className="border-t pt-3 text-center">
          <Button type="submit" variant="link" className="h-11 text-muted-foreground">
            Not you? Sign out
          </Button>
        </form>
      </AuthCard>
    </AuthShell>
  );
}
