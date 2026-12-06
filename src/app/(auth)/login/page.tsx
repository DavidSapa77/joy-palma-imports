import type { Metadata } from "next";
import { headers } from "next/headers";
import { redirect } from "next/navigation";

import { AuthCard, AuthShell } from "@/components/auth/auth-shell";
import { auth } from "@/lib/auth";
import { SET_PASSWORD_PATH } from "@/lib/auth.config";
import { HOME_PATH } from "@/lib/routes";
import { requestOrigin, safeCallbackUrl } from "@/lib/validators/auth";
import { getSettings } from "@/server/queries/settings";

import { LoginForm } from "./login-form";

export const metadata: Metadata = { title: "Sign in · Joy Palma Imports" };

/**
 * Sign in (UI spec §4.1): split brand layout on desktop, compact header on phones.
 * Already signed in → on into the app. Checked here against the re-checked
 * session (not in middleware), so a session that was just ended shows the form.
 */
export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{ callbackUrl?: string | string[] }>;
}) {
  const [{ callbackUrl }, settings, requestHeaders, session] = await Promise.all([
    searchParams,
    getSettings(),
    headers(),
    auth(),
  ]);
  if (session) redirect(session.user.mustChangePassword ? SET_PASSWORD_PATH : HOME_PATH);
  const origin = requestOrigin(requestHeaders);

  return (
    <AuthShell brand={{ name: settings.businessName, logoUrl: settings.logoUrl }}>
      <AuthCard>
        <h1 className="text-3xl font-bold tracking-tight">Sign in</h1>
        <LoginForm callbackUrl={safeCallbackUrl(callbackUrl, "/", origin)} />
        <p className="border-t pt-5 text-center text-sm text-muted-foreground">
          New staff member? Ask the owner to create your account.
        </p>
      </AuthCard>
    </AuthShell>
  );
}
