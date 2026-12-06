import "server-only";

import type { Role } from "@prisma/client";

import { prisma } from "@/lib/db";
import type { Formatters } from "@/lib/formatters";
import { assertCan, type Access } from "@/lib/permissions";
import { overrideSummaries } from "@/server/users/permission-overrides";

export type UserRow = {
  id: string;
  name: string;
  email: string;
  /** Stored without spaces (0241234567 / +233241234567), or null. */
  phone: string | null;
  role: Role;
  isActive: boolean;
  /** Whether an encrypted copy exists for Show password. Never the copy itself. */
  passwordStored: boolean;
  /** Formatted in the business time zone, or null if never signed in. */
  lastLogin: string | null;
  /** Active permission overrides (Task 9.3): how many, and when the first temporary one ends. */
  customPermissions: { count: number; until: string | null } | null;
};

/** Admin → Users table: active users first, then by name. Never selects password hashes. */
export async function listUsers(access: Access, format: Formatters): Promise<UserRow[]> {
  assertCan(access, "user.manage");
  const users = await prisma.user.findMany({
    orderBy: [{ isActive: "desc" }, { name: "asc" }],
    select: {
      id: true,
      name: true,
      email: true,
      phone: true,
      role: true,
      isActive: true,
      lastLoginAt: true,
      passwordVault: true,
    },
  });
  const overrides = await overrideSummaries(prisma);
  return users.map(({ lastLoginAt, passwordVault, ...u }) => {
    const custom = overrides.get(u.id);
    return {
      ...u,
      passwordStored: passwordVault !== null,
      lastLogin: lastLoginAt ? format.dateTime(lastLoginAt) : null,
      customPermissions: custom
        ? { count: custom.count, until: custom.until ? format.dateTime(custom.until) : null }
        : null,
    };
  });
}
