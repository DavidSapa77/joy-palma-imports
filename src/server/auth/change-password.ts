import type { PrismaClient } from "@prisma/client";

import { logAudit } from "@/lib/audit";
import { hashPassword, verifyPassword } from "@/lib/password";
import { ForbiddenError } from "@/lib/permissions";
import { setPasswordSchema } from "@/lib/validators/auth";

export type ChangeOwnPasswordInput = {
  userId: string;
  newPassword: string;
  confirmPassword: string;
  /**
   * Required for a voluntary change (the Account page): proves it is really
   * them at the keyboard. Left out on the forced first-login change, where
   * they have just signed in with the temporary password.
   */
  currentPassword?: string;
  ipAddress?: string | null;
};

export type PasswordField = "currentPassword" | "newPassword" | "confirmPassword";

export type ChangeOwnPasswordResult =
  | { ok: true }
  | {
      ok: false;
      fieldErrors: Partial<Record<PasswordField, string>>;
    };

/**
 * The Owner sets a new password for themselves (forced at the first
 * production sign-in, or voluntary on the Account page). Min 10 characters,
 * must be confirmed, must differ from the current one. Clears
 * mustChangePassword and writes an audit row.
 *
 * Owner only: every other account's password is set by the Owner (Admin →
 * Users → Reset password), so anyone else is refused with ForbiddenError —
 * checked against the database role, not the session.
 */
export async function changeOwnPassword(
  db: PrismaClient,
  input: ChangeOwnPasswordInput,
): Promise<ChangeOwnPasswordResult> {
  const user = await db.user.findUnique({ where: { id: input.userId } });
  if (!user || !user.isActive) throw new Error("User not found or inactive");
  if (user.role !== "OWNER") {
    throw new ForbiddenError(
      "user.manage",
      "MISSING_PERMISSION",
      "Only the owner can change passwords. Ask the owner if you need a new one.",
    );
  }

  const parsed = setPasswordSchema.safeParse(input);
  if (!parsed.success) {
    const fieldErrors: Partial<Record<PasswordField, string>> = {};
    if (input.currentPassword !== undefined && input.currentPassword === "") {
      fieldErrors.currentPassword = "Enter your current password";
    }
    for (const issue of parsed.error.issues) {
      const field = issue.path[0];
      if ((field === "newPassword" || field === "confirmPassword") && !fieldErrors[field]) {
        fieldErrors[field] = issue.message;
      }
    }
    return { ok: false, fieldErrors };
  }

  if (input.currentPassword !== undefined) {
    const current = input.currentPassword;
    if (current === "" || !(await verifyPassword(current, user.passwordHash))) {
      return {
        ok: false,
        fieldErrors: {
          currentPassword:
            current === "" ? "Enter your current password" : "That isn't your current password",
        },
      };
    }
  }

  if (await verifyPassword(parsed.data.newPassword, user.passwordHash)) {
    return {
      ok: false,
      fieldErrors: { newPassword: "Choose a password you haven't used for this account" },
    };
  }

  const passwordHash = await hashPassword(parsed.data.newPassword);
  await db.$transaction(async (tx) => {
    await tx.user.update({
      where: { id: user.id },
      // Owners only, whose password is never in the vault: keep it that way.
      data: { passwordHash, passwordVault: null, mustChangePassword: false },
    });
    await logAudit(tx, {
      userId: user.id,
      action: "UPDATE",
      entityType: "User",
      entityId: user.id,
      before: { mustChangePassword: user.mustChangePassword },
      after: { mustChangePassword: false, passwordChanged: true },
      ipAddress: input.ipAddress ?? null,
    });
  });
  return { ok: true };
}
