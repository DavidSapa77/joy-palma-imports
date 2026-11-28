"use server";

import { revalidatePath } from "next/cache";
import type { z } from "zod";

import { prisma } from "@/lib/db";
import {
  createUserSchema,
  updateUserSchema,
  userIdSchema,
  type CreateUserInput,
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
    revalidate: () => revalidatePath("/admin/users"),
  });
}

/** Adds a user; returns the temporary password to show once. */
export async function createUserAction(input: CreateUserInput) {
  return run(createUserSchema, input, async (actor, data) => {
    const { user, temporaryPassword } = await createUser(prisma, actor, data);
    return { userId: user.id, name: user.name, email: user.email, temporaryPassword };
  });
}

export async function updateUserAction(input: UpdateUserInput) {
  return run(updateUserSchema, input, async (actor, data) => {
    await updateUser(prisma, actor, data);
    return {};
  });
}

/** New temporary password (shown once); the user must change it at next sign-in. */
export async function resetPasswordAction(input: UserIdInput) {
  return run(userIdSchema, input, async (actor, { userId }) => {
    const { user, temporaryPassword } = await resetUserPassword(prisma, actor, userId);
    return { name: user.name, email: user.email, temporaryPassword };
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
