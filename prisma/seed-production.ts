/**
 * Production seed — `pnpm db:seed:production` (docs/DEPLOYMENT.md, step 7).
 *
 * Only creates or updates the Settings row and the first OWNER account:
 * never demo users, products, sales or anything else. Run it once, after the
 * first deploy has created the tables.
 *
 * Where its settings come from: the file `.env.production-seed` (or the file
 * given with `--env-file <path>`) — never `.env`, so it can't pick up your
 * development settings by mistake. The file wins over variables already set in
 * the environment; without a file, the environment is used (e.g. a CI job).
 *
 *   DIRECT_URL (or DATABASE_URL)  the production database (Neon direct string)
 *   SEED_OWNER_EMAIL              the Owner's email (their sign-in)
 *   SEED_OWNER_PASSWORD           a temporary password, at least 10 characters
 *   SEED_OWNER_NAME               optional display name (default "Joy Palma")
 *
 * Refuses to run if SEED_DEMO is set to anything but "false". The Owner is
 * created with "must change password", so the temporary password stops
 * working at the first sign-in. If the Owner already exists, nothing about
 * the account changes except that it stays an active Owner.
 */
import { existsSync, readFileSync } from "node:fs";
import { parseEnv } from "node:util";

import { NEW_PASSWORD_MIN_LENGTH } from "@/lib/validators/auth";

import { upsertOwner, upsertSettings } from "./seed-owner";

const DEFAULT_ENV_FILE = ".env.production-seed";
const HINT = `Add it to ${DEFAULT_ENV_FILE} (see docs/DEPLOYMENT.md).`;

function envFileFromArgs(argv: string[]): { path: string; explicit: boolean } {
  const index = argv.findIndex((a) => a === "--env-file" || a.startsWith("--env-file="));
  if (index === -1) return { path: DEFAULT_ENV_FILE, explicit: false };
  const arg = argv[index]!;
  const path = arg.includes("=") ? arg.slice(arg.indexOf("=") + 1) : argv[index + 1];
  if (!path) throw new Error("--env-file needs a file name.");
  return { path, explicit: true };
}

/** "ep-cool-name-123.eu-central-1.aws.neon.tech / neondb" — no user or password. */
function describeDatabase(url: string): string {
  try {
    const u = new URL(url);
    return `${u.hostname}${u.port ? `:${u.port}` : ""} / ${u.pathname.replace(/^\//, "")}`;
  } catch {
    throw new Error("The database URL isn't a valid postgresql:// connection string.");
  }
}

async function main() {
  const envFile = envFileFromArgs(process.argv.slice(2));
  // A copy of the environment *before* Prisma Client is loaded: importing it
  // quietly adds the values from .env (the development database and Owner).
  // That's why @prisma/client is imported further down, not at the top.
  const env: Record<string, string | undefined> = { ...process.env };
  if (existsSync(envFile.path)) {
    Object.assign(env, parseEnv(readFileSync(envFile.path, "utf8")));
    console.log(`• Settings read from ${envFile.path}`);
  } else if (envFile.explicit) {
    throw new Error(`${envFile.path} doesn't exist.`);
  }

  const demo = env.SEED_DEMO?.trim().toLowerCase();
  if (demo && demo !== "false") {
    throw new Error(
      `Refusing to run: SEED_DEMO is "${env.SEED_DEMO}". The production seed never creates demo ` +
        `data — remove SEED_DEMO or set it to "false".`,
    );
  }

  const url = env.DIRECT_URL?.trim() || env.DATABASE_URL?.trim();
  if (!url) throw new Error(`DIRECT_URL is not set. ${HINT}`);
  console.log(`• Database: ${describeDatabase(url)}`);

  const { Prisma, PrismaClient } = await import("@prisma/client");
  const prisma = new PrismaClient({ datasourceUrl: url });
  try {
    try {
      await prisma.setting.count();
    } catch (error) {
      // P2021: table doesn't exist. Anything else (wrong password, no network) as it is.
      const noTables =
        error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2021";
      if (!noTables) throw error;
      throw new Error(
        "The database has no tables yet. Deploy once on Vercel first (its build runs " +
          "`prisma migrate deploy`), or run `pnpm exec prisma migrate deploy` with DIRECT_URL set.",
      );
    }
    await upsertSettings(prisma);
    console.log("✓ Settings ready");
    await upsertOwner(prisma, env, {
      mustChangePassword: true,
      hint: HINT,
      minLength: NEW_PASSWORD_MIN_LENGTH, // as for any password a user chooses
    });

    const users = await prisma.user.count();
    console.log(`✓ Done. ${users} user account${users === 1 ? "" : "s"} in this database.`);
    console.log(
      `  Next: sign in as the Owner and choose a new password. Then delete ${DEFAULT_ENV_FILE} ` +
        "(it holds the database password).",
    );
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((error: unknown) => {
  console.error(`✗ ${error instanceof Error ? error.message : String(error)}`);
  process.exitCode = 1;
});
