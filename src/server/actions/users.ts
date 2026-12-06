"use server";

import { revalidatePath } from "next/cache";
import type { z } from "zod";

import { prisma } from "@/lib/db";
import {
  createUserSchema,
  giveManagerPermissionsSchema,
  resetPasswordSchema,
  savePermissionsSchema,
  showPasswordSchema,
  updateUserSchema,
  userIdSchema,
  type CreateUserInput,
  type GiveManagerPermissionsInput,
  type ResetPasswordInput,
  type SavePermissionsInput,
  type ShowPasswordInput,
  type UpdateUserInput,
  type UserIdInput,
} from "@/lib/validators/users";
import { runAction, type Actor, type ActionResult } from "@/server/action-runner";
import {
  createUser,
  deactivateUser,
  reactivateUser,
  resetUserPassword,
  updateUser,
} from "@/server/users/manage-users";
import {
  giveManagerPermissions,
  resetPermissions,
  savePermissionChanges,
} from "@/server/users/permission-overrides";
import { getSettings } from "@/server/queries/settings";
import { showUserPassword } from "@/server/users/password-vault";

/**
 * Admin → Users server actions (UI spec §4.14). Each one:
 * session + requirePermission("user.manage") → Zod → transaction with guards
 * and audit row (server/users/manage-users.ts) → revalidatePath.
 */

export type UserActionResult<T extends object = object> = ActionResult<T>;

function run<S extends z.ZodType, T extends object>(
  schema: S,
  input: unknown,
  body: (actor: Actor, data: z.output<S>) => Promise<T>,
) {
  return runAction({
    permission: "user.manage",
    schema,
    input,
    body,
    // "layout": the list and each user's Permissions page.
    revalidate: () => revalidatePath("/admin/users", "layout"),
  });
}

/** Adds a user with the password the Owner typed or generated (they hand it over). */
export async function createUserAction(input: CreateUserInput) {
  return run(createUserSchema, input, async (actor, data) => {
    const { user } = await createUser(prisma, actor, data);
    return { userId: user.id, name: user.name, email: user.email };
  });
}

export async function updateUserAction(input: UpdateUserInput) {
  return run(updateUserSchema, input, async (actor, data) => {
    await updateUser(prisma, actor, data);
    return {};
  });
}

/** Sets the password the Owner typed or generated; the user's sessions end. */
export async function resetPasswordAction(input: ResetPasswordInput) {
  return run(resetPasswordSchema, input, async (actor, { userId, password }) => {
    const user = await resetUserPassword(prisma, actor, userId, password);
    return { name: user.name, email: user.email };
  });
}

/**
 * Show password (Owner only): after the Owner re-enters her own password,
 * returns the staff member's password to this one dialog, and audits the view.
 * Nothing is revalidated: no page shows it.
 */
export async function showPasswordAction(input: ShowPasswordInput) {
  return runAction({
    permission: "user.manage",
    schema: showPasswordSchema,
    input,
    body: (actor, data) => showUserPassword(prisma, actor, data),
    revalidate: () => {},
  });
}

export async function deactivateUserAction(input: UserIdInput) {
  return run(userIdSchema, input, async (actor, { userId }) => {
    await deactivateUser(prisma, actor, userId);
    return {};
  });
}

export async function reactivateUserAction(input: UserIdInput) {
  return run(userIdSchema, input, async (actor, { userId }) => {
    await reactivateUser(prisma, actor, userId);
    return {};
  });
}

// ---------------------------------------------------------------------------
// Per-user permissions (Task 9.3): Owner only (user.manage, never grantable).

/** Saves the switches that changed on a user's Permissions page. */
export async function savePermissionsAction(input: SavePermissionsInput) {
  return run(savePermissionsSchema, input, async (actor, data) => {
    const { timeZone } = await getSettings();
    return savePermissionChanges(prisma, actor, data, { timeZone });
  });
}

/** "Give Manager permissions until …". */
export async function giveManagerPermissionsAction(input: GiveManagerPermissionsInput) {
  return run(giveManagerPermissionsSchema, input, async (actor, data) => {
    const { timeZone } = await getSettings();
    const { given } = await giveManagerPermissions(prisma, actor, data, { timeZone });
    return { given: given.length };
  });
}

/** Back to the role's default permissions. */
export async function resetPermissionsAction(input: UserIdInput) {
  return run(userIdSchema, input, async (actor, { userId }) =>
    resetPermissions(prisma, actor, userId),
  );
}
