"use client";

import { createContext, useContext, type ReactNode } from "react";

import { can, type Access, type Permission } from "@/lib/permissions";

/**
 * Client-side permission checks, for showing/hiding UI only (UI spec §1.4:
 * buttons a user can't use are hidden). The server always re-checks with
 * requirePermission — never rely on this for security.
 *
 * The signed-in user's role and effective permissions (role + per-user
 * overrides, refreshed with the session) are passed down once from the app layout:
 *   <PermissionsProvider access={accessOf(session.user)}>…</PermissionsProvider>
 */
const AccessContext = createContext<Access | null>(null);

export function PermissionsProvider({
  access,
  children,
}: {
  access: Access | null;
  children: ReactNode;
}) {
  return <AccessContext.Provider value={access}>{children}</AccessContext.Provider>;
}

/** The current user's role and effective permissions (null outside a provider). */
export function useAccess(): Access | null {
  return useContext(AccessContext);
}

/** True if the current user has the permission (false outside a provider). */
export function useCan(permission: Permission): boolean {
  return can(useContext(AccessContext), permission);
}

/** Renders children only if the current user has the permission. */
export function Can({
  perm,
  children,
  fallback = null,
}: {
  perm: Permission;
  children: ReactNode;
  fallback?: ReactNode;
}) {
  return useCan(perm) ? children : fallback;
}
