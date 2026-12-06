import type { PrismaClient } from "@prisma/client";

import { logAudit } from "@/lib/audit";
import { verifyPassword } from "@/lib/password";
import { decryptPassword, getVaultKey } from "@/lib/password-vault";
import { ForbiddenError } from "@/lib/permissions";
import { NOT_STORED_MESSAGE, VAULT_DISABLED_MESSAGE } from "@/lib/validators/users";
import { ActionError } from "@/server/action-runner";
import { getLockout } from "@/server/auth/authenticate";

/**
 * Admin → Users → Show password (Owner only, Activity 7b). The Owner types
 * her own current password; wrong guesses are rate-limited exactly like
 * sign-in (5 per 15 minutes, per Owner + IP, in their own counter so they
 * can't lock her out of signing in). Every view is audited as "Viewed the
 * password of <name>" — never with the password.
 *
 * The decrypted password is returned only from here, to the one dialog that
 * asked. Errors never contain it.
 */

export type ShowPasswordErrorCode =
  | "VAULT_DISABLED"
  | "WRONG_PASSWORD"
  | "RATE_LIMITED"
  | "USER_NOT_FOUND"
  | "OWNER_NOT_STORED"
  | "NOT_STORED"
  | "UNREADABLE";

export class ShowPasswordError extends ActionError {
  override name = "ShowPasswordError";
  constructor(
    override readonly code: ShowPasswordErrorCode,
    message: string,
    field?: "ownerPassword",
  ) {
    super(code, message, field);
  }
}

/** The login-attempt counter for re-entering the Owner's password (not the sign-in one). */
export const showPasswordAttemptKey = (ownerEmail: string) => `show-password:${ownerEmail}`;

export type ShowPasswordInput = { userId: string; ownerPassword: string };

export async function showUserPassword(
  db: PrismaClient,
  actor: { id: string; ipAddress?: string | null },
  input: ShowPasswordInput,
  { now = new Date() }: { now?: Date } = {},
): Promise<{ name: string; password: string }> {
  const key = getVaultKey();
  if (!key) throw new ShowPasswordError("VAULT_DISABLED", VAULT_DISABLED_MESSAGE);

  // Checked against the database, not the session: Owner only, never grantable.
  const owner = await db.user.findUnique({
    where: { id: actor.id },
    select: { email: true, role: true, isActive: true, passwordHash: true },
  });
  if (!owner || !owner.isActive || owner.role !== "OWNER") throw new ForbiddenError("user.manage");

  const attemptKey = showPasswordAttemptKey(owner.email);
  const ipAddress = actor.ipAddress?.trim() || "unknown";
  const record = (outcome: "SUCCESS" | "FAILED" | "BLOCKED") =>
    db.loginAttempt.create({ data: { email: attemptKey, ipAddress, outcome, createdAt: now } });

  const retryAt = await getLockout(db, attemptKey, ipAddress, now);
  if (retryAt) {
    await record("BLOCKED");
    const minutes = Math.max(1, Math.ceil((retryAt.getTime() - now.getTime()) / 60_000));
    throw new ShowPasswordError(
      "RATE_LIMITED",
      `Too many wrong passwords. Try again in ${minutes} minute${minutes === 1 ? "" : "s"}.`,
      "ownerPassword",
    );
  }
  if (!(await verifyPassword(input.ownerPassword, owner.passwordHash))) {
    await record("FAILED");
    throw new ShowPasswordError("WRONG_PASSWORD", "That isn't your password", "ownerPassword");
  }
  await record("SUCCESS");

  const target = await db.user.findUnique({
    where: { id: input.userId },
    select: { id: true, name: true, role: true, passwordVault: true },
  });
  if (!target) throw new ShowPasswordError("USER_NOT_FOUND", "That user no longer exists");
  if (target.role === "OWNER") {
    throw new ShowPasswordError("OWNER_NOT_STORED", "An Owner's password is never stored.");
  }
  if (!target.passwordVault) throw new ShowPasswordError("NOT_STORED", NOT_STORED_MESSAGE);
  const password = decryptPassword(target.passwordVault, target.id, key);
  if (password === null) {
    throw new ShowPasswordError(
      "UNREADABLE",
      "This password can't be read with the current key — reset it to store it again.",
    );
  }

  await logAudit(db, {
    userId: actor.id,
    action: "PASSWORD_VIEW",
    entityType: "User",
    entityId: target.id,
    ipAddress: actor.ipAddress ?? null,
  });
  return { name: target.name, password };
}
