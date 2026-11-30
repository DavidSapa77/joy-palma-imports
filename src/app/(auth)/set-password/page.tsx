import { KeyRound } from "lucide-react";
import type { Metadata } from "next";
import { redirect } from "next/navigation";

import { AuthCard, AuthShell } from "@/components/auth/auth-shell";
import { Button } from "@/components/ui/button";
import { auth } from "@/lib/auth";
import { LOGIN_PATH } from "@/lib/auth.config";
import { signOutAction } from "@/server/actions/auth";
import { getSettings } from "@/server/queries/settings";

import { SetPasswordForm } from "./set-password-form";

export const metadata: Metadata = { title: "Set new password · Joy Palma Imports" };

/** Set a new password (UI spec §4.1), same split brand layout as the sign-in page. */
export default async function SetPasswordPage() {
  const [session, settings] = await Promise.all([auth(), getSettings()]);
  if (!session) redirect(LOGIN_PATH);
  const forced = session.user.mustChangePassword;

  return (
    <AuthShell brand={{ name: settings.businessName, logoUrl: settings.logoUrl }}>
      <AuthCard>
        <div className="flex flex-col gap-3">
          <div className="flex size-12 items-center justify-center rounded-xl bg-gold/15 text-(--gold-light)">
            <KeyRound className="size-6" aria-hidden="true" />
          </div>
          <h1 className="text-3xl font-bold tracking-tight">Set a new password</h1>
          <p className="text-sm text-muted-foreground">
            {forced
              ? `Hi ${session.user.name}, please choose a new password to continue.`
              : `Choose a new password for ${session.user.email}.`}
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
