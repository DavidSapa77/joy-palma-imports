// Times every heavy page of a running production build (Task 10.2).
//
//   pnpm perf:seed            # big dataset in the test database
//   pnpm perf:start           # production build on :3100 against it (another terminal)
//   node scripts/perf-check.mjs [http://localhost:3100]
//
// Signs in as the perf Owner, then fetches each page in full (HTML including
// every streamed Suspense boundary): once cold, then five more times (median, worst).
// Fails if any page takes 3 s or more.
import { chromium } from "@playwright/test";

const BASE = process.argv[2] ?? "http://localhost:3100";
const OWNER = { email: "perf-owner@test.local", password: "Perf-Owner-Pass-1" };
const BUDGET_MS = 3000;

const PAGES = [
  "/dashboard",
  "/dashboard?period=thisYear",
  "/sales",
  "/sales?page=400",
  "/sales?status=VOIDED",
  "/products",
  "/products?page=10",
  "/stock/in",
  "/stock/movements",
  "/requests",
  "/admin/audit",
  "/admin/audit?page=1000",
  "/admin/audit?q=Perf%20product%20001",
  "/reports/best-sellers",
  "/reports/best-sellers?period=last12Months",
  "/reports/slow-movers",
  "/reports/monthly-summary",
  "/reports/seasonality",
  "/reports/categories?period=thisYear",
  "/reports/most-requested?period=last12Months",
  "/reports/restock-suggestions",
  "/reports/staff-activity?period=last12Months",
  "/reports/best-sellers/export?period=last12Months",
];

const browser = await chromium.launch();
const page = await browser.newPage();
await page.goto(`${BASE}/login`);
await page.getByLabel("Email address").fill(OWNER.email);
await page.getByLabel("Password", { exact: true }).fill(OWNER.password);
await page.getByRole("button", { name: "Sign in" }).click();
await page.waitForURL(/dashboard/, { timeout: 60_000 });

// Detail pages: the newest sale and stock-in, found through the lists.
const firstLink = async (list, pattern) => {
  await page.goto(`${BASE}${list}`);
  const hrefs = await page
    .locator("a[href]")
    .evaluateAll((els) => els.map((e) => e.getAttribute("href")));
  return hrefs.find((h) => pattern.test(h ?? ""));
};
PAGES.push(
  (await firstLink("/sales", /^\/sales\/(?!new)[^/?]+$/)) ?? "/sales",
  (await firstLink("/stock/in", /^\/stock\/in\/(?!new)[^/?]+$/)) ?? "/stock/in",
);

const time = async (path) => {
  const started = performance.now();
  const res = await page.request.get(`${BASE}${path}`);
  await res.body();
  return { ms: Math.round(performance.now() - started), status: res.status() };
};

const rows = [];
for (const path of PAGES) {
  const cold = await time(path);
  const warm = [];
  for (let i = 0; i < 5; i++) warm.push((await time(path)).ms);
  warm.sort((a, b) => a - b);
  rows.push({ path, status: cold.status, cold: cold.ms, median: warm[2], warm: warm[4] });
}
await browser.close();

let failed = false;
console.log(`${"page".padEnd(46)} status   cold  median   worst (of 5 warm)`);
for (const r of rows) {
  const slow = r.cold >= BUDGET_MS || r.warm >= BUDGET_MS || r.status !== 200;
  failed ||= slow;
  console.log(
    `${r.path.padEnd(46)} ${String(r.status).padEnd(6)} ${String(r.cold).padStart(5)} ms ${String(r.median).padStart(5)} ms ${String(r.warm).padStart(5)} ms${slow ? "  ← over budget / error" : r.median >= 1000 ? "  (median over 1 s)" : ""}`,
  );
}
process.exitCode = failed ? 1 : 0;
