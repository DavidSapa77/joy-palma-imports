import { spawnSync } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import { PrismaClient } from "@prisma/client";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { verifyPassword } from "@/lib/password";

import { DEMO_USERS } from "../../prisma/seed-data";

import { getTestDatabaseUrl } from "./test-env";

/**
 * `pnpm db:seed:production` (prisma/seed-production.ts, Task 11.1), run as
 * the real command against the test database: only Settings + the Owner,
 * never demo data; refuses with SEED_DEMO; reads only its own env file.
 */

const url = getTestDatabaseUrl();
const prisma = new PrismaClient({ datasourceUrl: url });
const tag = Date.now().toString(36);
const ownerEmail = `prod-owner-${tag}@test.local`;
let dir: string;

/** Runs the seed with a minimal environment (nothing from .env) and the given env file. */
async function runSeed(fileVars: Record<string, string>, extraEnv: Record<string, string> = {}) {
  const file = path.join(dir, `seed-${Math.random().toString(36).slice(2)}.env`);
  await writeFile(
    file,
    Object.entries(fileVars)
      .map(([k, v]) => `${k}="${v}"`)
      .join("\n"),
  );
  const env: NodeJS.ProcessEnv = { NODE_ENV: "production", ...extraEnv };
  for (const key of ["PATH", "Path", "SystemRoot", "TEMP", "TMP", "HOME", "USERPROFILE"]) {
    if (process.env[key]) env[key] = process.env[key]!;
  }
  const result = spawnSync(
    process.execPath,
    ["--import", "tsx", "prisma/seed-production.ts", "--env-file", file],
    { env, encoding: "utf8", timeout: 60_000 },
  );
  return { status: result.status, output: `${result.stdout}${result.stderr}` };
}

const owner = () => prisma.user.findUnique({ where: { email: ownerEmail } });

beforeAll(async () => {
  dir = await mkdtemp(path.join(tmpdir(), "jpi-prod-seed-"));
});

afterAll(async () => {
  await prisma.user.updateMany({ where: { email: ownerEmail }, data: { isActive: false } });
  await prisma.$disconnect();
  await rm(dir, { recursive: true, force: true });
});

describe("production seed", () => {
  const vars = {
    DIRECT_URL: url,
    SEED_OWNER_EMAIL: ownerEmail.toUpperCase(),
    SEED_OWNER_PASSWORD: "temporary-pass-123",
    SEED_OWNER_NAME: "Prod Owner",
  };

  it("refuses to run when SEED_DEMO is true (from the file or the environment)", async () => {
    for (const [file, env] of [
      [{ ...vars, SEED_DEMO: "true" }, {}],
      [vars, { SEED_DEMO: "TRUE" }],
      [vars, { SEED_DEMO: "yes" }],
    ] as const) {
      const run = await runSeed(file, env);
      expect(run.status).not.toBe(0);
      expect(run.output).toContain("Refusing to run: SEED_DEMO");
    }
    expect(await owner()).toBeNull();
  });

  it("refuses without a database or owner details", async () => {
    const noDb = await runSeed({ SEED_OWNER_EMAIL: ownerEmail, SEED_OWNER_PASSWORD: "x" });
    expect(noDb.status).not.toBe(0);
    expect(noDb.output).toContain("DIRECT_URL is not set");

    const shortPassword = await runSeed({ ...vars, SEED_OWNER_PASSWORD: "short" });
    expect(shortPassword.status).not.toBe(0);
    expect(shortPassword.output).toContain("at least 10 characters");
    expect(await owner()).toBeNull();
  });

  it("creates only the Settings row and the Owner, who must change the password", async () => {
    const before = {
      users: await prisma.user.count(),
      products: await prisma.product.count(),
      sales: await prisma.sale.count(),
      categories: await prisma.category.count(),
      requests: await prisma.customerRequest.count(),
    };
    // The file wins over the environment (and over .env, which Prisma Client loads).
    const run = await runSeed(
      { ...vars, SEED_DEMO: "false" },
      {
        SEED_OWNER_EMAIL: `env-owner-${tag}@test.local`,
        SEED_OWNER_PASSWORD: "from-the-environment",
        DIRECT_URL: "postgresql://nobody:nothing@127.0.0.1:1/wrong",
      },
    );
    expect(run.output).toContain("✓ Owner account created");
    expect(run.status).toBe(0);
    // Shows which database (host / name), never the password.
    expect(run.output).toMatch(/Database: [^\s]+ \/ \w+/);
    expect(run.output).not.toContain(new URL(url).password || "\u0000");

    const created = await owner();
    expect(created).toMatchObject({
      name: "Prod Owner",
      role: "OWNER",
      isActive: true,
      mustChangePassword: true,
    });
    expect(await verifyPassword("temporary-pass-123", created!.passwordHash)).toBe(true);
    expect(await prisma.setting.findUnique({ where: { id: 1 } })).not.toBeNull();

    expect({
      users: await prisma.user.count(),
      products: await prisma.product.count(),
      sales: await prisma.sale.count(),
      categories: await prisma.category.count(),
      requests: await prisma.customerRequest.count(),
    }).toEqual({ ...before, users: before.users + 1 });
    const demoEmails = DEMO_USERS.map((u) => u.email);
    expect(await prisma.user.count({ where: { email: { in: demoEmails } } })).toBe(0);
    expect(await prisma.user.count({ where: { email: `env-owner-${tag}@test.local` } })).toBe(0);
  });

  it("is safe to run again: keeps the Owner's own password and the settings", async () => {
    await prisma.user.update({
      where: { email: ownerEmail },
      data: { role: "MANAGER", isActive: false },
    });
    const settings = await prisma.setting.findUniqueOrThrow({ where: { id: 1 } });
    const run = await runSeed({ ...vars, SEED_OWNER_PASSWORD: "another-password-456" });
    expect(run.status).toBe(0);
    expect(run.output).toContain("already exists (password left unchanged)");
    const again = await owner();
    expect(again).toMatchObject({ role: "OWNER", isActive: true });
    expect(await verifyPassword("temporary-pass-123", again!.passwordHash)).toBe(true);
    expect(await prisma.setting.findUniqueOrThrow({ where: { id: 1 } })).toEqual(settings);
  });
});
