import { businessToday } from "@/lib/dates";
import { canOpenReport, parseReportParams, reportBySlug, reportCsvFilename } from "@/lib/reports";
import { reportCsv } from "@/lib/report-csv";
import { type Access, accessOf, ForbiddenError, UnauthenticatedError } from "@/lib/permissions";
import { requirePermission } from "@/lib/permissions.server";
import { loadReport } from "@/server/reports/load-report";
import { getSettings } from "@/server/queries/settings";

/**
 * GET /reports/<report>/export?…same choices as the page… → CSV of every row
 * the page lists. Needs report.export plus the report's own permission
 * (Staff Activity: report.staff); profit and cost columns follow the role
 * (lib/report-csv.ts). A read, so nothing is written to the audit log.
 */
export async function GET(
  request: Request,
  { params }: { params: Promise<{ report: string }> },
): Promise<Response> {
  const report = reportBySlug((await params).report);
  if (!report) return new Response("Report not found", { status: 404 });

  let viewer: Access;
  try {
    viewer = accessOf((await requirePermission("report.export")).user);
    if (!canOpenReport(viewer, report)) throw new ForbiddenError(report.permission);
  } catch (error) {
    if (error instanceof UnauthenticatedError) return new Response(error.message, { status: 401 });
    if (error instanceof ForbiddenError) return new Response(error.message, { status: 403 });
    throw error;
  }

  const settings = await getSettings();
  const now = new Date();
  const today = businessToday(now, settings.timeZone);
  const searchParams = Object.fromEntries(new URL(request.url).searchParams);
  const choices = parseReportParams(report, searchParams, { today });
  const { data, range, access } = await loadReport(
    report,
    choices,
    {
      ...viewer,
      timeZone: settings.timeZone,
      now,
      today,
      leadTimeDays: settings.importLeadTimeDays,
    },
    { withAdvice: false },
  );

  const csv = reportCsv(data, access, {
    currencyCode: settings.currencyCode,
    timeZone: settings.timeZone,
  });
  const filename = reportCsvFilename(report.slug, range, settings.timeZone, now);
  return new Response(csv, {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="${filename}"`,
      "Cache-Control": "no-store",
    },
  });
}
