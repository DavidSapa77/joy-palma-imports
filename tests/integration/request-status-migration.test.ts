import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";

import { PrismaClient } from "@prisma/client";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { getTestDatabaseUrl } from "./test-env";

/**
 * The request-status migration (client decision, Dec 2026) run against
 * old-style data in a scratch schema of the test database: every row keeps
 * its status under the new name (OPEN → Pending, FULFILLED → Now in stock,
 * DISMISSED → Not available), nothing is lost, and old requests count as seen.
 */

const MIGRATION = "prisma/migrations/20261205120000_request_replies/migration.sql";
const schema = `mig_${randomUUID().slice(0, 8)}`;
let prisma: PrismaClient;

/** The migration's statements (comments dropped; one statement per ";" line end). */
function statements(): string[] {
  return readFileSync(MIGRATION, "utf8")
    .split("\n")
    .filter((line) => !line.trim().startsWith("--"))
    .join("\n")
    .split(/;\s*$/m)
    .map((s) => s.trim())
    .filter(Boolean);
}

beforeAll(async () => {
  prisma = new PrismaClient({ datasourceUrl: getTestDatabaseUrl() });
  await prisma.$transaction(async (tx) => {
    await tx.$executeRawUnsafe(`CREATE SCHEMA "${schema}"`);
    await tx.$executeRawUnsafe(`SET LOCAL search_path TO "${schema}"`);
    // The tables as they were before the migration (only what it touches).
    await tx.$executeRawUnsafe(
      `CREATE TYPE "RequestStatus" AS ENUM ('OPEN', 'FULFILLED', 'DISMISSED')`,
    );
    await tx.$executeRawUnsafe(`CREATE TABLE "User" ("id" TEXT PRIMARY KEY)`);
    await tx.$executeRawUnsafe(`CREATE TABLE "CustomerRequest" (
      "id" TEXT PRIMARY KEY,
      "itemName" TEXT NOT NULL,
      "status" "RequestStatus" NOT NULL DEFAULT 'OPEN',
      "requestedAt" TIMESTAMP(3) NOT NULL,
      "loggedById" TEXT NOT NULL REFERENCES "User"("id"))`);
    await tx.$executeRawUnsafe(`INSERT INTO "User" VALUES ('u1')`);
    await tx.$executeRawUnsafe(`INSERT INTO "CustomerRequest" VALUES
      ('r1', 'Rice cooker', 'OPEN', '2026-11-01 10:00', 'u1'),
      ('r2', 'Blender', 'FULFILLED', '2026-11-02 10:00', 'u1'),
      ('r3', 'Fan', 'DISMISSED', '2026-11-03 10:00', 'u1'),
      ('r4', 'Kettle', 'OPEN', '2026-11-04 10:00', 'u1')`);
  });
});

afterAll(async () => {
  await prisma.$executeRawUnsafe(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
  await prisma.$disconnect();
});

describe("request status migration", () => {
  it("maps OPEN → PENDING, FULFILLED → IN_STOCK, DISMISSED → NOT_AVAILABLE with no data lost", async () => {
    await prisma.$transaction(async (tx) => {
      await tx.$executeRawUnsafe(`SET LOCAL search_path TO "${schema}"`);
      for (const sql of statements()) await tx.$executeRawUnsafe(sql);
    });

    const rows = await prisma.$transaction(async (tx) => {
      await tx.$executeRawUnsafe(`SET LOCAL search_path TO "${schema}"`);
      return tx.$queryRawUnsafe<
        { id: string; itemName: string; status: string; seen: boolean; replied: boolean }[]
      >(
        `SELECT "id", "itemName", "status"::text AS "status",
                "seenAt" = "requestedAt" AS "seen", "lastReplyAt" IS NOT NULL AS "replied"
         FROM "CustomerRequest" ORDER BY "id"`,
      );
    });
    expect(rows).toEqual([
      { id: "r1", itemName: "Rice cooker", status: "PENDING", seen: true, replied: false },
      { id: "r2", itemName: "Blender", status: "IN_STOCK", seen: true, replied: false },
      { id: "r3", itemName: "Fan", status: "NOT_AVAILABLE", seen: true, replied: false },
      { id: "r4", itemName: "Kettle", status: "PENDING", seen: true, replied: false },
    ]);

    const labels = await prisma.$queryRawUnsafe<{ label: string }[]>(
      `SELECT e.enumlabel AS label FROM pg_enum e
       JOIN pg_type t ON t.oid = e.enumtypid
       JOIN pg_namespace n ON n.oid = t.typnamespace
       WHERE n.nspname = $1 AND t.typname = 'RequestStatus'
       ORDER BY e.enumsortorder`,
      schema,
    );
    expect(labels.map((l) => l.label)).toEqual([
      "PENDING",
      "REVIEWING",
      "COMING_SOON",
      "IN_STOCK",
      "NOT_AVAILABLE",
    ]);

    // New requests start Pending and unseen.
    const fresh = await prisma.$transaction(async (tx) => {
      await tx.$executeRawUnsafe(`SET LOCAL search_path TO "${schema}"`);
      await tx.$executeRawUnsafe(
        `INSERT INTO "CustomerRequest" ("id", "itemName", "requestedAt", "loggedById")
         VALUES ('r5', 'Air fryer', NOW(), 'u1')`,
      );
      return tx.$queryRawUnsafe<{ status: string; seenAt: Date | null }[]>(
        `SELECT "status"::text AS "status", "seenAt" FROM "CustomerRequest" WHERE "id" = 'r5'`,
      );
    });
    expect(fresh).toEqual([{ status: "PENDING", seenAt: null }]);
  });
});
