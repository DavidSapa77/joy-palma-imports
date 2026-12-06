import type { Metadata } from "next";

import { ChangePasswordForm } from "@/components/account/change-password-form";
import { RoleBadge } from "@/components/layout/user-menu";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { prisma } from "@/lib/db";
import { formatPhone } from "@/lib/phone";
import { requireSession } from "@/lib/session";
import { getFormatters } from "@/server/queries/settings";

export const metadata: Metadata = { title: "Account · Joy Palma Imports" };

/**
 * Your own account. Everyone sees their details as plain text (name, email,
 * phone, role, last sign-in). Only the Owner also gets the password change:
 * other accounts are managed by the Owner (Admin → Users → Reset password),
 * and the server refuses anyone else's change (server/auth/change-password.ts).
 */
export default async function AccountPage() {
  const session = await requireSession();
  const [user, format] = await Promise.all([
    prisma.user.findUniqueOrThrow({
      where: { id: session.user.id },
      select: { name: true, email: true, phone: true, role: true, lastLoginAt: true },
    }),
    getFormatters(),
  ]);
  const isOwner = user.role === "OWNER";

  return (
    <div className="mx-auto flex w-full max-w-2xl flex-col gap-4">
      <Card>
        <CardHeader>
          <CardTitle>Your details</CardTitle>
          <CardDescription>
            {isOwner
              ? "Change your name or phone in Admin → Users."
              : "Ask the owner if any of these need changing, or if you need a new password."}
          </CardDescription>
        </CardHeader>
        <CardContent>
          <dl
            className="grid grid-cols-[auto_1fr] gap-x-6 gap-y-3 text-sm"
            data-testid="account-details"
          >
            <dt className="text-muted-foreground">Name</dt>
            <dd className="min-w-0 font-medium break-words">{user.name}</dd>
            <dt className="text-muted-foreground">Email</dt>
            <dd className="min-w-0 break-all">{user.email}</dd>
            <dt className="text-muted-foreground">Phone</dt>
            <dd className="tabular-nums">{user.phone ? formatPhone(user.phone) : "—"}</dd>
            <dt className="text-muted-foreground">Role</dt>
            <dd>
              <RoleBadge role={user.role} />
            </dd>
            <dt className="text-muted-foreground">Last sign-in</dt>
            <dd className="tabular-nums">
              {user.lastLoginAt ? format.dateTime(user.lastLoginAt) : "—"}
            </dd>
          </dl>
        </CardContent>
      </Card>
      {isOwner && (
        <Card>
          <CardHeader>
            <CardTitle>Change password</CardTitle>
            <CardDescription>
              You stay signed in on this device. Use a password you don&apos;t use anywhere else.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <ChangePasswordForm />
          </CardContent>
        </Card>
      )}
    </div>
  );
}
