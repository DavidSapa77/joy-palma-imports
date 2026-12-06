import type { PrismaClient } from "@prisma/client";
import type { JWT } from "next-auth/jwt";

import { needsPasswordChange } from "@/server/auth/authenticate";
import { loadUserAccess } from "@/server/auth/user-access";

/**
 * How often a signed-in session re-reads the user (role, permissions, active,
 * mustChangePassword): a minute. AUTH_RECHECK_MS can shorten it (the E2E server
 * uses a few seconds so tests don't wait a minute).
 */
export const USER_RECHECK_MS = Number(process.env.AUTH_RECHECK_MS) || 60_000;

/**
 * Keeps a session token in step with the database: at most once a minute
 * (or immediately when `force` is set, e.g. after `update()`), re-read the
 * user and their permission overrides. Returns null — which ends the session — when the user was
 * deactivated, no longer exists, or had their password reset by the Owner
 * (sessionVersion went up), so these take effect without a new login.
 */
export async function refreshSessionToken(
  db: PrismaClient,
  token: JWT,
  { force = false, now = Date.now() }: { force?: boolean; now?: number } = {},
): Promise<JWT | null> {
  const due =
    now - (token.checkedAt ?? 0) > USER_RECHECK_MS ||
    // A temporary permission has just ended: re-read right away.
    (token.permissionsUntil != null && now >= token.permissionsUntil) ||
    // Signed in before permissions were in the session.
    !Array.isArray(token.permissions);
  if (!force && !due) return token;

  const user = await db.user.findUnique({
    where: { id: token.id },
    select: {
      name: true,
      email: true,
      role: true,
      isActive: true,
      mustChangePassword: true,
      sessionVersion: true,
    },
  });
  if (!user || !user.isActive) return null;
  // Tokens from before sessionVersion existed count as version 0.
  if (user.sessionVersion !== (token.sessionVersion ?? 0)) return null;
  const access = await loadUserAccess(db, { id: token.id, role: user.role }, new Date(now));

  return {
    ...token,
    name: user.name,
    email: user.email,
    role: user.role,
    permissions: access.permissions,
    permissionsUntil: access.permissionsUntil,
    mustChangePassword: needsPasswordChange(user),
    checkedAt: now,
  };
}
