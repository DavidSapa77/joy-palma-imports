/**
 * Admin utility: checks that every product's cached quantityInStock equals the
 * sum of its StockMovement rows, and repairs the ones that don't
 * (server/services/stock.ts rebuildStock). Not part of the app UI.
 *
 *   pnpm stock:rebuild               # check all products, fix mismatches
 *   pnpm stock:rebuild <productId>   # one product
 *   pnpm stock:rebuild --dry-run     # report only
 *
 * Uses DATABASE_URL from .env. Each correction is audit-logged (no user).
 */
import { existsSync } from "node:fs";

import { PrismaClient } from "@prisma/client";

import { logAudit } from "@/lib/audit";
import { findStockMismatches, rebuildStock } from "@/server/services/stock";

async function main() {
  if (existsSync(".env")) process.loadEnvFile(".env");
  const args = process.argv.slice(2);
  const dryRun = args.includes("--dry-run");
  const productId = args.find((a) => !a.startsWith("--"));

  const prisma = new PrismaClient();
  try {
    const mismatches = (await findStockMismatches(prisma)).filter(
      (m) => !productId || m.productId === productId,
    );
    if (mismatches.length === 0) {
      console.log("✓ Every product's stock matches its movement ledger.");
      return;
    }
    for (const m of mismatches) {
      console.log(`✗ ${m.name}: cached ${m.quantityInStock}, ledger ${m.ledgerTotal}`);
    }
    if (dryRun) {
      console.log(`${mismatches.length} mismatch(es); dry run, nothing changed.`);
      process.exitCode = 1;
      return;
    }
    for (const m of mismatches) {
      await prisma.$transaction(async (tx) => {
        const result = await rebuildStock(tx, m.productId);
        if (result.corrected) {
          await logAudit(tx, {
            action: "UPDATE",
            entityType: "Product",
            entityId: m.productId,
            before: { quantityInStock: result.before },
            after: { quantityInStock: result.ledgerTotal, rebuiltFromLedger: true },
          });
        }
      });
      console.log(`  fixed ${m.name} → ${m.ledgerTotal}`);
    }
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});
