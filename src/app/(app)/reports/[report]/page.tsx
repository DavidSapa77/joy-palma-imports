import { ArrowLeft, Download } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { forbidden, notFound } from "next/navigation";
import { Suspense } from "react";

import { PrintButton } from "@/components/reports/print-button";
import { PeriodPicker } from "@/components/reports/report-ui";
import { ReportView } from "@/components/reports/report-views";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { formatDate, type DateRange } from "@/lib/dates";
import { accessOf, can } from "@/lib/permissions";
import {
  canOpenReport,
  lastDayOf,
  parseReportParams,
  reportBySlug,
  reportQuery,
  reportRange,
  type ReportDefinition,
  type ReportParams,
} from "@/lib/reports";
import { guardRoute } from "@/lib/route-guard.server";
import { businessToday } from "@/lib/stock-in-rules";
import { listCategoryOptions } from "@/server/queries/categories";
import { seasonalityRange } from "@/server/queries/reports";
import { getFormatters, getSettings } from "@/server/queries/settings";
import { loadReport, type LoadReportContext } from "@/server/reports/load-report";

type Props = {
  params: Promise<{ report: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const report = reportBySlug((await params).report);
  return { title: `${report?.title ?? "Report"} · Reports · Joy Palma Imports` };
}

/** The range the page covers, for its subtitle; null for Restock Suggestions (always 60 days). */
function coveredRange(
  report: ReportDefinition,
  choices: ReportParams,
  timeZone: string,
  now: Date,
  today: string,
): DateRange | null {
  if (report.periodKind === "none") return null;
  if (report.periodKind === "year") {
    return seasonalityRange(choices.year ? { year: choices.year } : "last12Months", timeZone, now);
  }
  return reportRange(choices, timeZone, { now, today });
}

/**
 * One page per report (UI spec §4.13): period picker (in the URL), chart,
 * table, Export CSV (report.export) and Print. The data streams in its own
 * <Suspense>, so the header and controls show at once with a skeleton below.
 * Who may open which report: lib/reports.ts canOpenReport (Staff Activity
 * needs report.staff, Most Requested request.view) — checked here and again
 * by every query.
 */
export default async function ReportPage({ params, searchParams }: Props) {
  const report = reportBySlug((await params).report);
  if (!report) notFound();
  const { user } = await guardRoute(`/reports/${report.slug}`);
  if (!canOpenReport(user, report)) forbidden();

  const settings = await getSettings();
  const now = new Date();
  const today = businessToday(now, settings.timeZone);
  const choices = parseReportParams(report, await searchParams, { today });
  const path = `/reports/${report.slug}`;
  const query = reportQuery(report, choices);
  const range = coveredRange(report, choices, settings.timeZone, now, today);
  const rangeLabel = range
    ? `${formatDate(range.start, settings.timeZone)} – ${formatDate(lastDayOf(range), settings.timeZone)}`
    : "Last 60 days, looking ahead to seasonal peaks";
  const ctx: LoadReportContext = {
    ...accessOf(user),
    timeZone: settings.timeZone,
    now,
    today,
    leadTimeDays: settings.importLeadTimeDays,
  };

  return (
    <div className="report-print flex min-w-0 flex-col gap-4" data-testid="report-page">
      <div className="flex flex-col gap-3">
        <Link
          href="/reports"
          className="inline-flex min-h-11 w-fit items-center gap-1 text-sm text-muted-foreground hover:text-foreground sm:min-h-0 print:hidden"
        >
          <ArrowLeft className="size-4" aria-hidden="true" />
          All reports
        </Link>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <p className="hidden text-xs text-muted-foreground print:block">
              {settings.businessName} · printed {formatDate(now, settings.timeZone)}
            </p>
            <h2 className="text-lg font-semibold">{report.title}</h2>
            <p className="text-sm text-muted-foreground">{report.description}</p>
            <p className="mt-1 text-sm font-medium" data-testid="report-range">
              {rangeLabel}
            </p>
          </div>
          <div className="flex flex-wrap gap-2 print:hidden">
            {can(user, "report.export") && (
              <Button asChild variant="outline">
                <a href={`${path}/export${query}`} download>
                  <Download aria-hidden="true" />
                  Export CSV
                </a>
              </Button>
            )}
            <PrintButton />
          </div>
        </div>
        {report.periodKind === "range" && (
          <PeriodPicker report={report} params={choices} path={path} />
        )}
        {choices.reset && (
          <p className="text-sm text-warning-text" role="status" data-testid="period-reset">
            That date range couldn&apos;t be used, so the report shows the default period.
          </p>
        )}
      </div>

      <Suspense key={query} fallback={<ReportSkeleton />}>
        <ReportBody report={report} choices={choices} path={path} ctx={ctx} range={range} />
      </Suspense>
    </div>
  );
}

async function ReportBody({
  report,
  choices,
  path,
  ctx,
  range,
}: {
  report: ReportDefinition;
  choices: ReportParams;
  path: string;
  ctx: LoadReportContext;
  range: DateRange | null;
}) {
  const needsCategories =
    report.slug === "best-sellers" ||
    report.slug === "slow-movers" ||
    report.slug === "seasonality";
  const [loaded, format, categories] = await Promise.all([
    loadReport(report, choices, ctx),
    getFormatters(),
    needsCategories ? listCategoryOptions() : Promise.resolve([]),
  ]);
  const iso = (d: Date) => businessToday(d, ctx.timeZone);
  return (
    <div className="flex min-w-0 flex-col gap-4">
      <ReportView
        report={report}
        params={choices}
        path={path}
        loaded={loaded}
        format={format}
        categories={categories.filter((c) => c.isActive || c.id === choices.category)}
        fromDate={range ? iso(range.start) : ""}
        toDate={range ? iso(lastDayOf(range)) : ""}
        leadTimeDays={ctx.leadTimeDays}
        thisYear={Number(ctx.today.slice(0, 4))}
      />
    </div>
  );
}

function ReportSkeleton() {
  return (
    <div className="flex flex-col gap-4" aria-busy="true" data-testid="report-skeleton">
      <span className="sr-only">Loading report…</span>
      {[6, 8].map((rows, i) => (
        <Card key={i}>
          <CardHeader>
            <Skeleton className="h-5 w-48" />
          </CardHeader>
          <CardContent className="flex flex-col gap-3">
            {Array.from({ length: rows }, (_, j) => (
              <Skeleton key={j} className="h-5 w-full" />
            ))}
          </CardContent>
        </Card>
      ))}
    </div>
  );
}
