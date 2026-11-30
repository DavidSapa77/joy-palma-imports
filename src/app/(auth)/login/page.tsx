import type { Metadata } from "next";
import { headers } from "next/headers";

import { AuthCard, AuthShell } from "@/components/auth/auth-shell";
import { requestOrigin, safeCallbackUrl } from "@/lib/validators/auth";
import { getSettings } from "@/server/queries/settings";

import { LoginForm } from "./login-form";

export const metadata: Metadata = { title: "Sign in · Joy Palma Imports" };

/** Sign in (UI spec §4.1): split brand layout on desktop, compact header on phones. */
export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{ callbackUrl?: string | string[] }>;
}) {
  const [{ callbackUrl }, settings, requestHeaders] = await Promise.all([
    searchParams,
    getSettings(),
    headers(),
  ]);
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
