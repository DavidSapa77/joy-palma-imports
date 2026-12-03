import type { PrismaClient, Role } from "@prisma/client";

import type { TransactionClient } from "@/lib/counters";
import {
  effectivePermissions,
  nextOverrideExpiry,
  type Access,
  type Permission,
} from "@/lib/permissions";

/**
 * A user's effective permissions (role + active overrides, Task 9.3) and when
 * they next change by themselves (the earliest future expiry), so the session
 * can refresh exactly then.
 */
export type UserAccess = Access & {
  permissions: Permission[];
  /** Epoch ms of the next override expiry, or null. */
  permissionsUntil: number | null;
};

export async function loadUserAccess(
  db: PrismaClient | TransactionClient,
  user: { id: string; role: Role },
  now: Date = new Date(),
): Promise<UserAccess> {
  const overrides =
    user.role === "OWNER"
      ? []
      : await db.userPermissionOverride.findMany({
          where: { userId: user.id, OR: [{ expiresAt: null }, { expiresAt: { gt: now } }] },
          select: { permission: true, effect: true, expiresAt: true },
        });
  return {
    role: user.role,
    permissions: effectivePermissions(user.role, overrides, now),
    permissionsUntil: nextOverrideExpiry(overrides, now)?.getTime() ?? null,
  };
}
