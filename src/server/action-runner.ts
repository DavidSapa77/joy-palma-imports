import "server-only";

import { headers } from "next/headers";
import type { z } from "zod";

import { clientIp } from "@/lib/auth";
import {
  ForbiddenError,
  UnauthenticatedError,
  type Access,
  type Permission,
} from "@/lib/permissions";
import { requirePermission } from "@/lib/permissions.server";

/**
 * Shared skeleton for server actions (docs/PLAN.md conventions):
 * session + requirePermission → Zod → body (transaction + audit) → revalidate.
 *
 * Expected failures come back as `{ ok: false, error, fieldErrors? }` so
 * forms can show them; anything else is a bug and is re-thrown.
 */

/**
 * A problem with one line of a multi-line form (e.g. a sale): which product,
 * what is wrong, and how many are available now when that is the problem.
 */
export type LineError = { productId: string; message: string; available?: number };

/** A business-rule failure meant for the user (e.g. "That name is already used"). */
export class ActionError extends Error {
  override name = "ActionError";
  constructor(
    readonly code: string,
    message: string,
    /** Form field the message belongs to, if any. */
    readonly field?: string,
    /** Per-line problems, for forms with product lines. */
    readonly lineErrors?: LineError[],
  ) {
    super(message);
  }
}

export type FieldErrors = Partial<Record<string, string>>;
export type ActionFailure = {
  ok: false;
  error: string;
  fieldErrors?: FieldErrors;
  lineErrors?: LineError[];
};
export type ActionResult<T extends object = object> = ({ ok: true } & T) | ActionFailure;

/** The signed-in user an action runs as: role and effective permissions (role + overrides). */
export type Actor = Access & { id: string; ipAddress: string | null };

export function validationFailure(error: z.ZodError): ActionFailure {
  const fieldErrors: FieldErrors = {};
  for (const issue of error.issues) {
    const field = String(issue.path[0] ?? "form");
    fieldErrors[field] ??= issue.message;
  }
  return { ok: false, error: "Check the highlighted fields", fieldErrors };
}

/** Maps expected errors to a failure result; null for anything unexpected. */
export function knownFailure(error: unknown): ActionFailure | null {
  if (error instanceof ActionError) {
    return {
      ok: false,
      error: error.message,
      fieldErrors: error.field ? { [error.field]: error.message } : undefined,
      ...(error.lineErrors?.length ? { lineErrors: error.lineErrors } : {}),
    };
  }
  if (error instanceof ForbiddenError || error instanceof UnauthenticatedError) {
    return { ok: false, error: error.message };
  }
  return null;
}

export async function runAction<S extends z.ZodType, T extends object>(options: {
  permission: Permission;
  schema: S;
  input: unknown;
  body: (actor: Actor, data: z.output<S>) => Promise<T>;
  revalidate: () => void;
}): Promise<ActionResult<T>> {
  try {
    const session = await requirePermission(options.permission);
    const parsed = options.schema.safeParse(options.input);
    if (!parsed.success) return validationFailure(parsed.error);

    const actor: Actor = {
      id: session.user.id,
      role: session.user.role,
      permissions: session.user.permissions,
      ipAddress: clientIp(await headers()),
    };
    const result = await options.body(actor, parsed.data);
    options.revalidate();
    return { ok: true, ...result };
  } catch (error) {
    const failure = knownFailure(error);
    if (failure) return failure;
    throw error;
  }
}
