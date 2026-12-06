"use server";

import { AuthError, CredentialsSignin } from "next-auth";
import { headers } from "next/headers";
import { redirect } from "next/navigation";

import { auth, clientIp, signIn, signOut, unstable_update } from "@/lib/auth";
import { ACCOUNT_PATH, LOGIN_PATH, SET_PASSWORD_PATH } from "@/lib/auth.config";
import { prisma } from "@/lib/db";
import { HOME_PATH } from "@/lib/routes";
import { requestOrigin, safeCallbackUrl } from "@/lib/validators/auth";
import { needsPasswordChange } from "@/server/auth/authenticate";
import { changeOwnPassword, type PasswordField } from "@/server/auth/change-password";

export type LoginErrorCode = "invalid" | "rate_limited" | "inactive";
export type LoginState = { email: string; error?: LoginErrorCode };

/**
 * Login form action. Credentials are checked by the Auth.js Credentials
 * provider (lib/auth.ts → server/auth/authenticate.ts), which also handles
 * the rate limit and the LOGIN / LOGIN_FAILED audit rows.
 */
export async function loginAction(_prev: LoginState, formData: FormData): Promise<LoginState> {
  const email = String(formData.get("email") ?? "").trim();
  const password = String(formData.get("password") ?? "");
  // "/" only redirects to the dashboard, and a server action can't follow a
  // second redirect, so go there directly.
  // Same-origin only; redirect() below then sends a relative Location, so the
  // browser stays on the host it used (localhost, or the computer's LAN address).
  const callbackUrl = safeCallbackUrl(
    formData.get("callbackUrl"),
    HOME_PATH,
    requestOrigin(await headers()),
  );
  const redirectTo = callbackUrl === "/" ? HOME_PATH : callbackUrl;

  try {
    await signIn("credentials", { email, password, redirect: false });
  } catch (error) {
    if (error instanceof AuthError) {
      const code = error instanceof CredentialsSignin ? error.code : undefined;
      if (code === "rate_limited") return { email, error: "rate_limited" };
      if (code === "inactive") return { email, error: "inactive" };
      return { email, error: "invalid" };
    }
    throw error;
  }

  // Signed in. Pages rendered from an action redirect skip middleware, so pick
  // the destination here: forced password change first.
  const user = await prisma.user.findUnique({
    where: { email: email.toLowerCase() },
    select: { role: true, mustChangePassword: true },
  });
  redirect(user && needsPasswordChange(user) ? SET_PASSWORD_PATH : redirectTo);
}

export type SetPasswordState = {
  fieldErrors?: Partial<Record<PasswordField, string>>;
};

/**
 * The Owner's forced "set a new password" step at the first production
 * sign-in (/set-password). Staff are never sent there: the Owner sets their
 * passwords. A voluntary change is on the Account page (Owner only).
 */
export async function setPasswordAction(
  _prev: SetPasswordState,
  formData: FormData,
): Promise<SetPasswordState> {
  const session = await auth();
  if (!session) redirect(LOGIN_PATH);
  const user = await prisma.user.findUnique({
    where: { id: session.user.id },
    select: { role: true, mustChangePassword: true },
  });
  if (!user || !needsPasswordChange(user)) redirect(ACCOUNT_PATH);

  const result = await changeOwnPassword(prisma, {
    userId: session.user.id,
    newPassword: String(formData.get("newPassword") ?? ""),
    confirmPassword: String(formData.get("confirmPassword") ?? ""),
    ipAddress: clientIp(await headers()),
  });
  if (!result.ok) return { fieldErrors: result.fieldErrors };

  // Re-read the user into the session (mustChangePassword is now false).
  await unstable_update({});
  redirect(HOME_PATH);
}

export type ChangePasswordState = SetPasswordState & {
  /** Increases on every successful change, so the form can reset and say so. */
  savedCount?: number;
};

/**
 * Account page: the Owner changes their own password (current password
 * required). Anyone else is refused by changeOwnPassword (ForbiddenError).
 */
export async function changePasswordAction(
  prev: ChangePasswordState,
  formData: FormData,
): Promise<ChangePasswordState> {
  const session = await auth();
  if (!session) redirect(LOGIN_PATH);
  if (session.user.mustChangePassword) redirect(SET_PASSWORD_PATH);

  const result = await changeOwnPassword(prisma, {
    userId: session.user.id,
    currentPassword: String(formData.get("currentPassword") ?? ""),
    newPassword: String(formData.get("newPassword") ?? ""),
    confirmPassword: String(formData.get("confirmPassword") ?? ""),
    ipAddress: clientIp(await headers()),
  });
  if (!result.ok) return { fieldErrors: result.fieldErrors, savedCount: prev.savedCount };
  return { savedCount: (prev.savedCount ?? 0) + 1 };
}

export async function signOutAction(): Promise<void> {
  await signOut({ redirectTo: LOGIN_PATH });
}
