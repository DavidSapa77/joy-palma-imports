import { z } from "zod";

import { PERMISSIONS, ROLES } from "@/lib/permissions";

/** Admin → Users forms (UI spec §4.14). Shared by the dialogs and the server actions. */

const name = z
  .string()
  .trim()
  .min(1, "Enter the person's name")
  .max(100, "Use at most 100 characters");

const role = z.enum(ROLES, { message: "Choose a role" });

const userId = z.string().min(1).max(64);

export const createUserSchema = z.object({
  name,
  email: z
    .string()
    .trim()
    .toLowerCase()
    .pipe(z.email("Enter a valid email address").max(254, "Use at most 254 characters")),
  role,
});
export type CreateUserInput = z.input<typeof createUserSchema>;

export const updateUserSchema = z.object({ userId, name, role });
export type UpdateUserInput = z.input<typeof updateUserSchema>;

export const userIdSchema = z.object({ userId });
export type UserIdInput = z.input<typeof userIdSchema>;

// ---------------------------------------------------------------------------
// Per-user permissions (Admin → Users → user → Permissions, Task 9.3)

/** "yyyy-MM-ddTHH:mm" (a datetime-local value, business time zone) or "" for no end. */
const until = z
  .string()
  .trim()
  .regex(/^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2})?$/, "Choose a valid date and time");

export const savePermissionsSchema = z.object({
  userId,
  /** Only the switches that differ from what the page showed. */
  changes: z
    .array(
      z.object({
        permission: z.enum(PERMISSIONS),
        enabled: z.boolean(),
        until,
      }),
    )
    .min(1, "Nothing to save")
    .max(PERMISSIONS.length),
});
export type SavePermissionsInput = z.input<typeof savePermissionsSchema>;

export const giveManagerPermissionsSchema = z.object({
  userId,
  until: until.refine((v) => v !== "", "Choose until when"),
});
export type GiveManagerPermissionsInput = z.input<typeof giveManagerPermissionsSchema>;
