import type { PermissionEffect, PrismaClient, Role } from "@prisma/client";
import { formatInTimeZone, fromZonedTime } from "date-fns-tz";

import { logAudit } from "@/lib/audit";
import type { TransactionClient } from "@/lib/counters";
import {
  assertCan,
  isActiveOverride,
  NEVER_GRANTABLE,
  PERMISSIONS,
  ROLE_PERMISSIONS,
  roleCan,
  type Access,
  type Permission,
} from "@/lib/permissions";
import { ActionError } from "@/server/action-runner";

/**
 * Per-user permission overrides (PRD §4.1, Task 9.3): the Owner switches
 * single permissions on ("Extra", optionally until a date/time) or off
 * ("Removed") for one user, on top of their role.
 *
 * - Only users with user.manage (the Owner) — checked here as well as by the action.
 * - Never for an Owner (their role always has everything), so never for yourself.
 * - user.manage and settings.manage can never be given.
 * - Nothing is deleted: back to the role default ends the row (expiresAt = now).
 *   One row per user + permission; the audit log keeps the history.
 * - Every change writes an audit row; expiries don't.
 */

export type OverrideActor = Access & { id: string; ipAddress?: string | null };

/** How a permission stands for one user. */
export type PermissionAccess = "role default" | "extra" | "removed";

export type UserPermission = {
  permission: Permission;
  /** Does the role have it? */
  roleDefault: boolean;
  /** Does the user have it now (role + overrides)? */
  enabled: boolean;
  access: PermissionAccess;
  /** When an extra ends; null = until changed. */
  expiresAt: Date | null;
  /** Can the Owner give it (false: owner-only). */
  grantable: boolean;
};

export type UserPermissions = {
  user: { id: string; name: string; role: Role; isActive: boolean };
  permissions: UserPermission[];
};

/** Longest an extra may run, from now. */
export const MAX_OVERRIDE_DAYS = 365;

const fail = (code: string, message: string, field?: string) =>
  new ActionError(code, message, field);

type ActiveOverride = { permission: string; effect: PermissionEffect; expiresAt: Date | null };

async function activeOverrides(db: PrismaClient | TransactionClient, userId: string, now: Date) {
  const rows = await db.userPermissionOverride.findMany({
    where: { userId },
    select: { permission: true, effect: true, expiresAt: true },
  });
  return new Map<string, ActiveOverride>(
    rows.filter((r) => isActiveOverride(r, now)).map((r) => [r.permission, r]),
  );
}

function describe(
  role: Role,
  permission: Permission,
  override: ActiveOverride | undefined,
): Omit<UserPermission, "grantable"> {
  const roleDefault = roleCan(role, permission);
  // An override that matches the role changes nothing (e.g. after a role change).
  if (override?.effect === "GRANT" && !roleDefault && !NEVER_GRANTABLE.includes(permission)) {
    return {
      permission,
      roleDefault,
      enabled: true,
      access: "extra",
      expiresAt: override.expiresAt,
    };
  }
  if (override?.effect === "REVOKE" && roleDefault) {
    return {
      permission,
      roleDefault,
      enabled: false,
      access: "removed",
      expiresAt: override.expiresAt,
    };
  }
  return { permission, roleDefault, enabled: roleDefault, access: "role default", expiresAt: null };
}

/** Every permission for one user: role default, now, and any extra/removed. */
export async function getUserPermissions(
  db: PrismaClient,
  actor: OverrideActor,
  userId: string,
  now: Date = new Date(),
): Promise<UserPermissions | null> {
  assertCan(actor, "user.manage");
  const user = await db.user.findUnique({
    where: { id: userId },
    select: { id: true, name: true, role: true, isActive: true },
  });
  if (!user) return null;
  const overrides = user.role === "OWNER" ? new Map() : await activeOverrides(db, userId, now);
  return {
    user,
    permissions: PERMISSIONS.map((p) => ({
      ...describe(user.role, p, overrides.get(p)),
      grantable: !NEVER_GRANTABLE.includes(p),
    })),
  };
}

/** "yyyy-MM-ddTHH:mm" in the business time zone → an instant that must be in the next year. */
export function parseUntil(local: string, timeZone: string, now: Date): Date {
  const instant = fromZonedTime(`${local}:00`, timeZone);
  if (
    Number.isNaN(instant.getTime()) ||
    formatInTimeZone(instant, timeZone, "yyyy-MM-dd'T'HH:mm") !== local
  ) {
    throw fail("INVALID_UNTIL", "Choose a valid date and time", "until");
  }
  if (instant.getTime() <= now.getTime()) {
    throw fail("UNTIL_IN_PAST", "Choose a time in the future", "until");
  }
  if (instant.getTime() > now.getTime() + MAX_OVERRIDE_DAYS * 24 * 60 * 60 * 1000) {
    throw fail("UNTIL_TOO_LATE", `Choose a time within ${MAX_OVERRIDE_DAYS} days`, "until");
  }
  return instant;
}

/** The target, locked; refuses Owners (and so yourself — only an Owner can be here). */
async function lockTarget(tx: TransactionClient, actor: OverrideActor, userId: string) {
  const rows = await tx.$queryRaw<{ id: string }[]>`
    SELECT "id" FROM "User" WHERE "id" = ${userId} FOR UPDATE`;
  if (rows.length === 0) throw fail("USER_NOT_FOUND", "That user no longer exists");
  const user = await tx.user.findUniqueOrThrow({
    where: { id: userId },
    select: { id: true, name: true, role: true },
  });
  if (user.id === actor.id) {
    throw fail("SELF_PERMISSIONS", "You can't change your own permissions");
  }
  if (user.role === "OWNER") {
    throw fail("OWNER_PERMISSIONS", "An Owner always has every permission");
  }
  return user;
}

type Target = { effect: PermissionEffect; expiresAt: Date | null } | null;

/** Upsert or end one override so it matches `target` (null = role default). */
async function apply(
  tx: TransactionClient,
  actor: OverrideActor,
  userId: string,
  permission: Permission,
  target: Target,
  now: Date,
) {
  if (target) {
    await tx.userPermissionOverride.upsert({
      where: { userId_permission: { userId, permission } },
      create: { userId, permission, ...target, grantedById: actor.id },
      update: { ...target, grantedById: actor.id },
    });
  } else {
    await tx.userPermissionOverride.updateMany({
      where: { userId, permission, OR: [{ expiresAt: null }, { expiresAt: { gt: now } }] },
      data: { expiresAt: now, grantedById: actor.id },
    });
  }
}

const auditState = (access: PermissionAccess, expiresAt: Date | null) => ({
  access,
  until: expiresAt?.toISOString() ?? null,
});

export type PermissionChange = { permission: Permission; enabled: boolean; until: string };

/**
 * Saves the switches that changed. For each: on and not in the role → Extra
 * (until the given time, or until changed); off and in the role → Removed;
 * same as the role → back to the role default. Returns how many changed.
 */
export async function savePermissionChanges(
  db: PrismaClient,
  actor: OverrideActor,
  input: { userId: string; changes: PermissionChange[] },
  { timeZone, now = new Date() }: { timeZone: string; now?: Date },
): Promise<{ changed: number }> {
  assertCan(actor, "user.manage");
  return db.$transaction(async (tx) => {
    const user = await lockTarget(tx, actor, input.userId);
    const current = await activeOverrides(tx, user.id, now);
    let changed = 0;

    for (const change of input.changes) {
      const { permission } = change;
      const before = describe(user.role, permission, current.get(permission));
      const roleDefault = before.roleDefault;
      let target: Target = null;
      let access: PermissionAccess = "role default";
      if (change.enabled && !roleDefault) {
        if (NEVER_GRANTABLE.includes(permission)) {
          throw fail("NOT_GRANTABLE", "Only the Owner can have this permission", permission);
        }
        let expiresAt: Date | null = null;
        try {
          expiresAt = change.until ? parseUntil(change.until, timeZone, now) : null;
        } catch (error) {
          // Show it under that permission's "Until".
          if (error instanceof ActionError) throw fail(error.code, error.message, permission);
          throw error;
        }
        target = { effect: "GRANT", expiresAt };
        access = "extra";
      } else if (!change.enabled && roleDefault) {
        if (change.until) {
          throw fail("UNTIL_FOR_REMOVED", "An end time is only for extra permissions", permission);
        }
        target = { effect: "REVOKE", expiresAt: null };
        access = "removed";
      }
      const after = { access, expiresAt: target?.expiresAt ?? null };
      if (
        before.access === after.access &&
        before.expiresAt?.getTime() === after.expiresAt?.getTime()
      ) {
        continue;
      }

      await apply(tx, actor, user.id, permission, target, now);
      await logAudit(tx, {
        userId: actor.id,
        action: "UPDATE",
        entityType: "User",
        entityId: user.id,
        before: { permission, ...auditState(before.access, before.expiresAt) },
        after: { permission, ...auditState(after.access, after.expiresAt) },
        ipAddress: actor.ipAddress ?? null,
      });
      changed += 1;
    }
    return { changed };
  });
}

/**
 * "Give Manager permissions until …": everything a Manager has that this
 * user lacks becomes an Extra until that time (a Removed one goes back to the
 * role default). One audit row for the whole shortcut.
 */
export async function giveManagerPermissions(
  db: PrismaClient,
  actor: OverrideActor,
  input: { userId: string; until: string },
  { timeZone, now = new Date() }: { timeZone: string; now?: Date },
): Promise<{ given: Permission[] }> {
  assertCan(actor, "user.manage");
  const expiresAt = parseUntil(input.until, timeZone, now);
  return db.$transaction(async (tx) => {
    const user = await lockTarget(tx, actor, input.userId);
    const current = await activeOverrides(tx, user.id, now);
    const given: Permission[] = [];
    for (const permission of PERMISSIONS) {
      if (!ROLE_PERMISSIONS.MANAGER.has(permission) || NEVER_GRANTABLE.includes(permission)) {
        continue;
      }
      const state = describe(user.role, permission, current.get(permission));
      if (state.enabled) continue;
      await apply(
        tx,
        actor,
        user.id,
        permission,
        state.roleDefault ? null : { effect: "GRANT", expiresAt },
        now,
      );
      given.push(permission);
    }
    if (given.length > 0) {
      await logAudit(tx, {
        userId: actor.id,
        action: "UPDATE",
        entityType: "User",
        entityId: user.id,
        after: { grantedRole: "MANAGER", until: expiresAt.toISOString(), permissions: given },
        ipAddress: actor.ipAddress ?? null,
      });
    }
    return { given };
  });
}

/** Ends every Extra and Removed for this user: back to their role's defaults. */
export async function resetPermissions(
  db: PrismaClient,
  actor: OverrideActor,
  userId: string,
  now: Date = new Date(),
): Promise<{ ended: number }> {
  assertCan(actor, "user.manage");
  return db.$transaction(async (tx) => {
    const user = await lockTarget(tx, actor, userId);
    const current = await activeOverrides(tx, user.id, now);
    const ended = [...current.keys()];
    if (ended.length === 0) return { ended: 0 };
    await tx.userPermissionOverride.updateMany({
      where: { userId: user.id, permission: { in: ended } },
      data: { expiresAt: now, grantedById: actor.id },
    });
    await logAudit(tx, {
      userId: actor.id,
      action: "UPDATE",
      entityType: "User",
      entityId: user.id,
      before: { permissions: ended },
      after: { permissionsReset: true, role: user.role },
      ipAddress: actor.ipAddress ?? null,
    });
    return { ended: ended.length };
  });
}

/** For the Users list: active overrides per user (count, and the earliest end of a temporary one). */
export async function overrideSummaries(db: PrismaClient, now: Date = new Date()) {
  const rows = await db.userPermissionOverride.findMany({
    where: {
      OR: [{ expiresAt: null }, { expiresAt: { gt: now } }],
      user: { role: { not: "OWNER" } },
    },
    select: {
      userId: true,
      permission: true,
      effect: true,
      expiresAt: true,
      user: { select: { role: true } },
    },
  });
  const out = new Map<string, { count: number; until: Date | null }>();
  for (const r of rows) {
    // Only overrides that change something for the user's current role.
    const roleHas = roleCan(r.user.role, r.permission as Permission);
    const effective =
      (r.effect === "GRANT" && !roleHas && !NEVER_GRANTABLE.includes(r.permission as Permission)) ||
      (r.effect === "REVOKE" && roleHas);
    if (!effective) continue;
    const s = out.get(r.userId) ?? { count: 0, until: null };
    s.count += 1;
    if (r.expiresAt && (!s.until || r.expiresAt < s.until)) s.until = r.expiresAt;
    out.set(r.userId, s);
  }
  return out;
}
