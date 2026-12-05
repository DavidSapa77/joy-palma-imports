import "server-only";

import { getPeriodRange, type DateRange } from "@/lib/dates";
import { can } from "@/lib/permissions";
import type { ReportAdvice } from "@/lib/report-insights";
import { reportRange, type ReportDefinition, type ReportParams } from "@/lib/reports";
import {
  getBestSellers,
  getDailyReport,
  getCategoryPerformance,
  getMonthlySummary,
  getMostRequested,
  getRestockSuggestions,
  getSeasonality,
  getSlowMovers,
  getStaffActivity,
  reportAccess,
  type BestSellerRow,
  type DailyReport,
  type CategoryPerformanceRow,
  type MonthlySummary,
  type MostRequestedRow,
  type ReportAccess,
  type ReportContext,
  type RestockSuggestion,
  type Seasonality,
  type SlowMoverRow,
  type StaffActivityRow,
} from "@/server/queries/reports";

/**
 * One report's data for its page and its CSV export, so both always show the
 * same rows. The queries check the role (and strip profit/cost); this only
 * maps the URL choices onto them.
 */

export type ReportData =
  | { slug: "daily"; daily: DailyReport }
  | { slug: "best-sellers"; rows: BestSellerRow[] }
  | { slug: "slow-movers"; rows: SlowMoverRow[] }
  | { slug: "monthly-summary"; summary: MonthlySummary }
  | { slug: "seasonality"; seasonality: Seasonality }
  | { slug: "categories"; rows: CategoryPerformanceRow[] }
  | { slug: "most-requested"; rows: MostRequestedRow[] }
  | { slug: "restock-suggestions"; rows: RestockSuggestion[] }
  | { slug: "staff-activity"; rows: StaffActivityRow[] };

export type LoadedReport = {
  data: ReportData;
  /** The period covered, or null for Restock Suggestions (always the last 60 days). */
  range: DateRange | null;
  access: ReportAccess;
  /** What the suggestions read (not loaded for the CSV export). */
  advice: ReportAdvice | null;
};

export type LoadReportContext = ReportContext & { today: string; leadTimeDays: number };

/** Most rows any report lists (and exports). */
export const REPORT_ROW_LIMIT = 500;

export async function loadReport(
  report: ReportDefinition,
  params: ReportParams,
  ctx: LoadReportContext,
  { withAdvice = true }: { withAdvice?: boolean } = {},
): Promise<LoadedReport> {
  const [loaded, advice] = await Promise.all([
    loadData(report, params, ctx),
    withAdvice ? loadAdvice(ctx) : Promise.resolve(null),
  ]);
  return { ...loaded, advice };
}

/**
 * The data behind the suggestions, from the existing report queries: restock
 * scores (last 60 days), products idle over the last 90 days, and still-open
 * requests of the last 90 days (only for people who may see requests).
 */
async function loadAdvice(ctx: LoadReportContext): Promise<ReportAdvice> {
  const last90 = last90Days(ctx);
  const [restock, idle, requested] = await Promise.all([
    getRestockSuggestions(ctx, { leadTimeDays: ctx.leadTimeDays }),
    getSlowMovers(last90, { limit: 50 }, ctx),
    can(ctx, "request.view")
      ? getMostRequested(last90, { status: "OPEN", limit: 50 }, ctx)
      : Promise.resolve([]),
  ]);
  return { restock, idle, requested };
}

/** The 90 business days up to and including today. */
function last90Days(ctx: LoadReportContext): DateRange {
  const [y, m, d] = ctx.today.split("-").map(Number);
  const from = new Date(Date.UTC(y!, m! - 1, d! - 89)).toISOString().slice(0, 10);
  return getPeriodRange("custom", ctx.timeZone, { from, to: ctx.today });
}

async function loadData(
  report: ReportDefinition,
  params: ReportParams,
  ctx: LoadReportContext,
): Promise<Omit<LoadedReport, "advice">> {
  const access = reportAccess(ctx);
  const range = reportRange(params, ctx.timeZone, { now: ctx.now, today: ctx.today });
  const category = params.category || undefined;

  switch (report.slug) {
    case "daily":
      return {
        access,
        range,
        data: { slug: report.slug, daily: await getDailyReport(range, ctx) },
      };
    case "best-sellers":
      return {
        access,
        range,
        data: {
          slug: report.slug,
          rows: await getBestSellers(
            range,
            {
              // Sorting by profit without profit access is refused; fall back to units.
              sortBy: params.sort === "profit" && !access.profit ? "quantity" : params.sort,
              categoryId: category,
              limit: REPORT_ROW_LIMIT,
            },
            ctx,
          ),
        },
      };
    case "slow-movers":
      return {
        access,
        range,
        data: {
          slug: report.slug,
          rows: await getSlowMovers(range, { categoryId: category, limit: REPORT_ROW_LIMIT }, ctx),
        },
      };
    case "monthly-summary":
      return {
        access,
        range,
        data: { slug: report.slug, summary: await getMonthlySummary(range, ctx) },
      };
    case "seasonality":
      return {
        access,
        range,
        data: {
          slug: report.slug,
          seasonality: await getSeasonality(range, { categoryId: category }, ctx),
        },
      };
    case "categories":
      return {
        access,
        range,
        data: { slug: report.slug, rows: await getCategoryPerformance(range, ctx) },
      };
    case "most-requested":
      return {
        access,
        range,
        data: {
          slug: report.slug,
          rows: await getMostRequested(
            range,
            { status: params.status, limit: REPORT_ROW_LIMIT },
            ctx,
          ),
        },
      };
    case "restock-suggestions": {
      const rows = await getRestockSuggestions(ctx, { leadTimeDays: ctx.leadTimeDays });
      return {
        access,
        range: null,
        data: {
          slug: report.slug,
          rows: params.action ? rows.filter((r) => r.action === params.action) : rows,
        },
      };
    }
    case "staff-activity":
      return {
        access,
        range,
        data: { slug: report.slug, rows: await getStaffActivity(range, ctx) },
      };
  }
}
