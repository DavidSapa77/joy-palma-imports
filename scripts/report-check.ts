/**
 * Sanity and speed check of the report queries (server/queries/reports.ts)
 * against the database in DATABASE_URL — normally the seeded dev data.
 * Read-only. Prints a short business summary (top sellers, slow movers,
 * restock suggestions) and how long each query takes, and fails if any
 * query is slower than the budget.
 *
 *   pnpm reports:check
 */
import { existsSync } from "node:fs";

import { DEFAULT_TIME_ZONE, getPeriodRange } from "@/lib/dates";
import { prisma } from "@/lib/db";
import { formatMoney } from "@/lib/money";
import { RESTOCK_ACTION_LABELS } from "@/lib/report-math";
import * as reports from "@/server/queries/reports";
import { roleAccess } from "@/lib/permissions";

const BUDGET_MS = 300;
const RUNS = 3;

async function main() {
  if (existsSync(".env")) process.loadEnvFile(".env");
  const setting = await prisma.setting.findUnique({
    where: { id: 1 },
    select: { timeZone: true, importLeadTimeDays: true },
  });
  const timeZone = setting?.timeZone ?? DEFAULT_TIME_ZONE;
  const leadTimeDays = setting?.importLeadTimeDays ?? 90;
  const ctx: reports.ReportContext = { ...roleAccess("OWNER"), timeZone };
  const year = getPeriodRange("last12Months", timeZone);
  const month = getPeriodRange("thisMonth", timeZone);
  const now = new Date();
  const last90 = { start: new Date(now.getTime() - 90 * 86_400_000), end: now };

  const queries: [string, () => Promise<unknown>][] = [
    ["getKpis (this month)", () => reports.getKpis(month, ctx)],
    ["getRevenueTrend (12 months, by day)", () => reports.getRevenueTrend(year, "day", ctx)],
    ["getRevenueTrend (12 months, by month)", () => reports.getRevenueTrend(year, "month", ctx)],
    ["getBestSellers (12 months)", () => reports.getBestSellers(year, { sortBy: "quantity" }, ctx)],
    ["getSlowMovers (90 days)", () => reports.getSlowMovers(last90, {}, ctx)],
    ["getSellThrough (12 months)", () => reports.getSellThrough(year, {}, ctx)],
    ["getMonthlySummary (12 months)", () => reports.getMonthlySummary(year, ctx)],
    ["getSeasonality (12 months)", () => reports.getSeasonality("last12Months", {}, ctx)],
    ["getCategoryPerformance (12 months)", () => reports.getCategoryPerformance(year, ctx)],
    ["getMostRequested (12 months)", () => reports.getMostRequested(year, {}, ctx)],
    ["getRestockSuggestions", () => reports.getRestockSuggestions(ctx, { leadTimeDays })],
    ["getStaffActivity (12 months)", () => reports.getStaffActivity(year, ctx)],
  ];

  await prisma.$queryRaw`SELECT 1`; // open the connection first
  console.log(`Query timings (worst of ${RUNS} runs, budget ${BUDGET_MS} ms):`);
  let slow = 0;
  for (const [name, run] of queries) {
    let worst = 0;
    for (let i = 0; i < RUNS; i++) {
      const started = performance.now();
      await run();
      worst = Math.max(worst, performance.now() - started);
    }
    if (worst > BUDGET_MS) slow += 1;
    console.log(
      `  ${worst > BUDGET_MS ? "SLOW" : "ok  "} ${worst.toFixed(0).padStart(5)} ms  ${name}`,
    );
  }

  const money = (pesewas: number) => formatMoney(pesewas);
  const kpis = await reports.getKpis(year, ctx);
  console.log(
    `\nLast 12 months: revenue ${money(kpis.revenue.value)}, ${kpis.salesCount.value} sales, ` +
      `${kpis.itemsSold.value} items, gross profit ${money(kpis.grossProfit?.value ?? 0)} ` +
      `(${kpis.grossMarginPct ?? "—"}%) after discounts`,
  );

  console.log("\nTop 5 sellers, last 12 months (by units):");
  for (const r of await reports.getBestSellers(year, { sortBy: "quantity", limit: 5 }, ctx)) {
    console.log(
      `  ${r.rank}. ${r.name} — ${r.units} units, ${money(r.revenue)}, ` +
        `profit ${money(r.profit ?? 0)} (${r.marginPct}%) before discounts, ${r.sharePct}% of revenue`,
    );
  }

  console.log("\nTop 3 slow movers (≤ 2 sold in the last 90 days):");
  for (const r of (await reports.getSlowMovers(last90, {}, ctx)).slice(0, 3)) {
    console.log(
      `  ${r.name} — ${r.inStock} in stock, ${r.unitsSold} sold, ` +
        `${r.lastSoldAt ? `last sold ${r.daysSince} days ago` : `never sold (${r.daysSince} days in stock)`}, ` +
        `${money(r.stockValueAtCost ?? 0)} at cost`,
    );
  }

  const restock = await reports.getRestockSuggestions(ctx, { leadTimeDays });
  const line = (r: reports.RestockSuggestion) =>
    `  ${String(r.score).padStart(3)}/100 ${r.actionLabel}: ${r.name}` +
    `${r.inCatalogue ? "" : " (not carried)"} — ${r.reason}`;
  console.log("\nTop 3 restock suggestions (last 60 days, looking ahead to last year's season):");
  restock.slice(0, 3).forEach((r) => console.log(line(r)));
  const counts = Object.fromEntries(
    Object.entries(RESTOCK_ACTION_LABELS).map(([action, label]) => [
      label,
      restock.filter((r) => r.action === action).length,
    ]),
  );
  console.log(`  Actions: ${JSON.stringify(counts)}`);
  for (const action of ["SEASONAL", "CONSIDER_STOPPING"] as const) {
    const rows = restock.filter((r) => r.action === action);
    if (rows.length) console.log(`\n${RESTOCK_ACTION_LABELS[action]} (${rows.length}):`);
    rows.forEach((r) => console.log(line(r)));
  }
  const otherSeasons = restock.filter((r) => (r.season || r.yearlyPeak) && r.action !== "SEASONAL");
  if (otherSeasons.length) console.log("\nSeasonal products with another action:");
  otherSeasons.forEach((r) => console.log(line(r)));

  if (slow > 0) {
    console.error(`\n${slow} quer${slow === 1 ? "y is" : "ies are"} over ${BUDGET_MS} ms`);
    process.exitCode = 1;
  }
}

main()
  .catch((error: unknown) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
