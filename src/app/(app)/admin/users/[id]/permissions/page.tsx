import { ArrowLeft, ShieldCheck } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";

import { RoleBadge } from "@/components/layout/user-menu";
import { PermissionsEditor, type PermissionRowView } from "@/components/users/permissions-editor";
import { Card, CardContent } from "@/components/ui/card";
import { prisma } from "@/lib/db";
import { PERMISSION_INFO } from "@/lib/permission-catalog";
import { accessOf, ROLE_LABELS, roleCan } from "@/lib/permissions";
import { guardRoute } from "@/lib/route-guard.server";
import { businessDateTimeLocal } from "@/lib/sale-rules";
import { getFormatters, getSettings } from "@/server/queries/settings";
import { getUserPermissions } from "@/server/users/permission-overrides";

export const metadata: Metadata = { title: "Permissions · Joy Palma Imports" };

/**
 * Admin → Users → user → Permissions (Owner only, user.manage): switch single
 * permissions on or off for one person on top of their role (Task 9.3).
 */
export default async function UserPermissionsPage({ params }: { params: Promise<{ id: string }> }) {
  const session = await guardRoute("/admin/users");
  const { id } = await params;
  const [data, settings, format] = await Promise.all([
    getUserPermissions(prisma, { ...accessOf(session.user), id: session.user.id }, id),
    getSettings(),
    getFormatters(),
  ]);
  if (!data) notFound();
  const { user } = data;

  const back = (
    <Link
      href="/admin/users"
      className="inline-flex min-h-11 items-center gap-1.5 text-sm font-medium text-primary hover:underline sm:min-h-0"
    >
      <ArrowLeft className="size-4" aria-hidden="true" />
      All users
    </Link>
  );

  if (user.role === "OWNER") {
    return (
      <div className="flex flex-col gap-4">
        {back}
        <Card className="mx-auto w-full max-w-md text-center" data-testid="owner-permissions">
          <CardContent className="flex flex-col items-center gap-3 py-6">
            <ShieldCheck className="size-8 text-primary" aria-hidden="true" />
            <h2 className="text-lg font-semibold">{user.name} is an Owner</h2>
            <p className="text-sm text-muted-foreground">
              Owners always have every permission, and they can&apos;t be changed one by one.
            </p>
          </CardContent>
        </Card>
      </div>
    );
  }

  const now = new Date();
  const rows: PermissionRowView[] = data.permissions.map((p) => ({
    ...PERMISSION_INFO[p.permission],
    permission: p.permission,
    roleDefault: p.roleDefault,
    enabled: p.enabled,
    access: p.access,
    until: p.expiresAt ? businessDateTimeLocal(p.expiresAt, settings.timeZone) : "",
    untilText: p.expiresAt ? format.dateTime(p.expiresAt) : null,
    grantable: p.grantable,
  }));
  // Default for "Give Manager permissions until…": tomorrow at 18:00 business time.
  const tomorrow = businessDateTimeLocal(
    new Date(now.getTime() + 24 * 60 * 60 * 1000),
    settings.timeZone,
  );

  return (
    <div className="flex flex-col gap-4">
      {back}
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="text-lg font-semibold" data-testid="permissions-user">
          {user.name}
        </h2>
        <RoleBadge role={user.role} />
        {!user.isActive && <span className="text-sm text-muted-foreground">(deactivated)</span>}
      </div>
      <p className="text-sm text-muted-foreground">
        Switches start at what a {ROLE_LABELS[user.role]} can do. Turn one on to give an{" "}
        <strong>extra</strong> permission (for good, or until a date and time) or off to{" "}
        <strong>remove</strong> it. Changes apply within a minute, without signing out.
      </p>
      <PermissionsEditor
        userId={user.id}
        userName={user.name}
        roleLabel={ROLE_LABELS[user.role]}
        managerGap={data.permissions.some(
          (p) => p.grantable && !p.enabled && roleCan("MANAGER", p.permission),
        )}
        rows={rows}
        defaultUntil={`${tomorrow.slice(0, 10)}T18:00`}
        minUntil={businessDateTimeLocal(now, settings.timeZone)}
      />
    </div>
  );
}
