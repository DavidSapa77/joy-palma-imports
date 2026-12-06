import type { PrismaClient, Role } from "@prisma/client";

import { logAudit } from "@/lib/audit";
import { DUMMY_PASSWORD_HASH, hashPassword, needsRehash, verifyPassword } from "@/lib/password";
import type { Permission } from "@/lib/permissions";
import { loadUserAccess } from "@/server/auth/user-access";

/**
 * Credential check behind the Auth.js Credentials provider.
 *
 * - Email is compared lower-cased.
 * - Unknown email and wrong password give the same result (and take the same
 *   time: a dummy hash is checked), so the response never hints which it was.
 * - Rate limit: after 5 failed attempts for the same email + IP within 15
 *   minutes, further attempts are refused until the oldest of those failures
 *   is 15 minutes old. A successful login resets the count. Attempts are stored
 *   in LoginAttempt, so the limit survives restarts.
 * - Every attempt writes an AuditLog row (LOGIN or LOGIN_FAILED).
 * - A password hash made with an older bcrypt cost is re-hashed at the current
 *   cost on a successful login (lib/password.ts BCRYPT_ROUNDS).
 */

export const LOGIN_MAX_FAILURES = 5;
export const LOGIN_WINDOW_MS = 15 * 60_000;

export type AuthenticatedUser = {
  id: string;
  name: string;
  email: string;
  role: Role;
  /** Effective permissions (role + overrides) and when a temporary one ends. */
  permissions: Permission[];
  permissionsUntil: number | null;
  mustChangePassword: boolean;
  /** Ties the session to this password: an Owner reset raises it and ends older sessions. */
  sessionVersion: number;
};

/**
 * Only the Owner is ever sent to /set-password (first production sign-in).
 * Other accounts are managed by the Owner, so a leftover flag never applies.
 */
export function needsPasswordChange(user: { role: Role; mustChangePassword: boolean }): boolean {
  return user.role === "OWNER" && user.mustChangePassword;
}

export type AuthFailureReason = "INVALID_CREDENTIALS" | "INACTIVE" | "RATE_LIMITED";

export type AuthResult =
  { ok: true; user: AuthenticatedUser } | { ok: false; reason: AuthFailureReason; retryAt?: Date };

export type AuthenticateInput = {
  email: string;
  password: string;
  ipAddress?: string | null;
  now?: Date;
};

/** When the email+IP may try again, or null if not rate-limited. */
export async function getLockout(
  db: PrismaClient,
  email: string,
  ipAddress: string,
  now: Date = new Date(),
): Promise<Date | null> {
  const windowStart = new Date(now.getTime() - LOGIN_WINDOW_MS);
  const lastSuccess = await db.loginAttempt.findFirst({
    where: { email, ipAddress, outcome: "SUCCESS", createdAt: { gte: windowStart } },
    orderBy: { createdAt: "desc" },
    select: { createdAt: true },
  });
  const since = lastSuccess ? lastSuccess.createdAt : windowStart;
  const failures = await db.loginAttempt.findMany({
    where: { email, ipAddress, outcome: "FAILED", createdAt: { gt: since, lte: now } },
    orderBy: { createdAt: "desc" },
    take: LOGIN_MAX_FAILURES,
    select: { createdAt: true },
  });
  if (failures.length < LOGIN_MAX_FAILURES) return null;
  // Unlocks when the oldest of the last 5 failures leaves the window.
  const oldest = failures[failures.length - 1]!.createdAt;
  return new Date(oldest.getTime() + LOGIN_WINDOW_MS);
}

export async function authenticate(
  db: PrismaClient,
  input: AuthenticateInput,
): Promise<AuthResult> {
  const now = input.now ?? new Date();
  const email = input.email.trim().toLowerCase();
  const ipAddress = input.ipAddress?.trim() || "unknown";

  const recordFailure = (outcome: "FAILED" | "BLOCKED", reason: string, userId: string | null) =>
    db.$transaction([
      db.loginAttempt.create({ data: { email, ipAddress, outcome, createdAt: now } }),
      logAudit(db, {
        userId,
        action: "LOGIN_FAILED",
        entityType: "User",
        entityId: userId,
        after: { email, reason },
        ipAddress,
      }),
    ]);

  const retryAt = await getLockout(db, email, ipAddress, now);
  if (retryAt) {
    await recordFailure("BLOCKED", "RATE_LIMITED", null);
    return { ok: false, reason: "RATE_LIMITED", retryAt };
  }

  const user = await db.user.findUnique({ where: { email } });
  // Unknown emails check a dummy hash, so they take as long as a wrong password.
  const passwordOk = await verifyPassword(
    input.password,
    user?.passwordHash ?? DUMMY_PASSWORD_HASH,
  );

  if (!user || !passwordOk) {
    await recordFailure("FAILED", user ? "WRONG_PASSWORD" : "UNKNOWN_EMAIL", user?.id ?? null);
    return { ok: false, reason: "INVALID_CREDENTIALS" };
  }
  if (!user.isActive) {
    await recordFailure("FAILED", "INACTIVE", user.id);
    return { ok: false, reason: "INACTIVE" };
  }

  const rehashed = needsRehash(user.passwordHash) ? await hashPassword(input.password) : undefined;
  await db.$transaction([
    db.loginAttempt.create({ data: { email, ipAddress, outcome: "SUCCESS", createdAt: now } }),
    db.user.update({
      where: { id: user.id },
      data: { lastLoginAt: now, ...(rehashed && { passwordHash: rehashed }) },
    }),
    logAudit(db, {
      userId: user.id,
      action: "LOGIN",
      entityType: "User",
      entityId: user.id,
      ipAddress,
    }),
  ]);

  const access = await loadUserAccess(db, user, now);
  return {
    ok: true,
    user: {
      id: user.id,
      name: user.name,
      email: user.email,
      role: user.role,
      permissions: access.permissions,
      permissionsUntil: access.permissionsUntil,
      mustChangePassword: needsPasswordChange(user),
      sessionVersion: user.sessionVersion,
    },
  };
}
