import { z } from "zod";

import { PERMISSIONS, ROLES } from "@/lib/permissions";
import { NEW_PASSWORD_MIN_LENGTH, PASSWORD_MAX_LENGTH } from "@/lib/validators/auth";

/** Admin → Users forms (UI spec §4.14). Shared by the dialogs and the server actions. */

/**
 * Login names are made from the first name: "Ama Mensah" → "ama.joypalmaimports@gmail.com".
 * Only a login name: the app never sends email, so it doesn't have to be a real inbox.
 */
export const LOGIN_EMAIL_SUFFIX = ".joypalmaimports@gmail.com";

/** The suggested login email for a name (lower case, letters a–z only), or "" when there are none. */
export function suggestEmail(name: string): string {
  const first = name.trim().split(/\s+/)[0] ?? "";
  const letters = first
    .normalize("NFD") // "Abená" → "Abena"
    .toLowerCase()
    .replace(/[^a-z]/g, "");
  return letters ? `${letters}${LOGIN_EMAIL_SUFFIX}` : "";
}

/** Ghana numbers: 0XXXXXXXXX (10 digits) or +233XXXXXXXXX. Spaces and dashes are ignored. */
export const PHONE_PATTERN = /^(0\d{9}|\+233\d{9})$/;
export const PHONE_MESSAGE = "Enter a Ghana number like 024 123 4567 or +233 24 123 4567";

/** Optional phone: "" → null; otherwise stored without spaces or dashes. */
export const phoneSchema = z
  .string()
  .trim()
  .max(30, PHONE_MESSAGE)
  .transform((v) => v.replace(/[\s-]/g, ""))
  .refine((v) => v === "" || PHONE_PATTERN.test(v), PHONE_MESSAGE)
  .transform((v) => (v === "" ? null : v));

/** A password the Owner types or generates for someone (Add user, Reset password). */
export const userPasswordSchema = z
  .string()
  .min(NEW_PASSWORD_MIN_LENGTH, `Use at least ${NEW_PASSWORD_MIN_LENGTH} characters`)
  .max(PASSWORD_MAX_LENGTH, `Use at most ${PASSWORD_MAX_LENGTH} characters`);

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
  phone: phoneSchema.prefault(""),
  role,
  password: userPasswordSchema,
});
export type CreateUserInput = z.input<typeof createUserSchema>;

export const updateUserSchema = z.object({
  userId,
  name,
  phone: phoneSchema.prefault(""),
  role,
});
export type UpdateUserInput = z.input<typeof updateUserSchema>;

export const userIdSchema = z.object({ userId });
export type UserIdInput = z.input<typeof userIdSchema>;

/** Show password messages, shared by the dialog and the server (Activity 7b). */
export const VAULT_DISABLED_MESSAGE =
  "Showing passwords is turned off: PASSWORD_VAULT_KEY is not set on the server.";
export const NOT_STORED_MESSAGE = "Password not stored — reset it once to make it viewable.";
/** How long a shown password stays on screen. */
export const SHOW_PASSWORD_SECONDS = 60;

/** Show password: the user, and the Owner's own current password to confirm it's her. */
export const showPasswordSchema = z.object({
  userId,
  ownerPassword: z.string().min(1, "Enter your password").max(PASSWORD_MAX_LENGTH),
});
export type ShowPasswordInput = z.input<typeof showPasswordSchema>;

export const resetPasswordSchema = z.object({ userId, password: userPasswordSchema });
export type ResetPasswordInput = z.input<typeof resetPasswordSchema>;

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
