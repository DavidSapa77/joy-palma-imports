import "server-only";

import type { DateRange } from "@/lib/dates";
import { reportRange, type ReportDefinition, type ReportParams } from "@/lib/reports";
import {
  getBestSellers,
  getCategoryPerformance,
  getMonthlySummary,
  getMostRequested,
  getRestockSuggestions,
  getSeasonality,
  getSlowMovers,
  getStaffActivity,
  reportAccess,
  seasonalityRange,
  type BestSellerRow,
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
};

export type LoadReportContext = ReportContext & { today: string; leadTimeDays: number };

/** Most rows any report lists (and exports). */
export const REPORT_ROW_LIMIT = 500;

export async function loadReport(
  report: ReportDefinition,
  params: ReportParams,
  ctx: LoadReportContext,
): Promise<LoadedReport> {
  const access = reportAccess(ctx.role);
  const range = reportRange(params, ctx.timeZone, { now: ctx.now, today: ctx.today });
  const category = params.category || undefined;

  switch (report.slug) {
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
    case "seasonality": {
      const period = params.year ? { year: params.year } : ("last12Months" as const);
      return {
        access,
        range: seasonalityRange(period, ctx.timeZone, ctx.now),
        data: {
          slug: report.slug,
          seasonality: await getSeasonality(period, { categoryId: category }, ctx),
        },
      };
    }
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
