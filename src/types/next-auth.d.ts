import type { Role } from "@prisma/client";
import type { DefaultSession } from "next-auth";

import type { Permission } from "@/lib/permissions";

/** Fields our session/JWT carry, shared by the augmentations below. */
type AppUserFields = {
  role: Role;
  /** Effective permissions: role + active per-user overrides (Task 9.3). */
  permissions: readonly Permission[];
  mustChangePassword: boolean;
};

declare module "next-auth" {
  /** What `authorize()` returns. */
  interface User extends AppUserFields {
    id: string;
    name: string;
    email: string;
    permissionsUntil: number | null;
    sessionVersion: number;
  }

  interface Session {
    user: AppUserFields & {
      id: string;
      name: string;
      email: string;
    } & Omit<DefaultSession["user"], "id" | "name" | "email">;
  }
}

// next-auth/jwt re-exports this module; augment the original so the types merge.
declare module "@auth/core/jwt" {
  interface JWT extends AppUserFields {
    id: string;
    name: string;
    email: string;
    /** Epoch ms when the user row was last re-checked against the database. */
    checkedAt: number;
    /** Epoch ms when a temporary permission ends (re-check then), or null. */
    permissionsUntil: number | null;
    /** User.sessionVersion at sign-in; a different value in the database ends the session. Absent on older tokens. */
    sessionVersion?: number;
  }
}
