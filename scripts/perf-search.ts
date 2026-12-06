// Times the top-bar search queries (Activity 9) on the big perf dataset.
//
//   pnpm perf:seed
//   node scripts/with-test-db.mjs tsx scripts/perf-search.ts
//
// For each query and role: one cold run, then ten more (median, worst).
// Fails if any median is 300 ms or more.
import { PrismaClient } from "@prisma/client";

import { roleAccess } from "@/lib/permissions";
import { searchEverything } from "@/server/queries/search";

const BUDGET_MS = 300;
const prisma = new PrismaClient();

async function main() {
  const owner = await prisma.user.findFirstOrThrow({ where: { role: "OWNER" } });
  const sales = await prisma.user.findFirstOrThrow({ where: { role: "SALES" } });
  const lastSale = await prisma.sale.findFirstOrThrow({ orderBy: { soldAt: "desc" } });
  const queries = [
    "p",
    "perf",
    "product 01",
    "JPI-00",
    "zzzz",
    lastSale.receiptNumber,
    "2026",
    "R-2025-1",
  ];

  let failed = false;
  for (const [label, user] of [
    ["Owner", owner],
    ["Sales", sales],
  ] as const) {
    const viewer = { id: user.id, ...roleAccess(user.role) };
    for (const q of queries) {
      const run = async () => {
        const t = performance.now();
        const r = await searchEverything(q, viewer, {
          defaultLowStockThreshold: 5,
          timeZone: "Africa/Accra",
        });
        return { ms: performance.now() - t, n: r.products.length + (r.receipts?.length ?? 0) };
      };
      const cold = await run();
      const times: number[] = [];
      for (let i = 0; i < 10; i += 1) times.push((await run()).ms);
      times.sort((a, b) => a - b);
      const median = times[5]!;
      if (median >= BUDGET_MS) failed = true;
      console.log(
        `${label.padEnd(6)} ${JSON.stringify(q).padEnd(18)} ${String(cold.n).padStart(2)} hits  cold ${cold.ms.toFixed(1)} ms  median ${median.toFixed(1)} ms  worst ${times[9]!.toFixed(1)} ms`,
      );
    }
  }
  await prisma.$disconnect();
  if (failed) {
    console.error(`A search took ${BUDGET_MS} ms or more (median).`);
    process.exit(1);
  }
}

void main();
