/**
 * The part of the seed every database needs: the Settings row and the first
 * Owner account. Shared by `pnpm db:seed` (prisma/seed.ts, development) and
 * `pnpm db:seed:production` (prisma/seed-production.ts).
 */
import type { PrismaClient } from "@prisma/client";

import { hashPassword, MIN_PASSWORD_LENGTH } from "@/lib/password";

type Env = Record<string, string | undefined>;

export function requireEnv(
  env: Env,
  name: string,
  hint = "Fill it in .env before seeding.",
): string {
  const value = env[name]?.trim();
  if (!value) throw new Error(`${name} is not set. ${hint}`);
  return value;
}

/** Creates the Settings row with its defaults; never overwrites what the Owner changed in the app. */
export async function upsertSettings(prisma: PrismaClient) {
  return prisma.setting.upsert({ where: { id: 1 }, create: { id: 1 }, update: {} });
}

/**
 * Creates the Owner from SEED_OWNER_EMAIL / SEED_OWNER_PASSWORD (/ SEED_OWNER_NAME).
 * If that account already exists it is kept an active Owner and its password
 * is left unchanged (the Owner may have changed it in the app since).
 * `mustChangePassword`: production makes the Owner choose a new password at
 * first sign-in, so the one in the environment variables stops working.
 */
export async function upsertOwner(
  prisma: PrismaClient,
  env: Env,
  {
    mustChangePassword = false,
    hint,
    minLength = MIN_PASSWORD_LENGTH,
  }: { mustChangePassword?: boolean; hint?: string; minLength?: number } = {},
) {
  const email = requireEnv(env, "SEED_OWNER_EMAIL", hint).toLowerCase();
  const password = requireEnv(env, "SEED_OWNER_PASSWORD", hint);
  if (password.length < minLength) {
    throw new Error(`SEED_OWNER_PASSWORD must be at least ${minLength} characters.`);
  }

  const existing = await prisma.user.findUnique({ where: { email } });
  if (existing) {
    const owner = await prisma.user.update({
      where: { id: existing.id },
      data: { role: "OWNER", isActive: true },
    });
    console.log("✓ Owner account already exists (password left unchanged)");
    return owner;
  }

  const owner = await prisma.user.create({
    data: {
      name: env.SEED_OWNER_NAME?.trim() || "Joy Palma",
      email,
      passwordHash: await hashPassword(password),
      role: "OWNER",
      mustChangePassword,
    },
  });
  console.log(
    mustChangePassword
      ? "✓ Owner account created (a new password must be chosen at first sign-in)"
      : "✓ Owner account created",
  );
  return owner;
}
